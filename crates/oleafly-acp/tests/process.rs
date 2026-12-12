use std::io::{BufRead, Write};
use std::sync::Arc;
use std::time::Duration;

use oleafly_acp::launch::PARENT_SESSION_ENV;
use oleafly_acp::{AcpClient, NullHost};
use oleafly_sandbox::process::identity::{probe, ProcessProbe};

const ROLE: &str = "OLEAFLY_ACP_FAKE_AGENT";
const PIDS: &str = "OLEAFLY_ACP_FAKE_PIDS";
const NAMES: &str = "OLEAFLY_ACP_FAKE_NAMES";
const CHOSEN: &str = "ELECTRON_RUN_AS_NODE";

fn main() {
    match std::env::var(ROLE).as_deref() {
        Ok("tree") => fake_tree_agent(),
        Ok("stderr") => fake_noisy_agent(),
        Ok("names") => fake_naming_agent(),
        Ok("session") => start_an_agent_inside_a_session(),
        _ => run_cases(),
    }
}

fn fake_naming_agent() {
    let names: Vec<String> = std::env::vars_os()
        .map(|(name, _)| name.to_string_lossy().into_owned())
        .collect();
    std::fs::write(std::env::var(NAMES).unwrap(), names.join("\n")).unwrap();
}

fn start_an_agent_inside_a_session() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let mut command = self_command("names");
        command.env(CHOSEN, "1");
        let client = AcpClient::spawn(command, Arc::new(NullHost)).await.unwrap();
        tokio::time::timeout(Duration::from_secs(10), async {
            while !client.is_closed() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
    });
}

#[allow(clippy::zombie_processes)]
fn fake_tree_agent() {
    let mut sleeper = if cfg!(windows) {
        let mut command = std::process::Command::new("ping");
        command.args(["-n", "60", "127.0.0.1"]);
        command
    } else {
        let mut command = std::process::Command::new("sleep");
        command.arg("60");
        command
    };
    let child = sleeper
        .stdout(std::process::Stdio::null())
        .spawn()
        .expect("start the grandchild");
    if let Ok(path) = std::env::var(PIDS) {
        std::fs::write(path, child.id().to_string()).unwrap();
    }
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let Ok(message) = serde_json::from_str::<serde_json::Value>(&line) else {
            continue;
        };
        if message["method"] == "initialize" {
            let answer = serde_json::json!({"jsonrpc": "2.0", "id": message["id"],
                "result": {"protocolVersion": 1, "agentCapabilities": {}}});
            writeln!(stdout, "{answer}").unwrap();
            stdout.flush().unwrap();
        }
    }
}

fn fake_noisy_agent() {
    let mut stderr = std::io::stderr();
    for _ in 0..(20 * 1024 / 7) {
        let _ = stderr.write_all(b"\x07noise\n");
    }
    let _ = stderr.flush();
}

fn self_command(role: &str) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(std::env::current_exe().unwrap());
    command.env(ROLE, role);
    command
}

fn run_cases() {
    let trials = [
        (
            "shutting_down_the_client_kills_the_agent_s_children",
            shutting_down_the_client_kills_the_agent_s_children as fn() -> Result<(), String>,
        ),
        (
            "stderr_tail_keeps_the_last_lines_without_control_characters",
            stderr_tail_keeps_the_last_lines_without_control_characters,
        ),
        (
            "an_agent_never_inherits_the_session_oleafly_runs_in",
            an_agent_never_inherits_the_session_oleafly_runs_in,
        ),
    ]
    .into_iter()
    .map(|(name, case)| {
        libtest_mimic::Trial::test(name, move || case().map_err(libtest_mimic::Failed::from))
    })
    .collect();
    libtest_mimic::run(&libtest_mimic::Arguments::from_args(), trials).exit();
}

fn shutting_down_the_client_kills_the_agent_s_children() -> Result<(), String> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| error.to_string())?;
    runtime.block_on(async {
        let directory = tempfile::tempdir().map_err(|error| error.to_string())?;
        let pids = directory.path().join("pids");
        let mut command = self_command("tree");
        command.env(PIDS, &pids);
        let client = AcpClient::spawn(command, Arc::new(NullHost)).await?;
        client
            .request(
                "initialize",
                serde_json::json!({"protocolVersion": 1}),
                Duration::from_secs(10),
            )
            .await
            .map_err(|error| error.to_string())?;
        let grandchild: u32 = tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                if let Some(pid) = std::fs::read_to_string(&pids)
                    .ok()
                    .and_then(|text| text.trim().parse().ok())
                {
                    return pid;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .map_err(|_| "the fake agent never recorded its child".to_string())?;
        client.shutdown().await;
        tokio::time::timeout(Duration::from_secs(5), async {
            while probe(grandchild) != ProcessProbe::Gone {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .map_err(|_| "the agent's child outlived the client".to_string())
    })
}

fn stderr_tail_keeps_the_last_lines_without_control_characters() -> Result<(), String> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| error.to_string())?;
    runtime.block_on(async {
        let client = AcpClient::spawn(self_command("stderr"), Arc::new(NullHost)).await?;
        tokio::time::timeout(Duration::from_secs(10), async {
            while !client.is_closed() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .map_err(|_| "the noisy agent never exited".to_string())?;
        let tail = client.stderr_tail();
        if tail.len() > 1000 || tail.contains('\u{7}') || !tail.contains("noise") {
            return Err(format!("unexpected tail: {tail:?}"));
        }
        Ok(())
    })
}

fn an_agent_never_inherits_the_session_oleafly_runs_in() -> Result<(), String> {
    let directory = tempfile::tempdir().map_err(|error| error.to_string())?;
    let names = directory.path().join("names");
    let mut session = std::process::Command::new(std::env::current_exe().unwrap());
    session
        .env(ROLE, "session")
        .env(NAMES, &names)
        .env("OLEAFLY_ACP_KEPT", "1");
    for name in PARENT_SESSION_ENV {
        session.env(name, "from-the-parent-session");
    }
    let status = session.status().map_err(|error| error.to_string())?;
    if !status.success() {
        return Err(format!("the session process failed: {status}"));
    }
    let names = std::fs::read_to_string(&names).map_err(|error| error.to_string())?;
    let names: Vec<&str> = names.lines().collect();
    let leaked: Vec<&str> = PARENT_SESSION_ENV
        .iter()
        .copied()
        .filter(|name| *name != CHOSEN && names.contains(name))
        .collect();
    if !leaked.is_empty() {
        return Err(format!("the agent inherited {leaked:?}"));
    }
    if !names.contains(&"OLEAFLY_ACP_KEPT") || !names.contains(&CHOSEN) {
        return Err("the agent lost a variable it should keep".into());
    }
    Ok(())
}
