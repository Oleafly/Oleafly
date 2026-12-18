use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};

use crate::process_identity::{self, ProcessIdentity, ProcessProbe};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Server {
    pid: u32,
    started: u64,
    owner: ProcessIdentity,
}

static FILE: Mutex<()> = Mutex::new(());

fn alive(pid: u32, started: u64) -> bool {
    matches!(
        process_identity::probe(pid),
        ProcessProbe::Running { started: Some(now) } if now == started
    )
}

fn read(path: &Path) -> Vec<Server> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write(path: &Path, servers: &[Server]) {
    if servers.is_empty() {
        let _ = std::fs::remove_file(path);
        return;
    }
    if let Ok(bytes) = serde_json::to_vec(servers) {
        let _ = crate::sandbox::atomic_write(path, &bytes);
    }
}

pub(crate) fn record_path(file: &str) -> Option<PathBuf> {
    if cfg!(test) || cfg!(windows) {
        return None;
    }
    crate::paths::oleafly_root()
        .ok()
        .map(|root| root.join(file))
}

pub(crate) fn remember(path: &Path, pid: u32) {
    let ProcessProbe::Running {
        started: Some(started),
    } = process_identity::probe(pid)
    else {
        return;
    };
    let owner = process_identity::current();
    let _file = FILE.lock().unwrap_or_else(PoisonError::into_inner);
    let mut servers: Vec<Server> = read(path)
        .into_iter()
        .filter(|server| alive(server.pid, server.started))
        .collect();
    servers.push(Server {
        pid,
        started,
        owner,
    });
    write(path, &servers);
}

pub(crate) fn stop_and_log(path: &Path, what: &str) {
    let stopped = stop(path);
    if stopped > 0 {
        let _ = crate::project::append_app_log(format!(
            "Stopped {what} left running by an earlier Oleafly ({stopped})."
        ));
    }
}

fn stop(path: &Path) -> usize {
    let current = process_identity::current();
    let _file = FILE.lock().unwrap_or_else(PoisonError::into_inner);
    let mut kept = Vec::new();
    let mut stopped = 0;
    for server in read(path) {
        if !alive(server.pid, server.started) {
            continue;
        }
        if server.owner == current
            || process_identity::owner_is_live(Some(server.owner), current, process_identity::probe)
        {
            kept.push(server);
            continue;
        }
        if kill_group(server.pid) {
            stopped += 1;
        }
    }
    write(path, &kept);
    stopped
}

#[cfg(unix)]
fn kill_group(pid: u32) -> bool {
    let Ok(group) = libc::pid_t::try_from(pid) else {
        return false;
    };
    unsafe { libc::kill(-group, libc::SIGKILL) == 0 || libc::kill(group, libc::SIGKILL) == 0 }
}

#[cfg(not(unix))]
fn kill_group(_pid: u32) -> bool {
    false
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::process::CommandExt;
    use std::time::Duration;

    fn spawn_group_leader() -> std::process::Child {
        let mut command = std::process::Command::new("sleep");
        command.arg("300");
        unsafe {
            command.pre_exec(|| {
                if libc::setpgid(0, 0) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        command.spawn().unwrap()
    }

    fn reaped(child: &mut std::process::Child) -> bool {
        for _ in 0..100 {
            if child.try_wait().unwrap().is_some() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }

    fn started(pid: u32) -> u64 {
        match process_identity::probe(pid) {
            ProcessProbe::Running {
                started: Some(started),
            } => started,
            other => panic!("{pid} is not running: {other:?}"),
        }
    }

    #[test]
    fn a_server_whose_app_is_gone_is_stopped_and_forgotten() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("servers.json");
        let mut owner = std::process::Command::new("true").spawn().unwrap();
        let owner_pid = owner.id();
        owner.wait().unwrap();
        let mut orphan = spawn_group_leader();
        let record = Server {
            pid: orphan.id(),
            started: started(orphan.id()),
            owner: ProcessIdentity {
                pid: owner_pid,
                started: Some(1),
            },
        };
        write(&path, &[record]);
        assert_eq!(stop(&path), 1);
        assert!(reaped(&mut orphan));
        assert!(!path.exists());
    }

    #[test]
    fn a_server_of_a_running_app_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("servers.json");
        let mut app = spawn_group_leader();
        let mut server = spawn_group_leader();
        let record = Server {
            pid: server.id(),
            started: started(server.id()),
            owner: ProcessIdentity {
                pid: app.id(),
                started: Some(started(app.id())),
            },
        };
        write(&path, &[record]);
        assert_eq!(stop(&path), 0);
        assert!(server.try_wait().unwrap().is_none());
        assert_eq!(read(&path), vec![record]);
        for child in [&mut server, &mut app] {
            child.kill().unwrap();
            child.wait().unwrap();
        }
    }

    #[test]
    fn a_reused_process_id_is_never_stopped() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("servers.json");
        let mut stranger = spawn_group_leader();
        let record = Server {
            pid: stranger.id(),
            started: started(stranger.id()).wrapping_sub(1),
            owner: ProcessIdentity {
                pid: u32::MAX - 1,
                started: Some(1),
            },
        };
        write(&path, &[record]);
        assert_eq!(stop(&path), 0);
        assert!(stranger.try_wait().unwrap().is_none());
        assert!(!path.exists());
        stranger.kill().unwrap();
        stranger.wait().unwrap();
    }

    #[test]
    fn a_server_this_app_started_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("servers.json");
        let mut server = spawn_group_leader();
        remember(&path, server.id());
        assert_eq!(stop(&path), 0);
        assert!(server.try_wait().unwrap().is_none());
        assert_eq!(read(&path).len(), 1);
        server.kill().unwrap();
        server.wait().unwrap();
    }

    #[test]
    fn remembering_drops_servers_that_already_stopped() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("servers.json");
        let mut first = spawn_group_leader();
        remember(&path, first.id());
        first.kill().unwrap();
        first.wait().unwrap();
        let mut second = spawn_group_leader();
        remember(&path, second.id());
        let servers = read(&path);
        assert_eq!(servers.len(), 1);
        assert_eq!(servers[0].pid, second.id());
        assert_eq!(servers[0].owner, process_identity::current());
        second.kill().unwrap();
        second.wait().unwrap();
    }
}
