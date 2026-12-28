mod activity;
pub(crate) mod env;
pub(crate) mod external;
mod flow;
mod history;
mod jobs;
pub(crate) mod shell;

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine;
use portable_pty::{CommandBuilder, MasterPty, PtySize};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{ipc::Channel, RunEvent, Runtime, Webview};

use self::activity::Activity;
use self::env::CliEnv;
use self::flow::{
    next_batch, OutputFlow, OUTPUT_BATCH_BYTES, OUTPUT_BATCH_WINDOW, OUTPUT_QUEUE_CHUNKS,
    OUTPUT_READ_BYTES,
};
use self::history::History;
use self::jobs::TerminalJob;
use self::shell::{ShellChoice, ShellId, ShellKind, ShellOption};

#[derive(Serialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub(crate) enum TerminalEvent {
    Output {
        data: String,
        bytes: usize,
    },
    Snapshot {
        data: String,
        bytes: usize,
    },
    Exit {
        code: Option<u32>,
        signal: Option<String>,
    },
    Activity {
        busy: bool,
        program: Option<String>,
    },
    InputError {
        code: InputFailure,
        message: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum InputFailure {
    PasteTooLarge,
    InputBusy,
    Closed,
    Failed,
}

impl InputFailure {
    fn code(self) -> &'static str {
        match self {
            Self::PasteTooLarge => "paste_too_large",
            Self::InputBusy => "input_busy",
            Self::Closed => "closed",
            Self::Failed => "failed",
        }
    }
}

impl From<InputFailure> for String {
    fn from(failure: InputFailure) -> Self {
        failure.code().to_string()
    }
}

#[derive(Clone, Debug)]
struct SessionDetails {
    slot: u32,
    shell: ShellKind,
    shell_id: ShellId,
    shell_name: String,
    root: Option<String>,
}

impl Default for SessionDetails {
    fn default() -> Self {
        Self {
            slot: 0,
            shell: ShellKind::Posix,
            shell_id: ShellId::Auto,
            shell_name: String::new(),
            root: None,
        }
    }
}

#[derive(Clone, Debug)]
struct SessionExit {
    code: Option<u32>,
    signal: Option<String>,
}

impl From<SessionExit> for TerminalEvent {
    fn from(SessionExit { code, signal }: SessionExit) -> Self {
        Self::Exit { code, signal }
    }
}

struct OutputState {
    channel: Option<Channel<TerminalEvent>>,
    shown: bool,
    exit: Option<SessionExit>,
    history: History,
    attached_at: Instant,
    activity: Activity,
    size: (u16, u16),
}

struct SessionOutput {
    state: Mutex<OutputState>,
    flow: Arc<OutputFlow>,
}

impl SessionOutput {
    fn new(
        channel: Option<Channel<TerminalEvent>>,
        flow: Arc<OutputFlow>,
        size: (u16, u16),
    ) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(OutputState {
                shown: channel.is_some(),
                channel,
                exit: None,
                history: History::default(),
                attached_at: Instant::now(),
                activity: Activity::default(),
                size,
            }),
            flow,
        })
    }

    fn lock(&self) -> MutexGuard<'_, OutputState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn send_locked(&self, state: &mut OutputState, event: TerminalEvent) {
        let Some(channel) = state.channel.as_ref() else {
            return;
        };
        if channel.send(event).is_err() {
            state.channel = None;
            self.flow.reset();
        }
    }

    fn send(&self, event: TerminalEvent) {
        let mut state = self.lock();
        self.send_locked(&mut state, event);
    }

    fn record(&self, data: String) {
        let mut state = self.lock();
        state.history.push(&data);
        if state.channel.is_none() {
            return;
        }
        let bytes = data.len();
        self.flow.charge(bytes);
        self.send_locked(&mut state, TerminalEvent::Output { data, bytes });
    }

    fn attach(&self, channel: Channel<TerminalEvent>) -> Result<Activity, String> {
        let mut state = self.lock();
        let data = state.history.snapshot();
        let bytes = data.len();
        self.flow.reset();
        self.flow.charge(bytes);
        if channel
            .send(TerminalEvent::Snapshot { data, bytes })
            .is_err()
        {
            self.flow.reset();
            return Err("terminal view is gone".into());
        }
        state.channel = Some(channel);
        state.shown = true;
        state.attached_at = Instant::now();
        if let Some(exit) = state.exit.clone() {
            self.send_locked(&mut state, exit.into());
        }
        Ok(state.activity.clone())
    }

    fn was_shown(&self) -> bool {
        self.lock().shown
    }

    fn finish(&self, exit: SessionExit) -> bool {
        let mut state = self.lock();
        state.exit = Some(exit.clone());
        self.send_locked(&mut state, exit.into());
        state.shown && state.channel.is_none()
    }

    fn detach(&self, channel: Option<u32>) {
        let mut state = self.lock();
        let current = state.channel.as_ref().map(Channel::id);
        if current.is_some() && (channel.is_none() || channel == current) {
            state.channel = None;
            self.flow.reset();
        }
    }

    fn set_activity(&self, activity: Activity) {
        let mut state = self.lock();
        if state.activity == activity {
            return;
        }
        state.activity = activity.clone();
        self.send_locked(
            &mut state,
            TerminalEvent::Activity {
                busy: activity.busy,
                program: activity.program,
            },
        );
    }
}

struct TermSession {
    master: SharedMaster,
    writer: TerminalWriter,
    child: SharedChild,
    containment: crate::proc::ProcessTreeGuard,
    flow: Arc<OutputFlow>,
    output: Arc<SessionOutput>,
    shell_pid: u32,
    details: SessionDetails,
}

#[cfg(unix)]
pub(crate) const HANGUP_GRACE: Duration = Duration::from_millis(500);

const MAX_PENDING_INPUT_BYTES: usize = 4 * 1024 * 1024;
const MAX_PENDING_INPUT_WRITES: usize = 256;
const INPUT_SLICE_BYTES: usize = 64 * 1024;
const PASTE_START: &[u8] = b"\x1b[200~";
const PASTE_END: &[u8] = b"\x1b[201~";

type WriteReceipt = tokio::sync::oneshot::Receiver<Result<(), String>>;

type TerminalStreams = (Box<dyn Read + Send>, Box<dyn Write + Send>);

type SharedMaster = Arc<Mutex<Box<dyn MasterPty + Send>>>;
type SharedChild = Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>;

type InputNotice = Box<dyn Fn(TerminalEvent) + Send>;

struct PendingWrite {
    bytes: Vec<u8>,
    interrupt: bool,
    completion: tokio::sync::oneshot::Sender<Result<(), String>>,
}

#[derive(Default)]
struct InputQueue {
    writes: VecDeque<PendingWrite>,
    bytes: usize,
}

#[derive(Default)]
struct InputShared {
    queue: Mutex<InputQueue>,
    ready: Condvar,
    closed: AtomicBool,
    abort: AtomicBool,
}

impl InputShared {
    fn lock(&self) -> MutexGuard<'_, InputQueue> {
        self.queue.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn next(&self) -> Option<PendingWrite> {
        let mut queue = self.lock();
        loop {
            if let Some(pending) = queue.writes.pop_front() {
                return Some(pending);
            }
            if self.closed.load(Ordering::Acquire) {
                return None;
            }
            queue = self
                .ready
                .wait(queue)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    fn settle(&self, bytes: usize) {
        let mut queue = self.lock();
        queue.bytes = queue.bytes.saturating_sub(bytes);
    }
}

struct TerminalWriter {
    shared: Arc<InputShared>,
}

enum InputStop {
    Closed,
    Dropped,
    Failed(String),
}

#[cfg(unix)]
struct TerminalReader(std::fs::File);

#[cfg(unix)]
impl Read for TerminalReader {
    fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
        use std::os::fd::AsRawFd;
        loop {
            match self.0.read(bytes) {
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    let mut descriptor = libc::pollfd {
                        fd: self.0.as_raw_fd(),
                        events: libc::POLLIN,
                        revents: 0,
                    };
                    // SAFETY: `descriptor` is one valid pollfd and the count passed is 1.
                    if unsafe { libc::poll(&mut descriptor, 1, -1) } < 0 {
                        let error = std::io::Error::last_os_error();
                        if error.kind() != std::io::ErrorKind::Interrupted {
                            return Err(error);
                        }
                    }
                }
                result => return result,
            }
        }
    }
}

fn write_terminal_input(
    writer: &mut dyn Write,
    mut bytes: &[u8],
    shared: &InputShared,
) -> Result<(), InputStop> {
    while !bytes.is_empty() {
        if shared.closed.load(Ordering::Acquire) {
            return Err(InputStop::Closed);
        }
        if shared.abort.load(Ordering::Acquire) {
            return Err(InputStop::Dropped);
        }
        let slice = &bytes[..bytes.len().min(INPUT_SLICE_BYTES)];
        match writer.write(slice) {
            Ok(0) => {
                return Err(InputStop::Failed(
                    "failed to write to shell: no input was accepted".into(),
                ))
            }
            Ok(written) => bytes = &bytes[written..],
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(error) => {
                return Err(InputStop::Failed(format!(
                    "failed to write to shell: {error}"
                )))
            }
        }
    }
    Ok(())
}

fn is_interrupt(data: &str) -> bool {
    data == "\u{3}" || data == "\u{4}"
}

fn run_terminal_input(
    mut writer: Box<dyn Write + Send>,
    shared: &InputShared,
    notice: Option<InputNotice>,
) {
    let mut paste_open = false;
    while let Some(pending) = shared.next() {
        if pending.interrupt {
            shared.abort.store(false, Ordering::Release);
        }
        let mut result = Ok(());
        if pending.interrupt && paste_open {
            result = write_terminal_input(&mut writer, PASTE_END, shared);
            paste_open = false;
        }
        if result.is_ok() {
            if !pending.interrupt && pending.bytes.starts_with(PASTE_START) {
                paste_open = true;
            }
            result = write_terminal_input(&mut writer, &pending.bytes, shared);
            if result.is_ok() && pending.bytes.ends_with(PASTE_END) {
                paste_open = false;
            }
        }
        shared.settle(pending.bytes.len());
        let outcome = match result {
            Ok(()) => Ok(()),
            Err(InputStop::Dropped) => Err("input was interrupted".to_string()),
            Err(InputStop::Closed) => Err(InputFailure::Closed.into()),
            Err(InputStop::Failed(message)) => {
                if !shared.closed.swap(true, Ordering::AcqRel) {
                    if let Some(notice) = &notice {
                        notice(TerminalEvent::InputError {
                            code: InputFailure::Failed,
                            message: message.clone(),
                        });
                    }
                }
                Err(message)
            }
        };
        let _ = pending.completion.send(outcome);
    }
}

impl TerminalWriter {
    fn start(writer: Box<dyn Write + Send>, notice: Option<InputNotice>) -> Result<Self, String> {
        let shared = Arc::new(InputShared::default());
        let worker = Arc::clone(&shared);
        std::thread::Builder::new()
            .name("oleafly-terminal-input".into())
            .spawn(move || run_terminal_input(writer, &worker, notice))
            .map_err(|error| format!("failed to start terminal input: {error}"))?;
        Ok(Self { shared })
    }

    #[cfg(test)]
    fn pending_bytes(&self) -> usize {
        self.shared.lock().bytes
    }

    fn enqueue(&self, data: &str) -> Result<WriteReceipt, InputFailure> {
        if self.shared.closed.load(Ordering::Acquire) {
            return Err(InputFailure::Closed);
        }
        if data.len() > MAX_PENDING_INPUT_BYTES {
            return Err(InputFailure::PasteTooLarge);
        }
        let interrupt = is_interrupt(data);
        let (completion, receipt) = tokio::sync::oneshot::channel();
        let mut queue = self.shared.lock();
        if interrupt {
            let mut kept = VecDeque::with_capacity(queue.writes.len() + 1);
            for pending in queue.writes.drain(..) {
                if pending.interrupt {
                    kept.push_back(pending);
                } else {
                    let _ = pending
                        .completion
                        .send(Err("input was interrupted".to_string()));
                }
            }
            queue.bytes = kept.iter().map(|pending| pending.bytes.len()).sum();
            queue.writes = kept;
            self.shared.abort.store(true, Ordering::Release);
        } else if queue.writes.len() >= MAX_PENDING_INPUT_WRITES
            || queue.bytes.saturating_add(data.len()) > MAX_PENDING_INPUT_BYTES
        {
            return Err(InputFailure::InputBusy);
        }
        queue.bytes = queue.bytes.saturating_add(data.len());
        queue.writes.push_back(PendingWrite {
            bytes: data.as_bytes().to_vec(),
            interrupt,
            completion,
        });
        drop(queue);
        self.shared.ready.notify_one();
        Ok(receipt)
    }
}

impl Drop for TerminalWriter {
    fn drop(&mut self) {
        self.shared.closed.store(true, Ordering::Release);
        let _queue = self.shared.lock();
        self.shared.ready.notify_all();
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct SessionOwner {
    window_label: String,
    project_id: String,
}

impl SessionOwner {
    fn new(window_label: &str, project_id: &str) -> Self {
        Self {
            window_label: window_label.to_string(),
            project_id: project_id.to_string(),
        }
    }
}

struct OwnedSession<T> {
    owner: SessionOwner,
    session: T,
}

struct SessionRegistry<T> {
    sessions: HashMap<String, OwnedSession<T>>,
    window_generations: HashMap<String, u64>,
}

impl<T> Default for SessionRegistry<T> {
    fn default() -> Self {
        Self {
            sessions: HashMap::new(),
            window_generations: HashMap::new(),
        }
    }
}

impl<T> SessionRegistry<T> {
    fn generation(&mut self, window_label: &str) -> u64 {
        *self
            .window_generations
            .entry(window_label.to_string())
            .or_default()
    }

    fn insert(&mut self, owner: SessionOwner, session: T) -> String {
        let mut id = random_session_id();
        while self.sessions.contains_key(&id) {
            id = random_session_id();
        }
        self.sessions
            .insert(id.clone(), OwnedSession { owner, session });
        id
    }

    fn get(&self, id: &str, owner: &SessionOwner) -> Result<&T, String> {
        let record = self
            .sessions
            .get(id)
            .ok_or_else(|| "terminal session is not open".to_string())?;
        if &record.owner != owner {
            return Err("terminal session belongs to another window or project".to_string());
        }
        Ok(&record.session)
    }

    fn owned<'a>(&'a self, owner: &'a SessionOwner) -> impl Iterator<Item = (&'a str, &'a T)> {
        self.matching(move |candidate| candidate == owner)
    }

    fn matching<'a>(
        &'a self,
        wanted: impl Fn(&SessionOwner) -> bool + 'a,
    ) -> impl Iterator<Item = (&'a str, &'a T)> {
        self.sessions
            .iter()
            .filter(move |(_, record)| wanted(&record.owner))
            .map(|(id, record)| (id.as_str(), &record.session))
    }

    fn remove(&mut self, id: &str, owner: &SessionOwner) -> Result<Option<T>, String> {
        let Some(record) = self.sessions.get(id) else {
            return Ok(None);
        };
        if &record.owner != owner {
            return Err("terminal session belongs to another window or project".to_string());
        }
        Ok(self.sessions.remove(id).map(|record| record.session))
    }

    fn remove_unchecked(&mut self, id: &str) -> Option<T> {
        self.sessions.remove(id).map(|record| record.session)
    }

    fn drain_window(&mut self, window_label: &str) -> Vec<T> {
        let generation = self
            .window_generations
            .entry(window_label.to_string())
            .or_default();
        *generation = generation.wrapping_add(1);
        let ids: Vec<String> = self
            .sessions
            .iter()
            .filter(|(_, record)| record.owner.window_label == window_label)
            .map(|(id, _)| id.clone())
            .collect();
        ids.iter()
            .filter_map(|id| self.remove_unchecked(id))
            .collect()
    }

    fn drain_project(&mut self, project_id: &str) -> Vec<T> {
        let ids: Vec<String> = self
            .sessions
            .iter()
            .filter(|(_, record)| record.owner.project_id == project_id)
            .map(|(id, _)| id.clone())
            .collect();
        ids.iter()
            .filter_map(|id| self.remove_unchecked(id))
            .collect()
    }

    fn bump_generation(&mut self, window_label: &str) {
        let generation = self
            .window_generations
            .entry(window_label.to_string())
            .or_default();
        *generation = generation.wrapping_add(1);
    }

    fn drain_all(&mut self) -> Vec<T> {
        for generation in self.window_generations.values_mut() {
            *generation = generation.wrapping_add(1);
        }
        self.sessions
            .drain()
            .map(|(_, record)| record.session)
            .collect()
    }
}

fn stop_sessions_in_background(sessions: Vec<TermSession>) {
    if sessions.is_empty() {
        return;
    }
    let _ = std::thread::Builder::new()
        .name("oleafly-terminal-cleanup".into())
        .spawn(move || stop_sessions(sessions));
}

pub(crate) fn kill_window_sessions(window_label: &str) {
    let drained = {
        let mut sessions = SESSIONS.lock().expect("terminal registry poisoned");
        sessions
            .as_mut()
            .map(|registry| registry.drain_window(window_label))
            .unwrap_or_default()
    };
    close_draining(|owner| owner.window_label == window_label);
    stop_sessions_in_background(drained);
}

pub(crate) fn kill_project_sessions(project_id: &str) {
    let drained = {
        let mut sessions = SESSIONS.lock().expect("terminal registry poisoned");
        sessions
            .as_mut()
            .map(|registry| registry.drain_project(project_id))
            .unwrap_or_default()
    };
    close_draining(|owner| owner.project_id == project_id);
    stop_sessions_in_background(drained);
}

fn kill_all_sessions() {
    let drained = {
        let mut sessions = SESSIONS.lock().expect("terminal registry poisoned");
        sessions
            .as_mut()
            .map(SessionRegistry::drain_all)
            .unwrap_or_default()
    };
    close_draining(|_| true);
    stop_sessions(drained);
}

static DRAINING: Mutex<BTreeMap<String, OwnedSession<Arc<OutputFlow>>>> =
    Mutex::new(BTreeMap::new());

fn draining() -> std::sync::MutexGuard<'static, BTreeMap<String, OwnedSession<Arc<OutputFlow>>>> {
    DRAINING.lock().unwrap_or_else(PoisonError::into_inner)
}

const MAX_EXITED_SESSIONS: usize = 16;

struct ExitedSession {
    id: String,
    details: SessionDetails,
    output: Arc<SessionOutput>,
}

static EXITED: Mutex<VecDeque<OwnedSession<ExitedSession>>> = Mutex::new(VecDeque::new());

fn exited() -> MutexGuard<'static, VecDeque<OwnedSession<ExitedSession>>> {
    EXITED.lock().unwrap_or_else(PoisonError::into_inner)
}

fn keep_exited(record: OwnedSession<ExitedSession>) {
    let mut exited = exited();
    exited.push_back(record);
    while exited.len() > MAX_EXITED_SESSIONS {
        exited.pop_front();
    }
}

fn attach_exited(
    owner: &SessionOwner,
    id: &str,
    channel: &Channel<TerminalEvent>,
) -> Result<Option<TerminalSessionInfo>, String> {
    let mut exited = exited();
    let Some(at) = exited
        .iter()
        .position(|record| &record.owner == owner && record.session.id == id)
    else {
        return Ok(None);
    };
    exited[at].session.output.attach(channel.clone())?;
    let session = exited.remove(at).map(|record| record.session);
    Ok(session.map(|session| session_info(id, &session.details, &session.output)))
}

fn close_draining(closing: impl Fn(&SessionOwner) -> bool) {
    exited().retain(|record| !closing(&record.owner));
    let flows: Vec<Arc<OutputFlow>> = {
        let mut draining = draining();
        let ids: Vec<String> = draining
            .iter()
            .filter(|(_, record)| closing(&record.owner))
            .map(|(id, _)| id.clone())
            .collect();
        ids.iter()
            .filter_map(|id| draining.remove(id))
            .map(|record| record.session)
            .collect()
    };
    for flow in flows {
        flow.close();
    }
}

pub fn on_page_load<R: Runtime>(webview: &Webview<R>, payload: &PageLoadPayload<'_>) {
    if matches!(payload.event(), PageLoadEvent::Started) {
        reloaded(webview);
    }
}

fn reloaded<R: Runtime>(webview: &Webview<R>) {
    if let Some(label) = crate::project_windows::project_window_label(webview) {
        detach_window_sessions(&label);
    }
}

fn detach_window_sessions(window_label: &str) {
    let outputs: Vec<Arc<SessionOutput>> = {
        let mut sessions = SESSIONS.lock().expect("terminal registry poisoned");
        let registry = sessions.get_or_insert_with(SessionRegistry::default);
        registry.bump_generation(window_label);
        registry
            .sessions
            .values()
            .filter(|record| record.owner.window_label == window_label)
            .map(|record| Arc::clone(&record.session.output))
            .collect()
    };
    for output in outputs {
        output.detach(None);
    }
}

pub fn lifecycle_plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("terminal-lifecycle")
        .on_event(|_app, event| {
            if let RunEvent::Exit = event {
                kill_all_sessions();
            }
        })
        .build()
}

static SESSIONS: Mutex<Option<SessionRegistry<TermSession>>> = Mutex::new(None);

fn random_session_id() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    format!(
        "term-{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
    )
}

fn command_owner(window_label: &str, project_id: &str) -> Result<SessionOwner, String> {
    crate::paths::validate_project_id(project_id)?;
    require_terminal_window(window_label)?;
    Ok(SessionOwner::new(window_label, project_id))
}

fn require_terminal_window(window_label: &str) -> Result<(), String> {
    if !crate::project_windows::is_project_window(window_label) {
        return Err("terminal is unavailable from this window".to_string());
    }
    Ok(())
}

fn webview_command_owner<R: Runtime>(
    webview: &Webview<R>,
    project_id: &str,
) -> Result<SessionOwner, String> {
    command_owner(
        crate::caller::own_window_label(webview)
            .as_deref()
            .unwrap_or_default(),
        project_id,
    )
}

fn drain_utf8_lossy(pending: &mut Vec<u8>) -> String {
    let mut out = String::new();
    let mut start = 0usize;
    loop {
        match std::str::from_utf8(&pending[start..]) {
            Ok(valid) => {
                out.push_str(valid);
                start = pending.len();
                break;
            }
            Err(error) => {
                let valid = error.valid_up_to();
                out.push_str(
                    std::str::from_utf8(&pending[start..start + valid]).expect("validated prefix"),
                );
                match error.error_len() {
                    Some(bad) => {
                        out.push('\u{FFFD}');
                        start += valid + bad;
                    }
                    None => {
                        start += valid;
                        break;
                    }
                }
            }
        }
    }
    pending.drain(..start);
    out
}

fn apply_terminal_env(cmd: &mut CommandBuilder) {
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "Oleafly");
    cmd.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
    if let Some(locale) = crate::proc::fallback_utf8_locale() {
        cmd.env("LANG", locale);
    }
}

fn clear_appimage_env(cmd: &mut CommandBuilder) {
    let Some(program) = cmd.get_argv().first().cloned() else {
        return;
    };
    let changes = crate::proc::appimage_env_changes(&program, |name| {
        cmd.get_env(name).map(std::ffi::OsStr::to_os_string)
    });
    for (name, value) in changes {
        match value {
            Some(value) => cmd.env(name, value),
            None => cmd.env_remove(name),
        }
    }
}

fn project_shell(
    project_id: &str,
    root: &Path,
    autostart: bool,
    mut cmd: CommandBuilder,
) -> Result<CommandBuilder, String> {
    clear_appimage_env(&mut cmd);
    let Some(hardening) = crate::trust::git_restriction(project_id, root)? else {
        return Ok(cmd);
    };
    if autostart {
        return Err(crate::app_error::AppError::new(
            crate::trust::Capability::TerminalAutostart.error_code(),
        )
        .into());
    }
    for (key, value) in hardening {
        cmd.env(key, value);
    }
    Ok(cmd)
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TerminalOpenOptions {
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: Option<BTreeMap<String, String>>,
    #[serde(default)]
    pub shell: Option<ShellChoice>,
    #[serde(default)]
    pub launch: bool,
    #[serde(default)]
    pub slot: Option<u32>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TerminalOpened {
    pub id: String,
    pub shell: ShellKind,
    pub shell_id: ShellId,
    pub shell_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root: Option<String>,
}

const PROJECT_HAS_TERMINAL: &str = "the project already has a terminal in this window";

#[tauri::command]
pub async fn term_open<R: Runtime>(
    webview: Webview<R>,
    project_id: String,
    cols: u16,
    rows: u16,
    autostart: Option<bool>,
    options: Option<TerminalOpenOptions>,
    channel: Channel<TerminalEvent>,
) -> Result<TerminalOpened, String> {
    let owner = webview_command_owner(&webview, &project_id)?;
    let ticket = terminal_open_ticket(owner);
    let opened = open_project_terminal(
        ticket,
        project_id,
        (cols, rows),
        autostart.unwrap_or(false),
        options,
        Some(channel),
    )
    .await?;
    crate::app_usage::feature_event(
        "integ.terminal.open",
        "integ.terminal",
        "fpti",
        Some(true),
        None,
        &[],
    );
    Ok(opened)
}

#[tauri::command]
pub async fn term_spawn<R: Runtime>(
    webview: Webview<R>,
    project_id: String,
    cols: u16,
    rows: u16,
    options: Option<TerminalOpenOptions>,
) -> Result<Option<TerminalOpened>, String> {
    let owner = webview_command_owner(&webview, &project_id)?;
    if !list_terminals(&owner).is_empty() {
        return Ok(None);
    }
    let ticket = TerminalOpenTicket {
        first_only: true,
        ..terminal_open_ticket(owner)
    };
    match open_project_terminal(ticket, project_id, (cols, rows), true, options, None).await {
        Ok(opened) => Ok(Some(opened)),
        Err(error) if error == PROJECT_HAS_TERMINAL => Ok(None),
        Err(error) => Err(error),
    }
}

async fn open_project_terminal(
    ticket: TerminalOpenTicket,
    project_id: String,
    (cols, rows): (u16, u16),
    autostart: bool,
    options: Option<TerminalOpenOptions>,
    channel: Option<Channel<TerminalEvent>>,
) -> Result<TerminalOpened, String> {
    let root = crate::paths::project_dir(&project_id)?;
    let options = options.unwrap_or_default();
    let build = crate::paths::existing_build_dir(&project_id).ok().flatten();
    let cwd = env::terminal_cwd(&root, build.as_deref(), options.cwd.as_deref())?;
    let host_root = crate::program_locator::child_path(&root)
        .to_str()
        .map(str::to_owned);
    let mut launch_env = env::validate_launch_env(&options.env.unwrap_or_default(), cfg!(windows))?;
    launch_env.extend(env::launch_command_env(options.launch, cfg!(windows)));
    let choice = options.shell.unwrap_or_default();
    let slot = options.slot.unwrap_or_default();
    let cli = CliEnv::current();
    tauri::async_runtime::spawn_blocking(move || {
        let spec = shell::resolve_shell(&choice, cfg!(windows), &shell::SystemProbe)?;
        let mut cmd = CommandBuilder::new(&spec.program);
        cmd.args(&spec.args);
        env::apply_session_env(&mut cmd, &spec, &cli, &launch_env);
        let cmd = project_shell(&project_id, &root, autostart, cmd)?;
        let details = SessionDetails {
            slot,
            shell: spec.kind,
            shell_id: spec.id,
            shell_name: spec.name.clone(),
            root: host_root.clone(),
        };
        let id = open_terminal_with_ticket(&cwd, ticket, (cols, rows), channel, cmd, details)?;
        Ok(TerminalOpened {
            id,
            shell: spec.kind,
            shell_id: spec.id,
            shell_name: spec.name,
            root: host_root,
        })
    })
    .await
    .map_err(|e| format!("failed to start shell: {e}"))?
}

#[tauri::command]
pub async fn term_shells() -> Vec<ShellOption> {
    tauri::async_runtime::spawn_blocking(|| {
        shell::shell_options(cfg!(windows), &shell::SystemProbe)
    })
    .await
    .unwrap_or_default()
}

struct TerminalOpenTicket {
    owner: SessionOwner,
    generation: u64,
    first_only: bool,
}

fn terminal_open_ticket(owner: SessionOwner) -> TerminalOpenTicket {
    let generation = SESSIONS
        .lock()
        .expect("terminal registry poisoned")
        .get_or_insert_with(SessionRegistry::default)
        .generation(&owner.window_label);
    TerminalOpenTicket {
        owner,
        generation,
        first_only: false,
    }
}

#[cfg(test)]
fn open_terminal(
    cwd: &Path,
    owner: SessionOwner,
    cols: u16,
    rows: u16,
    channel: Channel<TerminalEvent>,
    cmd: CommandBuilder,
) -> Result<String, String> {
    open_terminal_with_ticket(
        cwd,
        terminal_open_ticket(owner),
        (cols, rows),
        Some(channel),
        cmd,
        SessionDetails::default(),
    )
}

const MAX_WINDOW_SESSIONS: usize = 30;

trait Evictable {
    fn idle_since(&self) -> Option<Instant>;
}

impl Evictable for TermSession {
    fn idle_since(&self) -> Option<Instant> {
        let state = self.output.lock();
        (state.channel.is_none() && !state.activity.busy).then_some(state.attached_at)
    }
}

fn make_room<T: Evictable>(
    registry: &mut SessionRegistry<T>,
    owner: &SessionOwner,
) -> Result<Option<T>, String> {
    let window = |record: &OwnedSession<T>| record.owner.window_label == owner.window_label;
    if registry
        .sessions
        .values()
        .filter(|record| window(record))
        .count()
        < MAX_WINDOW_SESSIONS
    {
        return Ok(None);
    }
    let victim = registry
        .sessions
        .iter()
        .filter(|(_, record)| window(record) && record.owner.project_id != owner.project_id)
        .filter_map(|(id, record)| Some((record.session.idle_since()?, id.clone())))
        .min()
        .map(|(_, id)| id)
        .ok_or_else(|| "too many terminals are open in this window".to_string())?;
    Ok(registry.remove_unchecked(&victim))
}

fn open_terminal_with_ticket(
    cwd: &Path,
    ticket: TerminalOpenTicket,
    (cols, rows): (u16, u16),
    channel: Option<Channel<TerminalEvent>>,
    mut cmd: CommandBuilder,
    details: SessionDetails,
) -> Result<String, String> {
    let started = Instant::now();
    let pty = portable_pty::native_pty_system()
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("failed to open pty: {e}"))?;
    let pty_ready = started.elapsed();

    cmd.cwd(cwd);
    apply_terminal_env(&mut cmd);
    let mut child = pty
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("failed to start shell: {e}"))?;
    let pid = child
        .process_id()
        .ok_or_else(|| "failed to identify shell process".to_string())?;
    let spawned = started.elapsed();
    let containment = match crate::proc::contain_process_tree(pid) {
        Ok(containment) => containment,
        Err(error) => {
            if exited_within(&mut *child, CONTAINMENT_EXIT_GRACE) {
                eprintln!("term: shell {pid} exited before it could be contained ({error})");
                crate::proc::ProcessTreeGuard::for_exited_child()
            } else {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("failed to contain shell process: {error}"));
            }
        }
    };
    let contained = started.elapsed();
    drop(pty.slave);

    let (reader, writer) = terminal_streams(&*pty.master)?;
    let flow = OutputFlow::new();
    let output = SessionOutput::new(channel, Arc::clone(&flow), (cols, rows));
    let notices = Arc::clone(&output);
    let writer = TerminalWriter::start(writer, Some(Box::new(move |event| notices.send(event))))?;

    let child = Arc::new(Mutex::new(child));
    let session = TermSession {
        master: Arc::new(Mutex::new(pty.master)),
        writer,
        child: Arc::clone(&child),
        containment,
        flow: Arc::clone(&flow),
        output: Arc::clone(&output),
        shell_pid: pid,
        details,
    };
    let owner = ticket.owner.clone();
    let details = session.details.clone();
    let (id, evicted) = {
        let mut sessions = SESSIONS.lock().expect("terminal registry poisoned");
        let registry = sessions.get_or_insert_with(SessionRegistry::default);
        if registry.generation(&ticket.owner.window_label) != ticket.generation {
            drop(sessions);
            drop(reader);
            stop_session(session);
            return Err("terminal window was reloaded while the shell was starting".into());
        }
        if ticket.first_only && registry.owned(&ticket.owner).next().is_some() {
            drop(sessions);
            drop(reader);
            stop_session(session);
            return Err(PROJECT_HAS_TERMINAL.into());
        }
        let evicted = match make_room(registry, &ticket.owner) {
            Ok(evicted) => evicted,
            Err(error) => {
                drop(sessions);
                drop(reader);
                stop_session(session);
                return Err(error);
            }
        };
        (registry.insert(ticket.owner, session), evicted)
    };
    stop_sessions_in_background(evicted.into_iter().collect());
    eprintln!(
        "term: session {id} opened pty={:.1}ms spawn={:.1}ms contain={:.1}ms",
        pty_ready.as_secs_f64() * 1000.0,
        (spawned - pty_ready).as_secs_f64() * 1000.0,
        (contained - spawned).as_secs_f64() * 1000.0
    );

    spawn_exit_poller(id.clone(), Arc::clone(&child));
    let record = OwnedSession {
        owner,
        session: ExitedSession {
            id: id.clone(),
            details,
            output,
        },
    };
    if let Err(error) = spawn_output_pump(record, reader, flow, child) {
        if let Some(session) = take_session(&id) {
            stop_session(session);
        }
        return Err(format!("failed to start terminal output: {error}"));
    }

    Ok(id)
}

const CONTAINMENT_EXIT_GRACE: Duration = Duration::from_millis(250);

fn exited_within(child: &mut (dyn portable_pty::Child + Send + Sync), patience: Duration) -> bool {
    let deadline = Instant::now() + patience;
    loop {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn terminal_streams(master: &(dyn MasterPty + Send)) -> Result<TerminalStreams, String> {
    #[cfg(unix)]
    {
        use std::os::fd::{AsRawFd, BorrowedFd};
        let fd = master.as_raw_fd().ok_or("terminal input is unavailable")?;
        // SAFETY: the master owns `fd` and outlives this borrow, which is cloned at once.
        let fd = unsafe { BorrowedFd::borrow_raw(fd) }
            .try_clone_to_owned()
            .map_err(|error| format!("failed to open terminal input: {error}"))?;
        // SAFETY: `fd` is an open descriptor owned by this function.
        let flags = unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_GETFL) };
        if flags < 0
            // SAFETY: as above; only the status flags of the same descriptor change.
            || unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0
        {
            return Err(format!(
                "failed to configure terminal input: {}",
                std::io::Error::last_os_error()
            ));
        }
        let reader = fd
            .try_clone()
            .map_err(|error| format!("failed to open terminal output: {error}"))?;
        Ok((
            Box::new(TerminalReader(std::fs::File::from(reader))),
            Box::new(std::fs::File::from(fd)),
        ))
    }
    #[cfg(not(unix))]
    {
        let reader = master
            .try_clone_reader()
            .map_err(|e| format!("failed to read pty: {e}"))?;
        let writer = master
            .take_writer()
            .map_err(|error| format!("failed to write pty: {error}"))?;
        Ok((reader, writer))
    }
}

/// ConPTY keeps the reader blocked until the pseudo console closes, so a shell
/// that exits on its own never EOFs the reader on Windows. Poll for the exit
/// and drop the session; closing the master unblocks the reader, which then
/// delivers the exit event. The poller ends when the session is torn down
/// elsewhere and its registry clone of the child goes away.
fn spawn_exit_poller(poll_id: String, child: SharedChild) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(250));
        if Arc::strong_count(&child) == 1 {
            break;
        }
        let exited = child
            .lock()
            .ok()
            .and_then(|mut child| child.try_wait().ok().flatten())
            .is_some();
        if !exited {
            continue;
        }
        eprintln!("term: session {poll_id} shell exited");
        if let Some(session) = take_exited_session(&poll_id) {
            stop_session(session);
        }
        break;
    });
}

fn take_session(session_id: &str) -> Option<TermSession> {
    let mut sessions = SESSIONS.lock().expect("terminal registry poisoned");
    sessions
        .as_mut()
        .and_then(|registry| registry.remove_unchecked(session_id))
}

fn take_exited_session(session_id: &str) -> Option<TermSession> {
    let mut sessions = SESSIONS.lock().expect("terminal registry poisoned");
    let registry = sessions.as_mut()?;
    let owner = registry.sessions.get(session_id)?.owner.clone();
    let mut session = registry.remove_unchecked(session_id)?;
    let flow = std::mem::replace(&mut session.flow, OutputFlow::new());
    draining().insert(
        session_id.to_string(),
        OwnedSession {
            owner,
            session: flow,
        },
    );
    Some(session)
}

fn spawn_output_pump(
    record: OwnedSession<ExitedSession>,
    reader: Box<dyn Read + Send>,
    flow: Arc<OutputFlow>,
    child: SharedChild,
) -> std::io::Result<()> {
    let (queue, chunks) = sync_channel::<Vec<u8>>(OUTPUT_QUEUE_CHUNKS);
    std::thread::Builder::new()
        .name("oleafly-terminal-read".into())
        .spawn(move || read_output(reader, &queue))?;
    std::thread::Builder::new()
        .name("oleafly-terminal-output".into())
        .spawn(move || {
            let ExitedSession { id, output, .. } = &record.session;
            emit_output(id, &chunks, output, &flow);
            finish_output(record, &child);
        })?;
    Ok(())
}

fn read_output(mut reader: Box<dyn Read + Send>, queue: &SyncSender<Vec<u8>>) {
    let mut buffer = vec![0u8; OUTPUT_READ_BYTES];
    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => {
                if queue.send(buffer[..count].to_vec()).is_err() {
                    break;
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
            Err(_) => break,
        }
    }
}

fn emit_output(
    session_id: &str,
    chunks: &Receiver<Vec<u8>>,
    output: &SessionOutput,
    flow: &OutputFlow,
) {
    let mut pending: Vec<u8> = Vec::new();
    let mut last_flush: Option<Instant> = None;
    while let Some(batch) = next_batch(chunks, last_flush, OUTPUT_BATCH_WINDOW, OUTPUT_BATCH_BYTES)
    {
        pending.extend_from_slice(&batch);
        let data = drain_utf8_lossy(&mut pending);
        if data.is_empty() {
            continue;
        }
        if !flow.wait_for_room() {
            pending.clear();
            continue;
        }
        output.record(data);
        activity::schedule_unless_pending(session_id, activity::OUTPUT_CHECK);
        last_flush = Some(Instant::now());
    }
    if !pending.is_empty() && !flow.is_closed() {
        output.record(String::from_utf8_lossy(&pending).into_owned());
    }
}

fn finish_output(record: OwnedSession<ExitedSession>, child: &SharedChild) {
    let session_id = record.session.id.as_str();
    let session = take_session(session_id);
    let open = session.is_some();
    if let Some(session) = session {
        stop_session(session);
    }
    let drained = draining().remove(session_id).is_some();
    activity::forget(session_id);
    let status = child
        .lock()
        .ok()
        .and_then(|mut child| child.try_wait().ok().flatten());
    let (code, signal) = exit_details(status.as_ref());
    eprintln!("term: session {session_id} exited code={code:?} signal={signal:?}");
    let unseen = record.session.output.finish(SessionExit { code, signal });
    if unseen && (open || drained) {
        keep_exited(record);
    }
}

fn exit_details(status: Option<&portable_pty::ExitStatus>) -> (Option<u32>, Option<String>) {
    let Some(status) = status else {
        return (None, None);
    };
    match status.signal() {
        Some(signal) => (None, Some(signal_label(signal))),
        None => (Some(status.exit_code()), None),
    }
}

#[cfg(unix)]
fn signal_label(description: &str) -> String {
    const NAMES: &[(i32, &str)] = &[
        (libc::SIGHUP, "SIGHUP"),
        (libc::SIGINT, "SIGINT"),
        (libc::SIGQUIT, "SIGQUIT"),
        (libc::SIGILL, "SIGILL"),
        (libc::SIGTRAP, "SIGTRAP"),
        (libc::SIGABRT, "SIGABRT"),
        (libc::SIGBUS, "SIGBUS"),
        (libc::SIGFPE, "SIGFPE"),
        (libc::SIGKILL, "SIGKILL"),
        (libc::SIGUSR1, "SIGUSR1"),
        (libc::SIGSEGV, "SIGSEGV"),
        (libc::SIGUSR2, "SIGUSR2"),
        (libc::SIGPIPE, "SIGPIPE"),
        (libc::SIGALRM, "SIGALRM"),
        (libc::SIGTERM, "SIGTERM"),
    ];
    NAMES
        .iter()
        .find(|(number, _)| {
            // SAFETY: strsignal returns null or a NUL-terminated string that stays valid until the
            // next strsignal call on this thread, and it is copied before that.
            let text = unsafe {
                let text = libc::strsignal(*number);
                (!text.is_null()).then(|| {
                    std::ffi::CStr::from_ptr(text)
                        .to_string_lossy()
                        .into_owned()
                })
            };
            text.as_deref() == Some(description)
        })
        .map_or_else(|| description.to_string(), |(_, name)| (*name).to_string())
}

#[cfg(not(unix))]
fn signal_label(description: &str) -> String {
    description.to_string()
}

fn stop_session(session: TermSession) {
    stop_sessions(vec![session]);
}

fn stop_sessions(sessions: Vec<TermSession>) {
    let stopping: Vec<Stopping> = sessions.into_iter().map(Stopping::hang_up).collect();
    #[cfg(unix)]
    {
        let deadline = Instant::now() + HANGUP_GRACE;
        while Instant::now() < deadline && !stopping.iter().all(Stopping::exited) {
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    for session in stopping {
        session.kill();
    }
}

struct Stopping {
    child: SharedChild,
    #[cfg(unix)]
    foreground: Option<i32>,
    #[cfg(unix)]
    containment: crate::proc::ProcessTreeGuard,
    #[cfg(unix)]
    master: SharedMaster,
}

impl Stopping {
    #[cfg(unix)]
    fn hang_up(session: TermSession) -> Self {
        let TermSession {
            master,
            writer,
            child,
            containment,
            flow,
            shell_pid,
            ..
        } = session;
        flow.close();
        let shell_group = shell_pid as i32;
        let foreground = jobs::unix_foreground_group(
            shell_group,
            master
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .process_group_leader(),
        );
        crate::proc::signal_process_group(shell_group, libc::SIGHUP);
        if let Some(group) = foreground {
            crate::proc::signal_process_group(group, libc::SIGHUP);
        }
        drop(writer);
        Self {
            child,
            foreground,
            containment,
            master,
        }
    }

    #[cfg(windows)]
    fn hang_up(session: TermSession) -> Self {
        let TermSession {
            master,
            writer,
            child,
            containment,
            flow,
            ..
        } = session;
        flow.close();
        drop(writer);
        drop(containment);
        drop(master);
        Self { child }
    }

    #[cfg(unix)]
    fn exited(&self) -> bool {
        self.child
            .lock()
            .ok()
            .and_then(|mut child| child.try_wait().ok().flatten())
            .is_some()
    }

    fn kill(self) {
        #[cfg(unix)]
        {
            if let Some(group) = self.foreground {
                crate::proc::signal_process_group(group, libc::SIGKILL);
            }
            drop(self.containment);
            drop(self.master);
        }
        if let Ok(mut child) = self.child.lock() {
            if !matches!(child.try_wait(), Ok(Some(_))) {
                let _ = child.kill();
            }
            let _ = child.wait();
        };
    }
}

#[tauri::command]
pub fn term_write<R: Runtime>(
    webview: Webview<R>,
    project_id: String,
    id: String,
    data: String,
) -> Result<(), String> {
    let owner = webview_command_owner(&webview, &project_id)?;
    let _receipt = write_terminal(&owner, &id, &data)?;
    Ok(())
}

fn write_terminal(owner: &SessionOwner, id: &str, data: &str) -> Result<WriteReceipt, String> {
    let receipt = {
        let sessions = SESSIONS.lock().expect("terminal registry poisoned");
        let session = sessions
            .as_ref()
            .ok_or_else(|| "terminal session is not open".to_string())?
            .get(id, owner)?;
        session.writer.enqueue(data).map_err(String::from)?
    };
    if data.contains(['\r', '\n']) {
        activity::schedule(id, activity::INPUT_CHECK);
    }
    Ok(receipt)
}

#[tauri::command]
pub fn term_ack<R: Runtime>(
    webview: Webview<R>,
    project_id: String,
    id: String,
    bytes: u64,
) -> Result<(), String> {
    let owner = webview_command_owner(&webview, &project_id)?;
    ack_terminal(&owner, &id, bytes)
}

fn ack_terminal(owner: &SessionOwner, id: &str, bytes: u64) -> Result<(), String> {
    let open = {
        let sessions = SESSIONS.lock().expect("terminal registry poisoned");
        match sessions.as_ref() {
            Some(registry) if registry.sessions.contains_key(id) => {
                Some(Arc::clone(&registry.get(id, owner)?.flow))
            }
            _ => None,
        }
    };
    let flow = match open {
        Some(flow) => flow,
        None => {
            let draining = draining();
            let record = draining
                .get(id)
                .ok_or_else(|| "terminal session is not open".to_string())?;
            if &record.owner != owner {
                return Err("terminal session belongs to another window or project".to_string());
            }
            Arc::clone(&record.session)
        }
    };
    flow.ack(usize::try_from(bytes).unwrap_or(usize::MAX));
    Ok(())
}

#[tauri::command]
pub async fn term_foreground<R: Runtime>(
    webview: Webview<R>,
    project_id: Option<String>,
    ids: Option<Vec<String>>,
) -> Result<Vec<TerminalJob>, String> {
    let window_label = crate::caller::own_window_label(&webview).unwrap_or_default();
    let probes = foreground_probes(&window_label, project_id.as_deref(), ids.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        probes
            .into_iter()
            .filter_map(ForegroundProbe::job)
            .collect()
    })
    .await
    .map_err(|error| format!("failed to check the terminals: {error}"))
}

struct ForegroundProbe {
    id: String,
    shell_pid: u32,
    #[cfg(unix)]
    master: SharedMaster,
    #[cfg(windows)]
    processes: std::io::Result<Vec<u32>>,
    #[cfg(windows)]
    recent_output: bool,
}

impl TermSession {
    fn probe(&self, id: &str) -> ForegroundProbe {
        ForegroundProbe {
            id: id.to_string(),
            shell_pid: self.shell_pid,
            #[cfg(unix)]
            master: Arc::clone(&self.master),
            #[cfg(windows)]
            processes: self.containment.process_ids(),
            #[cfg(windows)]
            recent_output: self.flow.output_within(jobs::WSL_BUSY_WINDOW),
        }
    }
}

fn foreground_probes(
    window_label: &str,
    project_id: Option<&str>,
    ids: Option<&[String]>,
) -> Result<Vec<ForegroundProbe>, String> {
    require_terminal_window(window_label)?;
    if let Some(project_id) = project_id {
        crate::paths::validate_project_id(project_id)?;
    }
    let sessions = SESSIONS.lock().expect("terminal registry poisoned");
    let Some(registry) = sessions.as_ref() else {
        return Ok(Vec::new());
    };
    Ok(registry
        .matching(|owner| {
            owner.window_label == window_label
                && project_id.is_none_or(|wanted| owner.project_id == wanted)
        })
        .filter(|(id, _)| ids.is_none_or(|wanted| wanted.iter().any(|candidate| candidate == id)))
        .filter(|(_, session)| session.output.was_shown())
        .map(|(id, session)| session.probe(id))
        .collect())
}

impl ForegroundProbe {
    #[cfg(unix)]
    fn job(self) -> Option<TerminalJob> {
        let foreground = self
            .master
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .process_group_leader();
        let group = jobs::unix_foreground_group(self.shell_pid as i32, foreground)?;
        Some(TerminalJob {
            id: self.id,
            process: crate::proc::process_name(group)
                .map(|name| activity::program_label(&name, || activity::process_args(group))),
        })
    }

    #[cfg(windows)]
    fn job(self) -> Option<TerminalJob> {
        let processes: Vec<(u32, String)> = self
            .processes
            .ok()?
            .into_iter()
            .map(|pid| {
                (
                    pid,
                    crate::proc::process_image_name(pid).unwrap_or_default(),
                )
            })
            .collect();
        let image = jobs::windows_terminal_job(self.shell_pid, &processes, self.recent_output)?;
        let name = image
            .map(|image| jobs::display_process_name(&image))
            .filter(|name| !name.is_empty());
        Some(TerminalJob {
            id: self.id,
            process: name,
        })
    }
}

fn check_activity(id: &str) {
    let found = {
        let sessions = SESSIONS.lock().expect("terminal registry poisoned");
        sessions
            .as_ref()
            .and_then(|registry| registry.sessions.get(id))
            .map(|record| (record.session.probe(id), Arc::clone(&record.session.output)))
    };
    let Some((probe, output)) = found else {
        return;
    };
    let job = probe.job();
    let activity = Activity {
        busy: job.is_some(),
        program: job.and_then(|job| job.process),
    };
    let busy = activity.busy;
    output.set_activity(activity);
    if busy {
        activity::schedule(id, activity::BUSY_CHECK);
    }
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TerminalSessionInfo {
    pub id: String,
    pub slot: u32,
    pub shell: ShellKind,
    pub shell_id: ShellId,
    pub shell_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root: Option<String>,
    pub cols: u16,
    pub rows: u16,
    pub busy: bool,
    pub program: Option<String>,
    pub attached: bool,
    pub exited: bool,
}

fn session_info(id: &str, details: &SessionDetails, output: &SessionOutput) -> TerminalSessionInfo {
    let state = output.lock();
    TerminalSessionInfo {
        id: id.to_string(),
        slot: details.slot,
        shell: details.shell,
        shell_id: details.shell_id,
        shell_name: details.shell_name.clone(),
        root: details.root.clone(),
        cols: state.size.0,
        rows: state.size.1,
        busy: state.activity.busy && state.exit.is_none(),
        program: state.activity.program.clone(),
        attached: state.channel.is_some(),
        exited: state.exit.is_some(),
    }
}

#[tauri::command]
pub fn term_list<R: Runtime>(
    webview: Webview<R>,
    project_id: String,
) -> Result<Vec<TerminalSessionInfo>, String> {
    let owner = webview_command_owner(&webview, &project_id)?;
    Ok(list_terminals(&owner))
}

fn list_terminals(owner: &SessionOwner) -> Vec<TerminalSessionInfo> {
    let mut list: Vec<TerminalSessionInfo> = exited()
        .iter()
        .filter(|record| &record.owner == owner)
        .map(|OwnedSession { session, .. }| {
            session_info(&session.id, &session.details, &session.output)
        })
        .collect();
    let sessions = SESSIONS.lock().expect("terminal registry poisoned");
    if let Some(registry) = sessions.as_ref() {
        list.extend(
            registry
                .owned(owner)
                .map(|(id, session)| session_info(id, &session.details, &session.output)),
        );
    }
    list.sort_by(|left, right| {
        left.slot
            .cmp(&right.slot)
            .then_with(|| left.id.cmp(&right.id))
    });
    list
}

#[tauri::command]
pub async fn term_attach<R: Runtime>(
    webview: Webview<R>,
    project_id: String,
    id: String,
    cols: u16,
    rows: u16,
    channel: Channel<TerminalEvent>,
) -> Result<TerminalSessionInfo, String> {
    let owner = webview_command_owner(&webview, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        attach_terminal(&owner, &id, (cols, rows), channel)
    })
    .await
    .map_err(|error| format!("failed to attach the terminal: {error}"))?
}

fn attach_terminal(
    owner: &SessionOwner,
    id: &str,
    (cols, rows): (u16, u16),
    channel: Channel<TerminalEvent>,
) -> Result<TerminalSessionInfo, String> {
    if let Some(ended) = attach_exited(owner, id, &channel)? {
        return Ok(ended);
    }
    if cols > 0 && rows > 0 {
        resize_terminal(owner, id, cols, rows)?;
    }
    let output = {
        let sessions = SESSIONS.lock().expect("terminal registry poisoned");
        Arc::clone(
            &sessions
                .as_ref()
                .ok_or_else(|| "terminal session is not open".to_string())?
                .get(id, owner)?
                .output,
        )
    };
    output.attach(channel)?;
    let sessions = SESSIONS.lock().expect("terminal registry poisoned");
    let session = sessions
        .as_ref()
        .ok_or_else(|| "terminal session is not open".to_string())?
        .get(id, owner)?;
    Ok(session_info(id, &session.details, &session.output))
}

#[tauri::command]
pub fn term_detach<R: Runtime>(
    webview: Webview<R>,
    project_id: String,
    id: String,
    channel: Option<u32>,
) -> Result<(), String> {
    let owner = webview_command_owner(&webview, &project_id)?;
    detach_terminal(&owner, &id, channel);
    Ok(())
}

fn detach_terminal(owner: &SessionOwner, id: &str, channel: Option<u32>) {
    let output = {
        let sessions = SESSIONS.lock().expect("terminal registry poisoned");
        sessions
            .as_ref()
            .and_then(|registry| registry.get(id, owner).ok())
            .map(|session| Arc::clone(&session.output))
    };
    if let Some(output) = output {
        output.detach(channel);
    }
}

#[tauri::command]
pub async fn term_resize<R: Runtime>(
    webview: Webview<R>,
    project_id: String,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let owner = webview_command_owner(&webview, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || resize_terminal(&owner, &id, cols, rows))
        .await
        .map_err(|error| format!("failed to resize terminal: {error}"))?
}

fn resize_terminal(owner: &SessionOwner, id: &str, cols: u16, rows: u16) -> Result<(), String> {
    // ResizePseudoConsole can wait on ConPTY. Never keep the global registry
    // locked while resizing, or even input/close for other terminals stalls.
    let (master, output) = {
        let sessions = SESSIONS.lock().expect("terminal registry poisoned");
        let session = sessions
            .as_ref()
            .ok_or_else(|| "terminal session is not open".to_string())?
            .get(id, owner)?;
        (Arc::clone(&session.master), Arc::clone(&session.output))
    };
    let master = master.lock().unwrap_or_else(PoisonError::into_inner);
    master
        .resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("failed to resize terminal: {e}"))?;
    output.lock().size = (cols, rows);
    Ok(())
}

#[tauri::command]
pub fn term_kill<R: Runtime>(
    webview: Webview<R>,
    project_id: String,
    id: String,
) -> Result<(), String> {
    let owner = webview_command_owner(&webview, &project_id)?;
    kill_terminal(&owner, &id)
}

fn kill_terminal(owner: &SessionOwner, id: &str) -> Result<(), String> {
    let session = {
        let mut sessions = SESSIONS.lock().expect("terminal registry poisoned");
        if let Some(registry) = sessions.as_mut() {
            registry.remove(id, owner)?
        } else {
            None
        }
    };
    if session.is_none() {
        exited().retain(|record| &record.owner != owner || record.session.id != id);
        let flow = {
            let mut draining = draining();
            match draining.get(id) {
                Some(record) if &record.owner == owner => {
                    draining.remove(id).map(|record| record.session)
                }
                _ => None,
            }
        };
        if let Some(flow) = flow {
            flow.close();
        }
    }
    stop_sessions_in_background(session.into_iter().collect());
    Ok(())
}

#[cfg(test)]
mod tests;
