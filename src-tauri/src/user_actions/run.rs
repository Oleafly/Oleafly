use std::collections::VecDeque;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{ExitStatus, Stdio};
use std::time::Duration;

use oleafly_core::Utf8StreamDecoder;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, Command};
use tokio::sync::mpsc;
use tokio::time::Instant;

use super::{
    programs, OutputStream, RunSlot, StepEvent, StepFolder, StepOutcome, StepRequest, StepResult,
    StepStart,
};
use crate::app_error::AppError;
use crate::proc::{NoConsole, ProcessTreeGuard};
use crate::program_locator::{Located, ProgramKind};

/// How often output goes to the window, so a chatty program can't flood it.
const SEND_EVERY: Duration = Duration::from_millis(50);
/// Past this much output only the end is kept.
const LIVE_LIMIT: usize = 4 * 1024 * 1024;
const TAIL_LIMIT: usize = 64 * 1024;
const CAPTURE_LIMIT: usize = 16 * 1024 * 1024;
/// After the program ends, reading goes on until its pipes close. Something it
/// left running can hold them open, so quiet this long, or the limit, ends it.
const PIPE_QUIET: Duration = Duration::from_millis(400);
const PIPE_LIMIT: Duration = Duration::from_secs(3);
/// A program that isn't waited for still gets this long to fail.
const EARLY_EXIT: Duration = Duration::from_millis(400);
const KILL_WAIT: Duration = Duration::from_secs(2);
const MAX_ARGUMENTS: usize = 4096;

struct Prepared {
    program: Located,
    args: Vec<String>,
    cwd: PathBuf,
    env: Vec<(&'static str, std::ffi::OsString)>,
    /// Removed when the step ends.
    _script: Option<tempfile::TempDir>,
}

fn invalid(what: &str) -> AppError {
    AppError::new("actions.invalid_step").detail(what)
}

fn check_text(request: &StepRequest) -> Result<(), AppError> {
    let args = match &request.start {
        StepStart::Program { argv } => argv,
        StepStart::Script { args, .. } => args,
    };
    if args.len() > MAX_ARGUMENTS {
        return Err(invalid("too many arguments"));
    }
    if args
        .iter()
        .chain(request.env.values())
        .any(|text| text.contains('\0'))
    {
        return Err(invalid("a value contains a zero byte"));
    }
    let own_name = |name: &String| {
        name.strip_prefix("OLEAFLY_").is_some_and(|rest| {
            !rest.is_empty()
                && rest
                    .bytes()
                    .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_')
        })
    };
    if !request.env.keys().all(own_name) {
        return Err(invalid("an environment name is not allowed"));
    }
    Ok(())
}

fn working_folder(request: &StepRequest, project: &Path) -> Result<PathBuf, AppError> {
    let folder = match &request.folder {
        StepFolder::Project => Ok(project.to_path_buf()),
        StepFolder::Build => crate::paths::build_dir(&request.project_id),
        StepFolder::File { path } => crate::sandbox::resolve_in_project(&request.project_id, path)
            .map(|file| file.parent().unwrap_or(project).to_path_buf()),
    }
    .map_err(|error| AppError::new("actions.folder_missing").detail(error))?;
    if !folder.is_dir() {
        return Err(AppError::new("actions.folder_missing").detail(folder.display()));
    }
    Ok(crate::program_locator::child_path(&folder))
}

fn prepare(request: &StepRequest) -> Result<Prepared, AppError> {
    check_text(request)?;
    let project = crate::paths::project_dir(&request.project_id)
        .map_err(|error| AppError::new("actions.folder_missing").detail(error))?;
    let project = crate::program_locator::child_path(&project);
    let cwd = working_folder(request, &project)?;
    let dirs = programs::search_dirs();
    let env = programs::environment(&dirs, &project, matches!(request.folder, StepFolder::Build));
    match &request.start {
        StepStart::Program { argv } => {
            let (name, args) = argv.split_first().ok_or_else(|| invalid("no program"))?;
            Ok(Prepared {
                program: programs::locate(name, &project, &dirs)?,
                args: args.to_vec(),
                cwd,
                env,
                _script: None,
            })
        }
        StepStart::Script {
            language,
            code,
            args,
        } => {
            let interpreter = programs::interpreter(*language, &project, &dirs)?;
            let failed = |error: io::Error| AppError::new("actions.script_file").detail(error);
            let folder = tempfile::Builder::new()
                .prefix("oleafly-action-")
                .tempdir()
                .map_err(failed)?;
            let file = folder
                .path()
                .join(format!("script.{}", interpreter.extension));
            std::fs::write(&file, programs::script_file_text(*language, code)).map_err(failed)?;
            let mut all: Vec<String> = interpreter
                .before_script
                .iter()
                .map(|argument| (*argument).to_owned())
                .collect();
            all.push(
                crate::program_locator::child_path(&file)
                    .to_string_lossy()
                    .into_owned(),
            );
            all.extend(args.iter().cloned());
            Ok(Prepared {
                program: interpreter.program,
                args: all,
                cwd,
                env,
                _script: Some(folder),
            })
        }
    }
}

fn start_failed(program: &Path, error: impl ToString) -> AppError {
    let name = program
        .file_name()
        .unwrap_or(program.as_os_str())
        .to_string_lossy();
    AppError::new("actions.start_failed")
        .param("program", name)
        .detail(error)
}

fn command(prepared: &Prepared, request: &StepRequest) -> Result<Command, AppError> {
    let program = &prepared.program;
    if cfg!(windows) && program.kind == ProgramKind::Script {
        crate::program_locator::script_launch_check(&program.path, &prepared.cwd)
            .map_err(|error| start_failed(&program.path, error))?;
    }
    let mut command = Command::new(&program.path);
    command.no_console();
    oleafly_sandbox::cmdline::add_wrapper_safe_args(
        command.as_std_mut(),
        &program.path,
        &prepared.args,
    );
    command
        .current_dir(&prepared.cwd)
        .envs(prepared.env.iter().map(|(name, value)| (name, value)))
        .envs(&request.env);
    crate::proc::clear_appimage_env(command.as_std_mut());
    if request.detached {
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
    } else {
        command
            .stdin(if request.stdin.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
    }
    crate::proc::isolate_process_tree(&mut command);
    Ok(command)
}

fn spawn(
    prepared: &Prepared,
    request: &StepRequest,
) -> Result<(Child, ProcessTreeGuard), AppError> {
    let path = &prepared.program.path;
    let mut child = command(prepared, request)?
        .spawn()
        .map_err(|error| start_failed(path, error))?;
    let contained = child
        .id()
        .ok_or_else(|| io::Error::other("it ended before it started"))
        .and_then(crate::proc::contain_process_tree);
    match contained {
        Ok(guard) => Ok((child, guard)),
        Err(error) => {
            let _ = child.start_kill();
            Err(start_failed(path, error))
        }
    }
}

pub(super) async fn step(
    request: StepRequest,
    mut slot: RunSlot,
    send: impl Fn(StepEvent) + Send,
) -> Result<StepResult, AppError> {
    let (request, prepared) = tokio::task::spawn_blocking(move || {
        let prepared = prepare(&request);
        (request, prepared)
    })
    .await
    .map_err(|error| AppError::new("actions.interrupted").detail(error))?;
    let prepared = prepared?;
    if *slot.stop.borrow() {
        return Ok(ended(StepOutcome::Stopped, None));
    }
    let (child, tree) = spawn(&prepared, &request)?;
    if let Some(pid) = child.id() {
        slot.started(pid);
    }
    if request.detached {
        return Ok(let_go(child, tree).await);
    }
    follow(child, tree, &request, &mut slot, send).await
}

const fn ended(outcome: StepOutcome, code: Option<i32>) -> StepResult {
    StepResult {
        outcome,
        code,
        stdout: None,
        too_long: false,
    }
}

async fn let_go(mut child: Child, tree: ProcessTreeGuard) -> StepResult {
    let early = tokio::time::timeout(EARLY_EXIT, child.wait()).await;
    tree.disarm();
    match early {
        Ok(Ok(status)) if !status.success() => ended(StepOutcome::Finished, status.code()),
        _ => ended(StepOutcome::Started, None),
    }
}

async fn read_pipe(
    mut pipe: impl AsyncRead + Unpin,
    stream: OutputStream,
    chunks: mpsc::Sender<(OutputStream, Vec<u8>)>,
) {
    let mut bytes = vec![0; 16 * 1024];
    let mut wanted = true;
    // A program that goes on after its step ends must still be able to print.
    while let Ok(count @ 1..) = pipe.read(&mut bytes).await {
        if wanted {
            wanted = chunks.send((stream, bytes[..count].to_vec())).await.is_ok();
        }
    }
}

#[derive(Default)]
struct Pending {
    pieces: Vec<(OutputStream, String)>,
}

impl Pending {
    fn add(&mut self, stream: OutputStream, text: &str) {
        if text.is_empty() {
            return;
        }
        match self.pieces.last_mut() {
            Some((last, piece)) if *last == stream => piece.push_str(text),
            _ => self.pieces.push((stream, text.to_owned())),
        }
    }
}

/// Batches output for the window and keeps memory bounded, however much a
/// program prints.
struct Printer<S> {
    send: S,
    stdout: Utf8StreamDecoder,
    stderr: Utf8StreamDecoder,
    pending: Pending,
    sent: usize,
    skipped: u64,
    tail: VecDeque<(OutputStream, String)>,
    tail_bytes: usize,
}

impl<S: Fn(StepEvent)> Printer<S> {
    fn new(send: S) -> Self {
        Self {
            send,
            stdout: Utf8StreamDecoder::default(),
            stderr: Utf8StreamDecoder::default(),
            pending: Pending::default(),
            sent: 0,
            skipped: 0,
            tail: VecDeque::new(),
            tail_bytes: 0,
        }
    }

    fn push(&mut self, stream: OutputStream, bytes: &[u8], finish: bool) {
        let decoder = match stream {
            OutputStream::Stdout => &mut self.stdout,
            OutputStream::Stderr => &mut self.stderr,
        };
        let text = decoder.push(bytes, finish);
        if self.sent < LIVE_LIMIT {
            self.sent += text.len();
            self.pending.add(stream, &text);
            return;
        }
        if text.is_empty() {
            return;
        }
        self.tail_bytes += text.len();
        self.tail.push_back((stream, text));
        while self.tail_bytes > TAIL_LIMIT && self.tail.len() > 1 {
            if let Some((_, dropped)) = self.tail.pop_front() {
                self.tail_bytes -= dropped.len();
                self.skipped += dropped.len() as u64;
            }
        }
    }

    fn has_pending(&self) -> bool {
        !self.pending.pieces.is_empty()
    }

    fn flush(&mut self) {
        for (stream, text) in std::mem::take(&mut self.pending.pieces) {
            (self.send)(StepEvent::Output { stream, text });
        }
    }

    fn finish(mut self) {
        self.push(OutputStream::Stdout, &[], true);
        self.push(OutputStream::Stderr, &[], true);
        self.flush();
        if self.skipped > 0 {
            (self.send)(StepEvent::Skipped {
                bytes: self.skipped,
            });
        }
        for (stream, text) in std::mem::take(&mut self.tail) {
            self.pending.add(stream, &text);
        }
        self.flush();
    }
}

#[derive(Default)]
struct Capture {
    bytes: Vec<u8>,
    too_long: bool,
}

impl Capture {
    fn add(&mut self, bytes: &[u8]) {
        if self.bytes.len() + bytes.len() > CAPTURE_LIMIT {
            self.too_long = true;
            self.bytes = Vec::new();
        }
        if !self.too_long {
            self.bytes.extend_from_slice(bytes);
        }
    }
}

fn feed(child: &mut Child, text: Option<&String>) {
    if let (Some(mut stdin), Some(text)) = (child.stdin.take(), text.cloned()) {
        tokio::spawn(async move {
            // A program may close its input early, as `head` does.
            let _ = stdin.write_all(text.as_bytes()).await;
            let _ = stdin.shutdown().await;
        });
    }
}

async fn sleep_until(deadline: Option<Instant>) {
    match deadline {
        Some(deadline) => tokio::time::sleep_until(deadline).await,
        None => std::future::pending().await,
    }
}

async fn follow(
    mut child: Child,
    tree: ProcessTreeGuard,
    request: &StepRequest,
    slot: &mut RunSlot,
    send: impl Fn(StepEvent) + Send,
) -> Result<StepResult, AppError> {
    feed(&mut child, request.stdin.as_ref());
    let (sender, mut chunks) = mpsc::channel(16);
    if let Some(stdout) = child.stdout.take() {
        tokio::spawn(read_pipe(stdout, OutputStream::Stdout, sender.clone()));
    }
    if let Some(stderr) = child.stderr.take() {
        tokio::spawn(read_pipe(stderr, OutputStream::Stderr, sender.clone()));
    }
    drop(sender);
    let limit = request
        .limit_seconds
        .map(|seconds| Instant::now() + Duration::from_secs(seconds));
    let mut printer = Printer::new(send);
    let mut capture = Capture::default();
    let mut status: Option<io::Result<ExitStatus>> = None;
    let mut open = true;
    let mut quiet: Option<Instant> = None;
    let mut last_read: Option<Instant> = None;
    let mut next_send: Option<Instant> = None;
    let cut_short = loop {
        if status.is_some() && !open {
            break None;
        }
        tokio::select! {
            biased;
            () = slot.stopped() => break Some(StepOutcome::Stopped),
            () = sleep_until(limit), if status.is_none() => break Some(StepOutcome::TimedOut),
            () = sleep_until(quiet) => open = false,
            () = sleep_until(last_read) => open = false,
            () = sleep_until(next_send) => {
                printer.flush();
                next_send = None;
            }
            ended = child.wait(), if status.is_none() => {
                status = Some(ended);
                let now = Instant::now();
                quiet = Some(now + PIPE_QUIET);
                last_read = Some(now + PIPE_LIMIT);
            }
            chunk = chunks.recv(), if open => match chunk {
                Some((stream, bytes)) => {
                    if quiet.is_some() {
                        quiet = Some(Instant::now() + PIPE_QUIET);
                    }
                    if request.capture && stream == OutputStream::Stdout {
                        capture.add(&bytes);
                    }
                    printer.push(stream, &bytes, false);
                    if next_send.is_none() && printer.has_pending() {
                        next_send = Some(Instant::now() + SEND_EVERY);
                    }
                }
                None => open = false,
            },
        }
    };
    printer.finish();
    if let Some(outcome) = cut_short {
        drop(tree);
        let _ = child.start_kill();
        let _ = tokio::time::timeout(KILL_WAIT, child.wait()).await;
        return Ok(ended(outcome, None));
    }
    // What the program left running, such as an editor it opened, may go on.
    tree.disarm();
    let status = status
        .transpose()
        .map_err(|error| AppError::new("actions.interrupted").detail(error))?;
    Ok(StepResult {
        outcome: StepOutcome::Finished,
        code: status.and_then(|status| status.code()),
        stdout: (request.capture && !capture.too_long)
            .then(|| String::from_utf8_lossy(&capture.bytes).into_owned()),
        too_long: capture.too_long,
    })
}
