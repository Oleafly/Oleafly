use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex, PoisonError};
use std::time::Duration;

use oleafly_sandbox::process::{contain_process_tree, isolate_process_tree, ProcessTreeGuard};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

use crate::protocol::{read_message, write_message, Request, Response, PROTOCOL_VERSION};
use crate::LiveError;

const STDERR_TAIL_BYTES: usize = 4 * 1024;

/// How to start the engine.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EngineCommand {
    pub program: PathBuf,
    /// The support files that came with the program.
    pub pack: Option<PathBuf>,
    pub working_dir: PathBuf,
    /// Never reach the network for a package.
    pub offline: bool,
    /// Variables to set, or to remove when there is no value.
    pub environment: Vec<(String, Option<OsString>)>,
}

impl EngineCommand {
    fn arguments(&self) -> Vec<OsString> {
        let mut arguments: Vec<OsString> = vec![
            "preview".into(),
            "--protocol".into(),
            PROTOCOL_VERSION.to_string().into(),
        ];
        if let Some(pack) = &self.pack {
            arguments.extend(["--pack".into(), pack.clone().into_os_string()]);
        }
        if self.offline {
            arguments.push("--only-cached".into());
        }
        arguments
    }
}

type Reader = Box<dyn AsyncRead + Send + Unpin>;
type Writer = Box<dyn AsyncWrite + Send + Unpin>;

struct Pipe {
    reader: Reader,
    broken: bool,
}

pub(crate) struct Engine {
    pid: u32,
    input: Mutex<Writer>,
    output: Mutex<Pipe>,
    child: StdMutex<Option<Child>>,
    guard: StdMutex<Option<ProcessTreeGuard>>,
    stderr: Arc<StdMutex<String>>,
}

impl Engine {
    pub(crate) fn start(spec: &EngineCommand) -> Result<Self, LiveError> {
        let failed = |error: String| LiveError::Start(error);
        let mut command = Command::new(&spec.program);
        command
            .args(spec.arguments())
            .current_dir(&spec.working_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        for (name, value) in &spec.environment {
            match value {
                Some(value) => command.env(name, value),
                None => command.env_remove(name),
            };
        }
        isolate_process_tree(&mut command);
        let mut child = command.spawn().map_err(|error| failed(error.to_string()))?;
        let pid = child
            .id()
            .ok_or_else(|| failed("it exited at once".into()))?;
        let guard = match contain_process_tree(pid) {
            Ok(guard) => guard,
            Err(error) => {
                let _ = child.start_kill();
                return Err(failed(error.to_string()));
            }
        };
        let (Some(input), Some(output), Some(mut errors)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err(failed("its streams are missing".into()));
        };
        let stderr = Arc::new(StdMutex::new(String::new()));
        let tail = stderr.clone();
        tokio::spawn(async move {
            let mut buffer = [0_u8; 1024];
            while let Ok(read @ 1..) = errors.read(&mut buffer).await {
                let mut tail = tail.lock().unwrap_or_else(PoisonError::into_inner);
                tail.push_str(&String::from_utf8_lossy(&buffer[..read]));
                if tail.len() > STDERR_TAIL_BYTES {
                    let mut cut = tail.len() - STDERR_TAIL_BYTES;
                    while !tail.is_char_boundary(cut) {
                        cut += 1;
                    }
                    tail.drain(..cut);
                }
            }
        });
        let mut engine = Self::over(Box::new(input), Box::new(BufReader::new(output)));
        engine.pid = pid;
        engine.child = StdMutex::new(Some(child));
        engine.guard = StdMutex::new(Some(guard));
        engine.stderr = stderr;
        Ok(engine)
    }

    pub(crate) fn over(input: Writer, reader: Reader) -> Self {
        Self {
            pid: 0,
            input: Mutex::new(input),
            output: Mutex::new(Pipe {
                reader,
                broken: false,
            }),
            child: StdMutex::default(),
            guard: StdMutex::default(),
            stderr: Arc::default(),
        }
    }

    /// Sends one request and reads its reply. A request that is dropped or
    /// times out leaves the stream out of step, so the engine is ended.
    pub(crate) async fn ask(
        &self,
        request: &Request<'_>,
        limit: Duration,
    ) -> Result<Response, LiveError> {
        let mut pipe = self.output.lock().await;
        if pipe.broken {
            return Err(LiveError::Stopped);
        }
        pipe.broken = true;
        let answered = tokio::time::timeout(limit, async {
            write_message(&mut *self.input.lock().await, request).await?;
            read_message(&mut pipe.reader).await
        })
        .await
        .unwrap_or(Err(LiveError::TimedOut));
        match answered {
            Ok(Response::Error { message }) => {
                pipe.broken = false;
                Err(LiveError::Refused(message))
            }
            Ok(response) => {
                pipe.broken = false;
                Ok(response)
            }
            Err(error) => {
                self.kill();
                Err(error)
            }
        }
    }

    /// Stops the running operation. The engine sends no reply to this.
    pub(crate) async fn cancel(&self) -> Result<(), LiveError> {
        write_message(&mut *self.input.lock().await, &Request::Cancel).await
    }

    pub(crate) fn pid(&self) -> u32 {
        self.pid
    }

    pub(crate) fn running(&self) -> bool {
        self.child
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_mut()
            .is_some_and(|child| matches!(child.try_wait(), Ok(None)))
    }

    pub(crate) fn last_words(&self) -> String {
        self.stderr
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .trim()
            .to_owned()
    }

    pub(crate) fn kill(&self) {
        drop(
            self.guard
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .take(),
        );
        if let Some(child) = self
            .child
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_mut()
        {
            let _ = child.start_kill();
        }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_engine_is_told_its_protocol_pack_and_whether_it_may_download() {
        let mut command = EngineCommand {
            program: "texyon".into(),
            pack: Some("pack".into()),
            working_dir: ".".into(),
            offline: true,
            environment: Vec::new(),
        };
        assert_eq!(
            command.arguments(),
            [
                "preview",
                "--protocol",
                "3",
                "--pack",
                "pack",
                "--only-cached"
            ]
        );
        command.offline = false;
        command.pack = None;
        assert_eq!(command.arguments(), ["preview", "--protocol", "3"]);
    }
}
