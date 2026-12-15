use super::preferences::AgentRuntimeInfo;
use super::{
    catalog, protocol,
    redact::Redactor,
    review::ReviewHooks,
    runtime::{permission_paths_allowed, prompt_usage, AcpRuntime},
    store::Store,
    types::*,
};
use crate::agent_turns::{TurnBegin, TurnChanges};
use crate::test_wait::{self, CHILD_PATIENCE};
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

pub(crate) fn fixture_temp() -> tempfile::TempDir {
    tempfile::Builder::new()
        .prefix("oleafly-acp-fixture-")
        .tempdir()
        .unwrap()
}

pub(crate) fn fixture_python() -> std::path::PathBuf {
    // The official Windows installer exposes python.exe, not python3.exe.
    #[cfg(windows)]
    let python = catalog::discover("python").or_else(|| catalog::discover("python3"));
    #[cfg(not(windows))]
    let python = catalog::discover("python3");
    let python = python.expect("Python 3 is required for ACP protocol fixtures");
    #[cfg(target_os = "macos")]
    let python = python
        .canonicalize()
        .unwrap_or_else(|_| python.clone())
        .parent()
        .and_then(Path::parent)
        .map(|prefix| prefix.join("Resources/Python.app/Contents/MacOS/Python"))
        .filter(|path| path.is_file())
        .unwrap_or(python);
    python
}

pub(crate) fn fixture_definition(extra: Vec<String>, root: &Path) -> AgentDefinition {
    let python = fixture_python();
    let script = Path::new(file!())
        .parent()
        .unwrap()
        .join("tests/fixtures/agent.py");
    let script = if script.is_absolute() {
        script
    } else {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join(script.strip_prefix("src-tauri").unwrap_or(&script))
    };
    let mut args = vec!["-u".into(), script.to_string_lossy().into_owned()];
    args.extend(extra);
    args.extend(["--fixture-root".into(), root.to_string_lossy().into_owned()]);
    AgentDefinition {
        id: "fixture-agent".into(),
        name: "Fixture agent".into(),
        version: "1.0.0".into(),
        description: String::new(),
        builtin: false,
        distribution: Distribution {
            command: Some(CommandDistribution {
                executable: python.to_string_lossy().into_owned(),
                args,
            }),
            ..Distribution::default()
        },
    }
}

#[cfg(unix)]
pub(crate) fn codex_bridge(root: &Path, extra: &[&str]) -> AgentDefinition {
    use std::os::unix::fs::PermissionsExt;
    let command = fixture_definition(
        extra
            .iter()
            .map(|argument| (*argument).to_owned())
            .collect(),
        root,
    )
    .distribution
    .command
    .unwrap();
    let quoted: Vec<String> = std::iter::once(command.executable)
        .chain(command.args)
        .map(|part| format!("'{}'", part.replace('\'', "'\\''")))
        .collect();
    let wrapper = root.join("codex-acp");
    std::fs::write(
        &wrapper,
        format!("#!/bin/sh\nexec {} \"$@\"\n", quoted.join(" ")),
    )
    .unwrap();
    std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o755)).unwrap();
    AgentDefinition {
        id: "fixture-codex".into(),
        name: "Fixture Codex".into(),
        version: "1.0.0".into(),
        description: String::new(),
        builtin: false,
        distribution: Distribution {
            command: Some(CommandDistribution {
                executable: wrapper.to_string_lossy().into_owned(),
                args: Vec::new(),
            }),
            ..Distribution::default()
        },
    }
}

pub(crate) async fn runtime(
    extra: Vec<String>,
) -> (tempfile::TempDir, Arc<AcpRuntime>, SessionSnapshot) {
    let temp = fixture_temp();
    let definition = fixture_definition(extra, temp.path());
    runtime_for(temp, definition, ReviewHooks::default()).await
}

async fn runtime_for(
    temp: tempfile::TempDir,
    definition: AgentDefinition,
    review: ReviewHooks,
) -> (tempfile::TempDir, Arc<AcpRuntime>, SessionSnapshot) {
    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    let runtime = AcpRuntime::with_review_hooks(temp.path().join("acp"), review).unwrap();
    runtime
        .register(&serde_json::to_string(&definition).unwrap())
        .unwrap();
    let session = runtime
        .start(StartSession {
            project_id: "test-project".into(),
            project_path: project,
            agent_id: definition.id,
            owner: Some("fixture-window".into()),
            ..StartSession::default()
        })
        .await
        .unwrap();
    (temp, runtime, session)
}

const STEER_TEXT: &str = "Also fix the abstract";

struct LateSteer {
    temp: tempfile::TempDir,
    runtime: Arc<AcpRuntime>,
    id: String,
    steered: Result<SteerOutcome, String>,
    reviews: Arc<Mutex<Vec<String>>>,
}

fn logged_reviews(reviews: &Arc<Mutex<Vec<String>>>, settle: Duration) -> ReviewHooks {
    let (copied, compared) = (reviews.clone(), reviews.clone());
    let copies = AtomicUsize::new(0);
    ReviewHooks {
        turn_begin: Arc::new(move |_, _, _| {
            let copy = format!("copy-{}", copies.fetch_add(1, Ordering::SeqCst));
            copied.lock().unwrap().push(format!("take {copy}"));
            TurnBegin {
                snapshot_id: Some(copy),
                unavailable: None,
            }
        }),
        turn_finish: Arc::new(move |_, snapshot| {
            compared.lock().unwrap().push(format!("compare {snapshot}"));
            std::thread::sleep(settle);
            TurnChanges {
                snapshot_id: Some(snapshot.into()),
                more_files: 1,
                ..TurnChanges::default()
            }
        }),
        head_state: Arc::new(|_| None),
    }
}

async fn late_steer(outcome: &str) -> LateSteer {
    late_steer_with(outcome, &[]).await
}

async fn late_steer_with(outcome: &str, extra: &[&str]) -> LateSteer {
    late_steer_settling(outcome, extra, Duration::ZERO).await
}

async fn late_steer_settling(outcome: &str, extra: &[&str], settle: Duration) -> LateSteer {
    let temp = fixture_temp();
    let arguments = ["--caps-v126", "--record-requests", "--late-steer", outcome]
        .iter()
        .chain(extra)
        .map(|argument| argument.to_string())
        .collect();
    let definition = fixture_definition(arguments, temp.path());
    let reviews = Arc::default();
    let hooks = logged_reviews(&reviews, settle);
    let (temp, runtime, snapshot) = runtime_for(temp, definition, hooks).await;
    let id = snapshot.session.id;
    let turn = {
        let runtime = runtime.clone();
        let id = id.clone();
        tokio::spawn(async move { runtime.prompt(&id, "hold".into(), Vec::new()).await })
    };
    test_wait::read_until(
        &temp.path().join("requests.jsonl"),
        CHILD_PATIENCE,
        |text| text.contains("\"hold\"").then_some(()),
    )
    .await
    .expect("the agent never received the running turn");
    let steered = runtime.steer(&id, STEER_TEXT.into()).await;
    turn.await.unwrap().unwrap();
    LateSteer {
        temp,
        runtime,
        id,
        steered,
        reviews,
    }
}

async fn until_event(
    runtime: &AcpRuntime,
    id: &str,
    wanted: impl Fn(&AcpEvent) -> bool,
) -> AcpEvent {
    tokio::time::timeout(CHILD_PATIENCE, async {
        loop {
            let events = runtime.events_all(id).unwrap();
            if let Some(event) = events.into_iter().find(|event| wanted(event)) {
                return event;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the event never arrived")
}

fn steer_messages(runtime: &AcpRuntime, id: &str) -> Vec<AcpEvent> {
    runtime
        .events_all(id)
        .unwrap()
        .into_iter()
        .filter(|event| event.kind == "user_message" && event.data["text"] == STEER_TEXT)
        .collect()
}

fn deliveries(temp: &tempfile::TempDir) -> Vec<String> {
    std::fs::read_to_string(temp.path().join("requests.jsonl"))
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str::<Value>(line).unwrap())
        .filter(|entry| entry["params"]["prompt"][0]["text"] == STEER_TEXT)
        .map(|entry| entry["method"].as_str().unwrap_or_default().to_owned())
        .collect()
}

#[tokio::test]
async fn a_late_steer_keeps_its_turn_open_when_the_running_turn_reports_active_late() {
    let LateSteer {
        temp: _temp,
        runtime,
        id,
        steered,
        ..
    } = late_steer_with("startedNewTurn", &["--late-active"]).await;
    assert_eq!(steered, Ok(SteerOutcome::Injected));
    let own = steer_messages(&runtime, &id)[0].turn_id.clone();
    assert_eq!(
        runtime.steer(&id, "Finish up".into()).await,
        Ok(SteerOutcome::Injected)
    );
    until_event(&runtime, &id, |event| {
        event.kind == "turn_complete" && event.turn_id == own
    })
    .await;
    let events = runtime.events_all(&id).unwrap();
    assert!(events.iter().any(|event| event.turn_id == own
        && event.kind == "agent_message_chunk"
        && event.data["content"]["text"] == "Done: Finish up"));
    assert!(!events.iter().any(|event| event.kind == "notice"));
}

#[tokio::test]
async fn a_late_steer_the_agent_starts_a_turn_with_runs_once_as_its_own_turn() {
    let LateSteer {
        temp,
        runtime,
        id,
        steered,
        reviews,
    } = late_steer("startedNewTurn").await;
    assert_eq!(steered, Ok(SteerOutcome::Injected));
    let events = runtime.events_all(&id).unwrap();
    let held = events
        .iter()
        .find(|event| event.kind == "user_message" && event.data["text"] == "hold")
        .unwrap();
    let ended = events
        .iter()
        .find(|event| event.kind == "turn_complete")
        .unwrap();
    let mine = steer_messages(&runtime, &id);
    assert_eq!(mine.len(), 1);
    assert!(mine[0].data.get("steered").is_none());
    assert_ne!(mine[0].turn_id, held.turn_id);
    assert!(ended.sequence < mine[0].sequence);
    assert_eq!(runtime.record(&id).unwrap().status, SessionStatus::Running);
    let own = mine[0].turn_id.clone();
    assert_eq!(
        runtime.steer(&id, "Finish up".into()).await,
        Ok(SteerOutcome::Injected)
    );
    let finished = until_event(&runtime, &id, |event| {
        event.kind == "turn_complete" && event.turn_id == own
    })
    .await;
    assert_eq!(finished.data["stopReason"], "end_turn");
    let events = runtime.events_all(&id).unwrap();
    assert!(events.iter().any(|event| event.turn_id == own
        && event.kind == "agent_message_chunk"
        && event.data["content"]["text"] == "Done: Finish up"));
    assert!(events.iter().any(|event| event.turn_id == own
        && event.kind == "turn_changes"
        && event.data["snapshotId"] == "copy-1"));
    assert_eq!(
        reviews.lock().unwrap()[..3],
        ["take copy-0", "take copy-1", "compare copy-0"]
    );
    assert_eq!(runtime.record(&id).unwrap().status, SessionStatus::Ready);
    assert_eq!(deliveries(&temp), ["_session/steering"]);
    runtime
        .prompt(&id, "after".into(), Vec::new())
        .await
        .unwrap();
    assert_eq!(steer_messages(&runtime, &id).len(), 1);
    runtime.close(&id).await.unwrap();
}

#[tokio::test]
async fn a_turn_the_agent_starts_keeps_what_arrives_before_the_last_turn_settles() {
    let LateSteer {
        temp: _temp,
        runtime,
        id,
        steered,
        ..
    } = late_steer_settling(
        "startedNewTurn",
        &["--early-output"],
        Duration::from_millis(800),
    )
    .await;
    assert_eq!(steered, Ok(SteerOutcome::Injected));
    let own = steer_messages(&runtime, &id)[0].turn_id.clone();
    until_event(&runtime, &id, |event| {
        event.kind == "tool_call" && event.turn_id == own
    })
    .await;
    until_event(&runtime, &id, |event| {
        event.turn_id == own
            && event.kind == "agent_message_chunk"
            && event.data["content"]["text"] == "Already working"
    })
    .await;
    let permissions = runtime.snapshot(&id).await.unwrap().permissions;
    assert_eq!(permissions.len(), 1);
    assert_eq!(Some(&permissions[0].turn_id), own.as_ref());
    runtime
        .resolve_permission(&id, &permissions[0].id, Some("yes".into()))
        .await
        .unwrap();
    let finished = until_event(&runtime, &id, |event| {
        event.kind == "turn_complete" && event.turn_id == own
    })
    .await;
    assert_eq!(finished.data["stopReason"], "end_turn");
    let events = runtime.events_all(&id).unwrap();
    assert!(events.iter().any(|event| event.turn_id == own
        && event.kind == "agent_message_chunk"
        && event.data["content"]["text"]
            .as_str()
            .is_some_and(|text| text.contains("\"yes\""))));
    assert!(!events.iter().any(|event| event.kind == "notice"));
    runtime.close(&id).await.unwrap();
}

#[tokio::test]
async fn stopping_a_turn_the_agent_started_itself_cancels_it_and_keeps_the_session() {
    let late = late_steer("startedNewTurn").await;
    assert_eq!(late.steered, Ok(SteerOutcome::Injected));
    let own = steer_messages(&late.runtime, &late.id)[0].turn_id.clone();
    late.runtime.cancel(&late.id).await.unwrap();
    let stopped = until_event(&late.runtime, &late.id, |event| {
        event.kind == "turn_complete" && event.turn_id == own
    })
    .await;
    assert_eq!(stopped.data["stopReason"], "cancelled");
    assert_eq!(
        late.runtime.record(&late.id).unwrap().status,
        SessionStatus::Ready
    );
    late.runtime
        .prompt(&late.id, "after".into(), Vec::new())
        .await
        .unwrap();
    late.runtime.close(&late.id).await.unwrap();
}

#[tokio::test]
async fn a_late_steer_the_agent_hands_back_is_sent_once_as_the_next_prompt() {
    let LateSteer {
        temp,
        runtime,
        id,
        steered,
        reviews,
    } = late_steer("promptRequired").await;
    assert_eq!(steered, Ok(SteerOutcome::PromptRequired));
    let dropped = || reviews.lock().unwrap().contains(&"compare copy-1".into());
    tokio::time::timeout(CHILD_PATIENCE, async {
        while !dropped() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the copy for a turn that never started was never let go");
    assert!(steer_messages(&runtime, &id).is_empty());
    runtime
        .prompt(&id, STEER_TEXT.into(), Vec::new())
        .await
        .unwrap();
    let mine = steer_messages(&runtime, &id);
    assert_eq!(mine.len(), 1);
    assert!(mine[0].data.get("steered").is_none());
    assert_eq!(deliveries(&temp), ["_session/steering", "session/prompt"]);
    runtime.close(&id).await.unwrap();
}

#[tokio::test]
async fn any_other_steer_answer_is_an_error_that_keeps_the_message_and_hides_secrets() {
    let refused = super::runtime::STEER_REFUSED;
    for (word, code, shown) in [
        ("failed", refused, "failed"),
        ("absorbedIntoPlan", refused, "absorbedIntoPlan"),
        (
            "sk-fixture-steer-outcome-0123",
            refused,
            "[credential omitted]",
        ),
        ("", super::runtime::STEER_UNANSWERED, ""),
    ] {
        let LateSteer {
            runtime,
            id,
            steered,
            ..
        } = late_steer(word).await;
        let error = steered.unwrap_err();
        assert!(super::failures::is_code(&error, code), "{error}");
        assert!(error.contains(shown), "{error}");
        assert!(!error.contains("sk-fixture"), "{error}");
        assert!(steer_messages(&runtime, &id).is_empty());
        runtime.close(&id).await.unwrap();
    }
}

#[test]
fn unknown_capabilities_are_disabled_and_versions_are_checked() {
    let caps = capabilities_from_initialize(&json!({"protocolVersion":1})).unwrap();
    assert!(!caps.image && !caps.load_session && !caps.resume);
    assert!(capabilities_from_initialize(&json!({"protocolVersion":2})).is_err());
    let caps = capabilities_from_initialize(&json!({"protocolVersion":1,"agentCapabilities":{"loadSession":true,"sessionCapabilities":{"resume":{}}}})).unwrap();
    assert!(caps.load_session && caps.resume);
}

#[test]
fn distribution_registration_rejects_ranges_credentials_and_path_traversal() {
    assert!(catalog::package_parts("@example/agent@1.2.3", true).is_ok());
    for package in [
        "agent@latest",
        "agent@^1.0.0",
        "https://example.org/a@1.0.0",
        "../agent@1.0.0",
        "agent@1.0.0;echo",
    ] {
        assert!(catalog::package_parts(package, true).is_err(), "{package}");
    }
    let mut definition = catalog::builtins().remove(0);
    definition
        .distribution
        .npx
        .as_mut()
        .unwrap()
        .args
        .push("--api-key=hidden".into());
    assert!(catalog::validate(&definition).is_err());
    assert!(!catalog::safe_relative(Path::new("../escape")));
    assert!(!catalog::safe_relative(Path::new("C:\\escape")));
    assert!(catalog::safe_relative(Path::new("./bin/agent")));
}

#[tokio::test]
async fn malformed_oversized_and_truncated_frames_fail() {
    use tokio::io::BufReader;
    let value = b"{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n";
    assert!(protocol::read_frame(&mut BufReader::new(&value[..]))
        .await
        .unwrap()
        .is_some());
    assert!(
        protocol::read_frame(&mut BufReader::new(&b"not json\n"[..]))
            .await
            .is_err()
    );
    assert!(
        protocol::read_frame(&mut BufReader::new(&b"{\"jsonrpc\":\"2.0\"}"[..]))
            .await
            .is_err()
    );
    let oversized = vec![b'x'; protocol::MAX_FRAME + 1];
    assert!(protocol::read_frame(&mut BufReader::new(&oversized[..]))
        .await
        .is_err());
}

#[tokio::test]
async fn controlled_process_negotiates_streams_persists_and_resumes_without_duplicates() {
    let raw_input_marker = new_id();
    let (temp, runtime, snapshot) = runtime(vec![
        String::new(),
        "--raw-input-marker".into(),
        raw_input_marker.clone(),
    ])
    .await;
    let id = snapshot.session.id;
    assert_eq!(snapshot.session.agent_version.as_deref(), Some("1.2.3"));
    assert!(snapshot.session.capabilities.image);
    assert!(runtime.set_model(&id, "stale-model").await.is_err());
    let model = runtime.set_model(&id, "fixture-second").await.unwrap();
    assert_eq!(
        model.session.controls.model_id.as_deref(),
        Some("fixture-second")
    );
    let finished = runtime
        .prompt(&id, "Hello".into(), Vec::new())
        .await
        .unwrap();
    assert_eq!(finished.session.status, SessionStatus::Ready);
    let events = runtime.events(&id, 0, 500).unwrap().events;
    let kinds: Vec<_> = events.iter().map(|event| event.kind.as_str()).collect();
    assert!(kinds
        .windows(3)
        .any(|kinds| kinds == ["agent_thought_chunk", "tool_call", "tool_call_update"]));
    assert!(events.iter().any(|event| event.kind == "usage"
        && event.data["source"] == "acp_prompt"
        && event.data["inputTokens"] == 11));
    assert!(events.iter().any(|event| event.kind == "usage"
        && event.data["source"] == "acp_context"
        && event.data["inputTokens"].is_null()));
    assert!(!serde_json::to_string(&events)
        .unwrap()
        .contains(&raw_input_marker));
    assert!(events
        .iter()
        .all(|event| event.data.get("rawInput").is_none()));
    runtime.close(&id).await.unwrap();
    let before = runtime.events(&id, 0, 500).unwrap().events.len();
    let reopened = runtime
        .reconnect(&id, Some("fixture-window".into()))
        .await
        .unwrap();
    assert_eq!(reopened.session.status, SessionStatus::Ready);
    assert_eq!(
        runtime.events(&id, 0, 500).unwrap().events.len(),
        before + 1
    );
    runtime.close(&id).await.unwrap();
    drop(runtime);
    let restarted = AcpRuntime::new(temp.path().join("acp")).unwrap();
    assert_eq!(restarted.list("test-project").unwrap().len(), 1);
    assert!(restarted
        .events(&id, 0, 500)
        .unwrap()
        .events
        .iter()
        .any(|event| event.kind == "user_message"));
}

#[tokio::test]
async fn permission_replies_are_scoped_validated_and_expire_on_cancellation() {
    let (_temp, runtime, snapshot) = runtime(Vec::new()).await;
    let id = snapshot.session.id;
    let task_runtime = runtime.clone();
    let task_id = id.clone();
    let task = tokio::spawn(async move {
        task_runtime
            .prompt(&task_id, "permission".into(), Vec::new())
            .await
    });
    let permission = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let snapshot = runtime.snapshot(&id).await.unwrap();
            if let Some(permission) = snapshot.permissions.first() {
                break permission.clone();
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert!(runtime
        .resolve_permission(&id, &permission.id, Some("invented".into()))
        .await
        .is_err());
    assert!(runtime
        .resolve_permission("another-session", &permission.id, Some("yes".into()))
        .await
        .is_err());
    runtime
        .resolve_permission(&id, &permission.id, Some("no".into()))
        .await
        .unwrap();
    assert!(task.await.unwrap().is_ok());
    assert!(runtime
        .resolve_permission(&id, &permission.id, Some("yes".into()))
        .await
        .is_err());
    let answered = runtime
        .events(&id, 0, 500)
        .unwrap()
        .events
        .into_iter()
        .find(|event| event.kind == "permission_resolved")
        .unwrap();
    assert_eq!(answered.data["optionId"], "no");
    assert!(answered.data.get("automatic").is_none());
    let task_runtime = runtime.clone();
    let task_id = id.clone();
    let task = tokio::spawn(async move {
        task_runtime
            .prompt(&task_id, "permission".into(), Vec::new())
            .await
    });
    let second = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let snapshot = runtime.snapshot(&id).await.unwrap();
            if let Some(permission) = snapshot.permissions.first() {
                break permission.id.clone();
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    runtime.cancel(&id).await.unwrap();
    let _ = task.await.unwrap();
    assert!(runtime
        .resolve_permission(&id, &second, Some("yes".into()))
        .await
        .is_err());
    assert!(runtime.snapshot(&id).await.unwrap().permissions.is_empty());
}

#[tokio::test]
async fn a_dismissed_permission_stays_the_users_own_answer() {
    let (_temp, runtime, snapshot) = runtime(Vec::new()).await;
    let id = snapshot.session.id;
    let task_runtime = runtime.clone();
    let task_id = id.clone();
    let task = tokio::spawn(async move {
        task_runtime
            .prompt(&task_id, "permission".into(), Vec::new())
            .await
    });
    let permission = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let snapshot = runtime.snapshot(&id).await.unwrap();
            if let Some(permission) = snapshot.permissions.first() {
                break permission.id.clone();
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    runtime
        .resolve_permission(&id, &permission, None)
        .await
        .unwrap();
    let _ = task.await.unwrap();
    let dismissed = runtime
        .events(&id, 0, 500)
        .unwrap()
        .events
        .into_iter()
        .find(|event| event.kind == "permission_resolved")
        .unwrap();
    assert_eq!(dismissed.data["outcome"], "cancelled");
    assert!(dismissed.data["optionId"].is_null());
    assert!(dismissed.data.get("automatic").is_none());
}

#[tokio::test]
async fn authentication_is_owned_by_the_agent_and_recovers() {
    let (_temp, runtime, snapshot) = runtime(vec!["".into(), "--require-login".into()]).await;
    assert_eq!(snapshot.session.status, SessionStatus::AuthRequired);
    assert!(runtime
        .authenticate(&snapshot.session.id, "unknown", None)
        .await
        .is_err());
    let ready = runtime
        .authenticate(&snapshot.session.id, "fixture-login", None)
        .await
        .unwrap();
    assert_eq!(ready.session.status, SessionStatus::Ready);
    runtime.close(&snapshot.session.id).await.unwrap();
}

#[tokio::test]
async fn crash_retains_partial_transcript_and_no_pending_requests() {
    let (_temp, runtime, snapshot) = runtime(Vec::new()).await;
    assert!(runtime
        .prompt(&snapshot.session.id, "crash".into(), Vec::new())
        .await
        .is_err());
    let events = runtime.events(&snapshot.session.id, 0, 500).unwrap().events;
    assert!(events
        .iter()
        .any(|event| event.data["content"]["text"] == "Partial saved answer"));
    assert!(events
        .iter()
        .any(|event| event.kind == "turn_complete" && event.data["stopReason"] == "error"));
}

#[cfg(unix)]
async fn hanging_turn(
    runtime: &Arc<AcpRuntime>,
    pid_path: &Path,
    id: &str,
    prompt: &str,
) -> (
    tokio::task::JoinHandle<Result<SessionSnapshot, String>>,
    i32,
) {
    let task_runtime = runtime.clone();
    let task_id = id.to_owned();
    let text = prompt.to_owned();
    let task = tokio::spawn(async move { task_runtime.prompt(&task_id, text, Vec::new()).await });
    let pid = test_wait::read_until(pid_path, CHILD_PATIENCE, test_wait::pid)
        .await
        .expect("the fixture never wrote its child's PID");
    (task, pid)
}

#[cfg(unix)]
#[tokio::test]
async fn cancellation_reaps_a_real_descendant_process() {
    let (temp, runtime, snapshot) = runtime(vec!["child.pid".into()]).await;
    let pid_path = temp.path().join("child.pid");
    let id = snapshot.session.id;
    let (task, pid) = hanging_turn(&runtime, &pid_path, &id, "hang-ignore-cancel").await;
    assert_eq!(unsafe { libc::kill(pid, 0) }, 0);
    runtime.cancel(&id).await.unwrap();
    let _ = task.await.unwrap();
    tokio::time::timeout(Duration::from_secs(5), async {
        while unsafe { libc::kill(pid, 0) } == 0 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    assert!(runtime.assert_owner(&id, "fixture-window").await.is_err());
}

#[cfg(unix)]
#[tokio::test]
async fn disconnect_stops_a_working_agent_at_once_and_records_the_turn_as_interrupted() {
    let (temp, runtime, snapshot) = runtime(vec!["child.pid".into()]).await;
    let pid_path = temp.path().join("child.pid");
    let id = snapshot.session.id;
    let agent = runtime.get_live(&id).await.unwrap().pid.unwrap() as i32;
    let (task, child) = hanging_turn(&runtime, &pid_path, &id, "hang-ignore-cancel").await;
    let started = std::time::Instant::now();
    runtime.disconnect(&id).await.unwrap();
    assert!(
        started.elapsed() < Duration::from_secs(9),
        "{:?}",
        started.elapsed()
    );
    let _ = task.await.unwrap();
    tokio::time::timeout(Duration::from_secs(5), async {
        while unsafe { libc::kill(child, 0) } == 0 || unsafe { libc::kill(agent, 0) } == 0 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    let events = runtime.events_all(&id).unwrap();
    assert!(events.iter().any(|event| event.kind == "notice"
        && super::failures::is_code(
            event.data["title"].as_str().unwrap_or_default(),
            super::runtime::DISCONNECTED_TURN
        )));
    assert!(events
        .iter()
        .any(|event| event.kind == "turn_complete" && event.data["stopReason"] == "cancelled"));
    let last = events.last().unwrap();
    assert_eq!(
        (last.kind.as_str(), &last.data["status"]),
        ("status", &json!("disconnected"))
    );
    assert_eq!(
        runtime.record(&id).unwrap().status,
        SessionStatus::Disconnected
    );
    assert!(runtime.assert_owner(&id, "fixture-window").await.is_err());
}

#[cfg(unix)]
#[tokio::test]
async fn cancelling_a_compliant_turn_keeps_the_session_connected() {
    let (temp, runtime, snapshot) = runtime(vec!["child.pid".into()]).await;
    let pid_path = temp.path().join("child.pid");
    let id = snapshot.session.id;
    let (task, pid) = hanging_turn(&runtime, &pid_path, &id, "hang").await;
    runtime.cancel(&id).await.unwrap();
    task.await.unwrap().unwrap();
    assert_eq!(
        runtime.snapshot(&id).await.unwrap().session.status,
        SessionStatus::Ready
    );
    assert!(runtime.assert_owner(&id, "fixture-window").await.is_ok());
    let events = runtime.events(&id, 0, 500).unwrap().events;
    let complete = events
        .iter()
        .find(|event| event.kind == "turn_complete")
        .unwrap();
    assert_eq!(complete.data["stopReason"], "cancelled");
    assert!(complete.data.get("promptDropped").is_none());
    runtime
        .prompt(&id, "after cancel".into(), Vec::new())
        .await
        .unwrap();
    runtime.close(&id).await.unwrap();
    tokio::time::timeout(Duration::from_secs(5), async {
        while unsafe { libc::kill(pid, 0) } == 0 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn a_finished_turn_ends_the_agents_desktop_session() {
    let (_temp, runtime, snapshot) = runtime(Vec::new()).await;
    let id = snapshot.session.id;
    runtime
        .prompt(&id, "Hello".into(), Vec::new())
        .await
        .unwrap();
    assert!(crate::cua_driver::dispatch::TEST_ACP_TURN_ENDS
        .lock()
        .unwrap()
        .contains(&id));
    runtime.close(&id).await.unwrap();
}

#[tokio::test]
async fn acp_sessions_keep_both_bridges_in_one_resource() {
    let (_temp, runtime, snapshot) = runtime(Vec::new()).await;
    let dropped = Arc::new(AtomicUsize::new(0));
    runtime
        .retain_resource(
            &snapshot.session.id,
            (
                DropCounter(dropped.clone()),
                Some(DropCounter(dropped.clone())),
            ),
        )
        .await
        .unwrap();
    assert_eq!(dropped.load(Ordering::SeqCst), 0);
    runtime.stop_all_now();
    assert_eq!(dropped.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn a_failed_turn_keeps_the_agent_connected_and_reports_its_message() {
    let (_temp, runtime, snapshot) = runtime(Vec::new()).await;
    let id = snapshot.session.id;
    let error = runtime
        .prompt(&id, "leak-error".into(), Vec::new())
        .await
        .unwrap_err();
    assert!(error.contains("Agent failure"), "{error}");
    assert_ne!(
        runtime.snapshot(&id).await.unwrap().session.status,
        SessionStatus::Disconnected
    );
    assert!(runtime.assert_owner(&id, "fixture-window").await.is_ok());
    runtime
        .prompt(&id, "after failure".into(), Vec::new())
        .await
        .unwrap();
    runtime.close(&id).await.unwrap();
}

#[test]
fn a_cli_that_prints_its_usage_is_not_quoted_back_at_the_reader() {
    assert!(protocol::reads_as_command_help(
        "-d, --debug Run in debug mode? [boolean] Options: --experimental-acp Starts the agent in ACP mode"
    ));
    assert!(protocol::reads_as_command_help(
        "Usage: gemini [options] Run --help for the full list"
    ));
    assert!(!protocol::reads_as_command_help(
        "Traceback: the agent could not open paper.tex"
    ));
}

#[test]
fn an_agents_wording_decides_whether_a_failure_needs_a_sign_in() {
    assert!(protocol::RpcError::agent(-32000, "Authentication required".into()).auth_required());
    assert!(protocol::RpcError::local(
        "Internal error: Failed to authenticate: OAuth session expired and could not be refreshed"
    )
    .auth_required());
    assert!(!protocol::RpcError::local("Agent failure sk-fixture-credential").auth_required());
    assert!(!protocol::RpcError::local("The agent could not read paper.tex").auth_required());
}

#[tokio::test]
async fn a_login_that_expires_mid_turn_asks_for_sign_in_rather_than_staying_ready() {
    let (_temp, runtime, snapshot) = runtime(Vec::new()).await;
    let id = snapshot.session.id;
    let error = runtime
        .prompt(&id, "auth-expired".into(), Vec::new())
        .await
        .unwrap_err();
    assert!(error.contains("Failed to authenticate"), "{error}");
    assert_eq!(
        runtime.snapshot(&id).await.unwrap().session.status,
        SessionStatus::AuthRequired
    );
    let events = runtime.events(&id, 0, 500).unwrap().events;
    assert!(events
        .iter()
        .any(|event| event.kind == "status" && event.data["status"] == "auth_required"));
    assert!(runtime
        .prompt(&id, "retry before signing in".into(), Vec::new())
        .await
        .is_err());
    runtime.close(&id).await.unwrap();
}

#[tokio::test]
async fn startup_failures_carry_the_agent_stderr_and_leave_no_conversation() {
    let temp = fixture_temp();
    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    let runtime = AcpRuntime::new(temp.path().join("acp")).unwrap();
    runtime
        .register(
            &serde_json::to_string(&fixture_definition(
                vec!["".into(), "--stderr-crash".into()],
                temp.path(),
            ))
            .unwrap(),
        )
        .unwrap();
    let error = runtime
        .start(StartSession {
            project_id: "test-project".into(),
            project_path: project,
            agent_id: "fixture-agent".into(),
            owner: Some("fixture-window".into()),
            ..StartSession::default()
        })
        .await
        .unwrap_err();
    assert!(error.contains("missing runtime"), "{error}");
    assert!(runtime.list("test-project").unwrap().is_empty());
}

#[test]
fn path_policy_denies_symlink_escapes_and_parent_components() {
    let temp = tempfile::tempdir().unwrap();
    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    let root = project.canonicalize().unwrap();
    assert!(permission_paths_allowed(
        &root,
        &json!({"locations":[{"path":"paper.tex"}]})
    ));
    assert!(!permission_paths_allowed(
        &root,
        &json!({"locations":[{"path":"../outside"}]})
    ));
    assert!(!permission_paths_allowed(
        &root,
        &json!({"rawInput":{"path":"/etc/passwd"}})
    ));
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(temp.path(), root.join("linked")).unwrap();
        assert!(!permission_paths_allowed(
            &root,
            &json!({"locations":[{"path":root.join("linked/new.txt")}]})
        ));
    }
}

#[test]
fn missing_usage_is_not_zero_or_context_input() {
    let counters = prompt_usage(&json!({"usage":{"outputTokens":4}})).unwrap();
    assert!(counters.input_tokens.is_none() && counters.cache_read_tokens.is_none());
    assert_eq!(counters.output_tokens, Some(4));
    assert!(prompt_usage(&json!({"stopReason":"end_turn"})).is_none());
}

#[test]
fn the_ledger_reads_prompt_usage_as_the_session_view_does() {
    let answer = json!({"stopReason":"end_turn","_meta":{"quota":{"token_count":{
        "input_tokens": 12, "output_tokens": 3, "cached_read_tokens": 4}}}});
    let counters = prompt_usage(&answer).unwrap();
    assert_eq!(
        (
            counters.input_tokens,
            counters.output_tokens,
            counters.cache_read_tokens
        ),
        (Some(12), Some(3), Some(4))
    );
    let snake = prompt_usage(&json!({"usage":{"input_tokens":7}})).unwrap();
    assert_eq!(snake.input_tokens, Some(7));
}

#[test]
fn secrets_are_removed_from_text_tools_and_permission_payloads() {
    let redactor = Redactor::new(&[
        json!({"headers":[{"name":"Authorization","value":"Bearer bare-secret-123456"}]}),
    ]);
    for value in [
        json!("Bearer bare-secret-123456"),
        json!("echo bare-secret-123456"),
        json!({"title":"Allow bare-secret-123456?","password":"hidden"}),
        json!({"content":[{"text":"key: bare-secret-123456"}],"rawInput":{"token":"hidden"}}),
    ] {
        let redacted = redactor.value(&value).to_string();
        assert!(!redacted.contains("bare-secret-123456"));
        assert!(!redacted.contains("hidden"));
    }
}

#[test]
fn archive_escape_and_symlinks_are_rejected() {
    use std::io::Write;
    let temp = tempfile::tempdir().unwrap();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    zip.start_file("../escape", options).unwrap();
    zip.write_all(b"x").unwrap();
    let bytes = zip.finish().unwrap().into_inner();
    assert!(catalog::extract(&bytes, true, temp.path()).is_err());
    assert!(!temp.path().parent().unwrap().join("escape").exists());
    let mut archive = tar::Builder::new(Vec::new());
    let mut header = tar::Header::new_gnu();
    header.set_entry_type(tar::EntryType::Symlink);
    header.set_size(0);
    header.set_mode(0o600);
    header.set_link_name("/etc/passwd").unwrap();
    header.set_cksum();
    archive.append_data(&mut header, "link", &b""[..]).unwrap();
    let mut gzip = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    gzip.write_all(&archive.into_inner().unwrap()).unwrap();
    assert!(catalog::extract(&gzip.finish().unwrap(), false, temp.path()).is_err());
}

#[test]
fn rebinding_project_paths_skips_task_sessions_and_other_projects() {
    let temp = tempfile::tempdir().unwrap();
    let store = Store::open(temp.path()).unwrap();
    let record = |project: &str, task: Option<&str>| SessionRecord {
        id: new_id(),
        project_id: project.into(),
        project_path: "/old/place".into(),
        agent_id: "a".into(),
        agent_version: None,
        native_session_id: Some("native".into()),
        parent_session_id: None,
        task_id: task.map(Into::into),
        title: "Test".into(),
        status: SessionStatus::Disconnected,
        created_at: 1,
        updated_at: 1,
        turn_id: None,
        capabilities: Capabilities::default(),
        controls: SessionControls::default(),
        auth_methods: Vec::new(),
        error: None,
        last_sequence: 0,
        start_revision: None,
        start_dirty: None,
        ..SessionRecord::default()
    };
    let own = record("p", None);
    let task = record("p", Some("task"));
    let other = record("q", None);
    for session in [&own, &task, &other] {
        store.save(session).unwrap();
    }

    assert_eq!(
        store.rebind_project_path("p", "/new/place", false).unwrap(),
        1
    );
    assert_eq!(store.get(&own.id).unwrap().project_path, "/new/place");
    assert_eq!(
        store.get(&own.id).unwrap().native_session_id.as_deref(),
        Some("native")
    );
    assert_eq!(store.get(&task.id).unwrap().project_path, "/old/place");
    assert_eq!(store.get(&other.id).unwrap().project_path, "/old/place");
    assert_eq!(
        store.rebind_project_path("p", "/new/place", false).unwrap(),
        0
    );

    assert_eq!(
        store.rebind_project_path("p", "/new/place", true).unwrap(),
        1
    );
    assert!(store.get(&own.id).unwrap().native_session_id.is_none());
    assert_eq!(store.get(&own.id).unwrap().updated_at, 1);
    assert_eq!(
        store.get(&task.id).unwrap().native_session_id.as_deref(),
        Some("native")
    );
}

#[tokio::test]
async fn rebinding_a_project_closes_its_live_sessions_and_moves_their_resume_path() {
    let (temp, runtime, snapshot) = runtime(Vec::new()).await;
    let id = snapshot.session.id;
    let native = runtime.record(&id).unwrap().native_session_id;
    assert!(native.is_some());
    let moved = temp.path().join("moved");
    std::fs::create_dir(&moved).unwrap();

    assert_eq!(runtime.close_project_sessions("other-project").await, 0);
    assert_eq!(runtime.close_project_sessions("test-project").await, 1);
    assert_eq!(
        runtime.record(&id).unwrap().status,
        SessionStatus::Disconnected
    );
    assert_eq!(
        runtime
            .rebind_project_paths("test-project", &moved, false)
            .unwrap(),
        1
    );
    let record = runtime.record(&id).unwrap();
    assert_eq!(
        Path::new(&record.project_path),
        moved.canonicalize().unwrap()
    );
    assert_eq!(record.native_session_id, native);

    let reopened = runtime
        .reconnect(&id, Some("fixture-window".into()))
        .await
        .unwrap();
    assert_eq!(reopened.session.status, SessionStatus::Ready);
    runtime.close(&id).await.unwrap();

    assert_eq!(
        runtime
            .rebind_project_paths("test-project", &moved, true)
            .unwrap(),
        1
    );
    assert!(runtime.record(&id).unwrap().native_session_id.is_none());
    assert!(runtime
        .rebind_project_paths("test-project", &temp.path().join("gone"), true)
        .is_err());
}

#[test]
fn reopening_storage_recovers_running_status_without_erasing_events() {
    let temp = tempfile::tempdir().unwrap();
    let store = Store::open(temp.path()).unwrap();
    let session = SessionRecord {
        id: new_id(),
        project_id: "p".into(),
        project_path: temp.path().to_string_lossy().into_owned(),
        agent_id: "a".into(),
        agent_version: None,
        native_session_id: Some("native".into()),
        parent_session_id: None,
        task_id: None,
        title: "Test".into(),
        status: SessionStatus::Running,
        created_at: 1,
        updated_at: 1,
        turn_id: Some("turn".into()),
        capabilities: Capabilities::default(),
        controls: SessionControls::default(),
        auth_methods: Vec::new(),
        error: None,
        last_sequence: 1,
        start_revision: None,
        start_dirty: None,
        ..SessionRecord::default()
    };
    store.save(&session).unwrap();
    let event = AcpEvent {
        session_id: session.id.clone(),
        project_id: "p".into(),
        agent_id: "a".into(),
        model_id: None,
        task_id: None,
        turn_id: Some("turn".into()),
        sequence: 1,
        timestamp: 1,
        kind: "agent_message_chunk".into(),
        data: json!({"content":{"type":"text","text":"partial"}}),
        owner: None,
    };
    store.append(&event, Some(&session)).unwrap();
    drop(store);
    let reopened = Store::open(temp.path()).unwrap();
    assert_eq!(
        reopened.get(&session.id).unwrap().status,
        SessionStatus::Disconnected
    );
    assert_eq!(
        reopened.events(&session.id, 0, 100).unwrap().events.len(),
        1
    );
}

#[test]
fn task_credentials_are_copied_narrowly_and_redacted() {
    let home = tempfile::tempdir().unwrap();
    let temporary = tempfile::tempdir().unwrap();
    std::fs::create_dir(home.path().join(".codex")).unwrap();
    std::fs::write(home.path().join(".codex/auth.json"), br#"{"tokens":{"accessToken":"scoped-access-token-123","refresh_token":"scoped-refresh-token-123"}}"#).unwrap();
    std::fs::write(
        home.path().join(".codex/config.toml"),
        "hook = 'must not copy'",
    )
    .unwrap();
    std::fs::create_dir(home.path().join(".codex/sessions")).unwrap();
    let redactor =
        super::task_launch::prepare_credentials(home.path(), temporary.path(), "codex", &[])
            .unwrap();
    assert!(temporary.path().join(".codex/auth.json").is_file());
    assert!(!temporary.path().join(".codex/config.toml").exists());
    assert!(!temporary.path().join(".codex/sessions").exists());
    assert!(!redactor
        .text("echo scoped-access-token-123 scoped-refresh-token-123")
        .contains("scoped-"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(temporary.path().join(".codex/auth.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }
}

#[cfg(unix)]
#[test]
fn task_credentials_reject_a_symlink_source() {
    let home = tempfile::tempdir().unwrap();
    let temporary = tempfile::tempdir().unwrap();
    std::fs::create_dir(home.path().join(".codex")).unwrap();
    std::fs::write(home.path().join("unrelated.json"), "{}").unwrap();
    std::os::unix::fs::symlink(
        home.path().join("unrelated.json"),
        home.path().join(".codex/auth.json"),
    )
    .unwrap();
    assert!(
        super::task_launch::prepare_credentials(home.path(), temporary.path(), "codex", &[])
            .is_err()
    );
}

#[test]
fn task_availability_distinguishes_platform_and_agent_family() {
    let definitions = catalog::builtins();
    let codex = definitions
        .iter()
        .find(|definition| definition.id == "codex")
        .unwrap();
    assert!(catalog::task_unavailable_reason_for(
        codex,
        "macos",
        &catalog::WindowsTaskSupport::default()
    )
    .unwrap()
    .contains("child processes"));
    assert!(catalog::task_unavailable_reason_for(
        codex,
        "linux",
        &catalog::WindowsTaskSupport::default()
    )
    .is_none());
    let mut renamed = codex.clone();
    renamed.id = "my-custom-agent".into();
    assert!(catalog::task_unavailable_reason_for(
        &renamed,
        "macos",
        &catalog::WindowsTaskSupport::default()
    )
    .is_some());
    for definition in definitions {
        if cfg!(not(windows)) {
            assert!(catalog::task_unavailable_reason_for(
                &definition,
                "windows",
                &catalog::WindowsTaskSupport::default()
            )
            .is_some());
        }
        if !["codex", "hermes", "pi", "antigravity", "copilot"].contains(&definition.id.as_str()) {
            assert!(catalog::task_unavailable_reason_for(
                &definition,
                "macos",
                &catalog::WindowsTaskSupport::default()
            )
            .is_none());
        }
    }
}

#[test]
fn windows_tasks_need_the_sandbox_switch() {
    let claude = catalog::builtins()
        .into_iter()
        .find(|definition| definition.id == "claude")
        .unwrap();
    let off = catalog::WindowsTaskSupport {
        sandbox_on: false,
        node_libuv: Some((1, 60, 0)),
    };
    assert!(
        catalog::task_unavailable_reason_for(&claude, "windows", &off)
            .unwrap()
            .contains("Windows sandbox")
    );
}

#[test]
fn windows_node_agents_wait_for_libuv_1_53() {
    let node_agent = catalog::builtins()
        .into_iter()
        .find(|definition| {
            definition.distribution.npx.is_some()
                && !["codex", "hermes", "pi"].contains(&definition.id.as_str())
        })
        .unwrap();
    let support = |node_libuv| catalog::WindowsTaskSupport {
        sandbox_on: true,
        node_libuv,
    };
    assert!(catalog::task_unavailable_reason_for(
        &node_agent,
        "windows",
        &support(Some((1, 52, 1)))
    )
    .unwrap()
    .contains("libuv 1.53"));
    assert!(catalog::task_unavailable_reason_for(
        &node_agent,
        "windows",
        &support(Some((1, 53, 0)))
    )
    .is_none());
    assert!(catalog::task_unavailable_reason_for(&node_agent, "windows", &support(None)).is_some());
}

#[test]
fn windows_native_agents_follow_the_switch() {
    let mut native = catalog::builtins()
        .into_iter()
        .find(|definition| definition.id == "claude")
        .unwrap();
    native.id = "native-agent".into();
    native.distribution.npx = None;
    native.distribution.uvx = None;
    native.distribution.command = Some(crate::acp::types::CommandDistribution {
        executable: "native-agent.exe".into(),
        args: vec!["acp".into()],
    });
    let on = catalog::WindowsTaskSupport {
        sandbox_on: true,
        node_libuv: None,
    };
    assert!(catalog::task_unavailable_reason_for(&native, "windows", &on).is_none());
}

#[test]
fn hermes_tasks_are_disabled_everywhere_with_the_gateway_reason() {
    let hermes = catalog::builtins()
        .into_iter()
        .find(|definition| definition.id == "hermes")
        .unwrap();
    for os in ["linux", "macos", "windows"] {
        assert!(catalog::task_unavailable_reason_for(
            &hermes,
            os,
            &catalog::WindowsTaskSupport::default()
        )
        .unwrap()
        .contains("gateway"));
    }
}

#[test]
fn pi_tasks_wait_for_a_verified_run() {
    let pi = catalog::builtins()
        .into_iter()
        .find(|definition| definition.id == "pi")
        .unwrap();
    for os in ["linux", "macos"] {
        assert!(catalog::task_unavailable_reason_for(
            &pi,
            os,
            &catalog::WindowsTaskSupport::default()
        )
        .unwrap()
        .starts_with("Pi tasks stay off"));
    }
}

#[test]
fn antigravity_tasks_wait_for_a_verified_run() {
    let antigravity = catalog::builtins()
        .into_iter()
        .find(|definition| definition.id == "antigravity")
        .unwrap();
    for os in ["linux", "macos"] {
        assert!(catalog::task_unavailable_reason_for(
            &antigravity,
            os,
            &catalog::WindowsTaskSupport::default()
        )
        .unwrap()
        .starts_with("Antigravity CLI tasks stay off"));
    }
}

#[test]
fn copilot_tasks_wait_for_a_verified_run() {
    let copilot = catalog::builtins()
        .into_iter()
        .find(|definition| definition.id == "copilot")
        .unwrap();
    for os in ["linux", "macos"] {
        assert_eq!(
            catalog::task_unavailable_reason_for(
                &copilot,
                os,
                &catalog::WindowsTaskSupport::default()
            )
            .as_deref(),
            Some("GitHub Copilot tasks stay off until a test run passes on this system. Use GitHub Copilot in the assistant.")
        );
    }
}

#[test]
fn codex_tasks_follow_the_verified_list() {
    let codex = catalog::builtins()
        .into_iter()
        .find(|definition| definition.id == "codex")
        .unwrap();
    assert!(catalog::task_unavailable_reason_for(
        &codex,
        "linux",
        &catalog::WindowsTaskSupport::default()
    )
    .is_none());
    assert!(catalog::task_unavailable_reason_for(
        &codex,
        "macos",
        &catalog::WindowsTaskSupport::default()
    )
    .unwrap()
    .contains("child processes"));
}

fn pending_runtime(extra: Vec<String>) -> (tempfile::TempDir, Arc<AcpRuntime>, StartSession) {
    let temp = fixture_temp();
    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    let runtime = AcpRuntime::new(temp.path().join("acp")).unwrap();
    runtime
        .register(&serde_json::to_string(&fixture_definition(extra, temp.path())).unwrap())
        .unwrap();
    let options = StartSession {
        project_id: "test-project".into(),
        project_path: project,
        agent_id: "fixture-agent".into(),
        owner: Some("fixture-window".into()),
        ..StartSession::default()
    };
    (temp, runtime, options)
}

#[tokio::test]
async fn credentials_in_protocol_metadata_never_reach_snapshots_events_or_storage() {
    let token = "bare-mcp-fixture-token-123456";
    for scenario in [
        "--leak-session-id",
        "--leak-config-id",
        "--leak-config-value",
        "--leak-model-response",
        "leak-model",
        "leak-config",
        "leak-permission-tool",
        "leak-permission-option",
        "leak-error",
    ] {
        let (temp, runtime, options) = pending_runtime(vec!["".into(), scenario.into()]);
        let result = runtime
            .start_with_mcp(
                options,
                vec![json!({
                    "type": "http", "name": "fixture-tools", "url": "http://127.0.0.1:1/mcp",
                    "headers": [{"name": "Authorization", "value": format!("Bearer {token}")}]
                })],
            )
            .await;
        if matches!(
            scenario,
            "--leak-session-id" | "--leak-config-id" | "--leak-config-value"
        ) {
            assert!(result.is_err(), "{scenario}");
        } else {
            let id = result.unwrap().session.id;
            let result = if scenario == "--leak-model-response" {
                runtime.set_model(&id, "fixture-second").await
            } else {
                tokio::time::timeout(
                    Duration::from_secs(5),
                    runtime.prompt(&id, scenario.into(), Vec::new()),
                )
                .await
                .unwrap()
            };
            assert!(result.is_err(), "{scenario}");
            let snapshot = runtime.snapshot(&id).await.unwrap();
            assert!(snapshot.permissions.is_empty(), "{scenario}");
            assert!(
                !serde_json::to_string(&snapshot).unwrap().contains(token),
                "{scenario}"
            );
            assert_ne!(
                runtime.snapshot(&id).await.unwrap().session.status,
                SessionStatus::Running,
                "{scenario}"
            );
        }
        for record in runtime.list("test-project").unwrap() {
            assert!(
                !serde_json::to_string(&record).unwrap().contains(token),
                "{scenario}"
            );
            let events = runtime.events(&record.id, 0, 500).unwrap();
            assert!(
                !serde_json::to_string(&events).unwrap().contains(token),
                "{scenario}"
            );
        }
        runtime.shutdown_all().await;
        for entry in std::fs::read_dir(temp.path().join("acp")).unwrap() {
            let path = entry.unwrap().path();
            if path.is_file() {
                let bytes = std::fs::read(path).unwrap();
                assert!(
                    !bytes
                        .windows(token.len())
                        .any(|window| window == token.as_bytes()),
                    "{scenario}"
                );
            }
        }
    }
}

struct DropCounter(Arc<AtomicUsize>);

impl Drop for DropCounter {
    fn drop(&mut self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

#[tokio::test]
async fn closing_finished_sessions_releases_capacity_and_bridge_resources() {
    let (_temp, runtime, options) = pending_runtime(Vec::new());
    let dropped = Arc::new(AtomicUsize::new(0));
    for completed in 1..=12 {
        let snapshot = runtime.start(options.clone()).await.unwrap();
        let id = snapshot.session.id;
        runtime
            .retain_resource(&id, DropCounter(dropped.clone()))
            .await
            .unwrap();
        runtime
            .prompt(&id, "Hello".into(), Vec::new())
            .await
            .unwrap();
        runtime.close(&id).await.unwrap();
        assert_eq!(dropped.load(Ordering::SeqCst), completed);
        let events = runtime.events(&id, 0, 500).unwrap().events;
        assert_eq!(
            events
                .iter()
                .filter(|event| event.kind == "turn_complete")
                .count(),
            1
        );
        assert!(!events
            .iter()
            .any(|event| event.data["status"] == "cancelled"));
    }
}

#[tokio::test]
async fn disconnected_sessions_reject_late_bridge_retention() {
    let (_temp, runtime, snapshot) = runtime(Vec::new()).await;
    let id = snapshot.session.id;
    runtime.close(&id).await.unwrap();
    let dropped = Arc::new(AtomicUsize::new(0));
    assert!(runtime
        .retain_resource(&id, DropCounter(dropped.clone()))
        .await
        .is_err());
    assert_eq!(dropped.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn window_close_invalidates_a_start_waiting_for_its_tool_bridge() {
    let (_temp, runtime, options) = pending_runtime(Vec::new());
    let generation = runtime.owner_generation("fixture-window");
    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
    let (resume_tx, resume_rx) = tokio::sync::oneshot::channel();
    let pending = runtime.clone();
    let start = tokio::spawn(async move {
        let _startup = pending.begin_startup().unwrap();
        ready_tx.send(()).unwrap();
        resume_rx.await.unwrap();
        pending
            .start_with_mcp_at_generation(options, Vec::new(), Some(generation))
            .await
    });
    ready_rx.await.unwrap();
    runtime.close_owner("fixture-window").await;
    resume_tx.send(()).unwrap();
    assert!(start.await.unwrap().is_err());
    assert!(runtime.list("test-project").unwrap().is_empty());
}

#[tokio::test]
async fn shutdown_waits_for_pending_starts_and_rejects_later_starts() {
    let (_temp, runtime, options) = pending_runtime(Vec::new());
    let generation = runtime.owner_generation("fixture-window");
    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
    let (resume_tx, resume_rx) = tokio::sync::oneshot::channel();
    let pending = runtime.clone();
    let late_options = options.clone();
    let start = tokio::spawn(async move {
        let _startup = pending.begin_startup().unwrap();
        ready_tx.send(()).unwrap();
        resume_rx.await.unwrap();
        pending
            .start_with_mcp_at_generation(late_options, Vec::new(), Some(generation))
            .await
    });
    ready_rx.await.unwrap();
    let closing = runtime.clone();
    let shutdown = tokio::spawn(async move {
        closing.shutdown_all().await;
    });
    tokio::time::timeout(Duration::from_secs(5), async {
        while runtime.begin_startup().is_ok() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert!(!shutdown.is_finished());
    resume_tx.send(()).unwrap();
    assert!(start.await.unwrap().is_err());
    tokio::time::timeout(Duration::from_secs(5), shutdown)
        .await
        .unwrap()
        .unwrap();
    assert!(runtime.start(options).await.is_err());
    assert!(runtime.list("test-project").unwrap().is_empty());
}

#[tokio::test]
async fn failed_update_reopens_agent_startup_only_after_shutdown_settles() {
    let (_temp, runtime, options) = pending_runtime(Vec::new());
    let pending = runtime.begin_startup().unwrap();
    let closing = runtime.clone();
    let shutdown = tokio::spawn(async move { closing.shutdown_all().await });
    tokio::time::timeout(Duration::from_secs(5), async {
        while runtime.begin_startup().is_ok() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert!(runtime.resume_after_failed_update().is_err());
    drop(pending);
    shutdown.await.unwrap();
    runtime.resume_after_failed_update().unwrap();
    let session = runtime.start(options).await.unwrap();
    runtime.close(&session.session.id).await.unwrap();
}

#[tokio::test]
async fn shutdown_reaps_an_agent_waiting_for_initialization() {
    let (temp, runtime, options) =
        pending_runtime(vec!["agent.pid".into(), "--initialize-barrier".into()]);
    let pid_path = temp.path().join("agent.pid");
    let pending = runtime.clone();
    let start = tokio::spawn(async move { pending.start(options).await });
    let pid = test_wait::read_until(&pid_path, CHILD_PATIENCE, test_wait::pid)
        .await
        .expect("the fixture agent never wrote its PID");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&pid_path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    tokio::time::timeout(Duration::from_secs(5), runtime.shutdown_all())
        .await
        .unwrap();
    assert!(start.await.unwrap().is_err());
    #[cfg(unix)]
    tokio::time::timeout(Duration::from_secs(5), async {
        while unsafe { libc::kill(pid, 0) } == 0 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("child outlived shutdown");
    #[cfg(not(unix))]
    let _ = pid;
    for record in runtime.list("test-project").unwrap() {
        assert!(runtime
            .assert_owner(&record.id, "fixture-window")
            .await
            .is_err());
    }
}

#[cfg(unix)]
#[tokio::test]
async fn cancellation_reaps_processes_and_releases_resources_when_persistence_fails() {
    let (temp, runtime, snapshot) = runtime(vec!["child.pid".into()]).await;
    let pid_path = temp.path().join("child.pid");
    let id = snapshot.session.id;
    let dropped = Arc::new(AtomicUsize::new(0));
    runtime
        .retain_resource(&id, DropCounter(dropped.clone()))
        .await
        .unwrap();
    let prompting = runtime.clone();
    let prompt_id = id.clone();
    let prompt = tokio::spawn(async move {
        prompting
            .prompt(&prompt_id, "hang".into(), Vec::new())
            .await
    });
    let pid = test_wait::read_until(&pid_path, CHILD_PATIENCE, test_wait::pid)
        .await
        .expect("the fixture never wrote its child's PID");
    let database = rusqlite::Connection::open(temp.path().join("acp/sessions.sqlite")).unwrap();
    database.execute_batch("CREATE TRIGGER reject_event BEFORE INSERT ON events BEGIN SELECT RAISE(FAIL, 'fixture journal unavailable'); END;").unwrap();
    let error = runtime.cancel(&id).await.unwrap_err();
    assert!(crate::app_error::english_error(&error).contains("could not be saved"));
    assert_eq!(dropped.load(Ordering::SeqCst), 1);
    tokio::time::timeout(Duration::from_secs(5), async {
        while unsafe { libc::kill(pid, 0) } == 0 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("cancelled child was not reaped");
    assert!(runtime.assert_owner(&id, "fixture-window").await.is_err());
    let _ = prompt.await.unwrap();
}

#[test]
fn permission_prefix_aliases_preserve_drive_and_share_boundaries() {
    use super::runtime::equivalent_path_prefixes;
    use std::{ffi::OsStr, path::Prefix};
    assert!(equivalent_path_prefixes(
        Prefix::Disk(b'C'),
        Prefix::VerbatimDisk(b'C')
    ));
    assert!(equivalent_path_prefixes(
        Prefix::VerbatimDisk(b'C'),
        Prefix::Disk(b'c')
    ));
    assert!(!equivalent_path_prefixes(
        Prefix::Disk(b'D'),
        Prefix::VerbatimDisk(b'C')
    ));
    let server = OsStr::new("server");
    let share = OsStr::new("project-share");
    assert!(equivalent_path_prefixes(
        Prefix::UNC(server, share),
        Prefix::VerbatimUNC(server, share)
    ));
    assert!(!equivalent_path_prefixes(
        Prefix::UNC(OsStr::new("other-server"), share),
        Prefix::VerbatimUNC(server, share)
    ));
    assert!(!equivalent_path_prefixes(
        Prefix::UNC(server, OsStr::new("other-share")),
        Prefix::VerbatimUNC(server, share)
    ));
    assert!(!equivalent_path_prefixes(
        Prefix::DeviceNS(OsStr::new("C:")),
        Prefix::VerbatimDisk(b'C')
    ));
}

#[cfg(windows)]
#[test]
fn permission_paths_accept_plain_and_verbatim_windows_paths() {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use windows_sys::Win32::Storage::FileSystem::GetShortPathNameW;

    fn short_path(path: &Path) -> std::path::PathBuf {
        let input: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut output = vec![0u16; 32_768];
        let written =
            unsafe { GetShortPathNameW(input.as_ptr(), output.as_mut_ptr(), output.len() as u32) }
                as usize;
        assert!(written > 0 && written < output.len());
        std::ffi::OsString::from_wide(&output[..written]).into()
    }

    let temp = tempfile::tempdir().unwrap();
    let project = temp.path().join("project with a long directory name");
    std::fs::create_dir(&project).unwrap();
    std::fs::write(project.join("existing.tex"), "fixture").unwrap();
    let root = project.canonicalize().unwrap();
    let short = short_path(&project);
    for path in [
        project.join("existing.tex"),
        project.join("new.tex"),
        root.join("existing.tex"),
        root.join("new.tex"),
        short.join("existing.tex"),
        short.join("new.tex"),
        short.join("new-directory/nested/new.tex"),
        short_path(&project.join("existing.tex")),
    ] {
        assert!(
            permission_paths_allowed(&root, &json!({"locations":[{"path":path}]})),
            "{}",
            path.display()
        );
    }
    let sibling = temp.path().join("project-other");
    std::fs::create_dir(&sibling).unwrap();
    for path in [
        sibling.join("new.tex"),
        short_path(&sibling).join("new.tex"),
        project.join("../outside.tex"),
        root.join("../outside.tex"),
        short.join("../outside.tex"),
    ] {
        assert!(
            !permission_paths_allowed(&root, &json!({"locations":[{"path":path}]})),
            "{}",
            path.display()
        );
    }
}

#[cfg(windows)]
#[test]
fn permission_alias_expansion_preserves_junction_boundaries() {
    fn junction(target: &Path, link: &Path) {
        let output = std::process::Command::new("cmd.exe")
            .args(["/D", "/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    let temp = tempfile::tempdir().unwrap();
    let project = temp.path().join("project");
    let outside = temp.path().join("outside");
    std::fs::create_dir(&project).unwrap();
    std::fs::create_dir(&outside).unwrap();
    let root = project.canonicalize().unwrap();
    let outward = project.join("linked-outside");
    let inward = outside.join("linked-project");
    junction(&outside, &outward);
    junction(&project, &inward);
    for path in [outward.join("new.tex"), inward.join("new.tex")] {
        assert!(
            !permission_paths_allowed(&root, &json!({"locations":[{"path":path}]})),
            "{}",
            path.display()
        );
    }
    std::fs::remove_dir(outward).unwrap();
    std::fs::remove_dir(inward).unwrap();
}

#[tokio::test]
async fn fixture_pid_paths_stay_in_the_harness_and_do_not_overwrite_files() {
    for outside in [true, false] {
        let (temp, runtime, options) = pending_runtime(Vec::new());
        let external = tempfile::tempdir().unwrap();
        let outside_pid = external.path().join("agent.pid");
        let existing_pid = temp.path().join("agent.pid");
        std::fs::write(&existing_pid, "keep fixture contents").unwrap();
        let requested = if outside {
            outside_pid.to_string_lossy().into_owned()
        } else {
            "agent.pid".into()
        };
        runtime
            .register(
                &serde_json::to_string(&fixture_definition(
                    vec![requested, "--initialize-barrier".into()],
                    temp.path(),
                ))
                .unwrap(),
            )
            .unwrap();
        let started = tokio::time::timeout(CHILD_PATIENCE, runtime.start(options)).await;
        runtime.shutdown_all().await;
        assert!(started
            .expect("The fixture did not reject the PID path")
            .is_err());
        assert!(!outside_pid.exists());
        assert_eq!(
            std::fs::read_to_string(existing_pid).unwrap(),
            "keep fixture contents"
        );
    }
}

#[cfg(unix)]
#[tokio::test]
async fn fixture_pid_paths_reject_symlink_escapes() {
    let (temp, runtime, options) =
        pending_runtime(vec!["agent.pid".into(), "--initialize-barrier".into()]);
    let external = tempfile::tempdir().unwrap();
    let outside_pid = external.path().join("agent.pid");
    std::os::unix::fs::symlink(&outside_pid, temp.path().join("agent.pid")).unwrap();
    let started = tokio::time::timeout(CHILD_PATIENCE, runtime.start(options)).await;
    runtime.shutdown_all().await;
    assert!(started
        .expect("The fixture followed the PID symlink")
        .is_err());
    assert!(!outside_pid.exists());
}

#[tokio::test]
async fn an_agent_without_http_mcp_receives_the_workspace_tools_over_stdio() {
    let token = "stdio-bridge-fixture-token-1234";
    let (temp, runtime, options) = pending_runtime(vec![
        "".into(),
        "--no-http-mcp".into(),
        "--record-mcp-servers".into(),
    ]);
    let started = runtime
        .start_with_mcp(
            options,
            vec![json!({
                "type": "http",
                "name": "oleafly-research",
                "url": "http://127.0.0.1:1/mcp",
                "headers": [{"name": "Authorization", "value": format!("Bearer {token}")}],
            })],
        )
        .await
        .expect("the session starts instead of refusing the tool server");
    assert_eq!(started.session.status, SessionStatus::Ready);
    assert!(!started.session.capabilities.mcp_http);

    let received: Value = serde_json::from_str(
        &std::fs::read_to_string(temp.path().join("mcp-servers.json")).unwrap(),
    )
    .unwrap();
    let servers = received.as_array().unwrap();
    assert_eq!(servers.len(), 1);
    let server = &servers[0];
    assert_eq!(server["name"], "oleafly-research");
    assert!(server.get("type").is_none(), "stdio entries carry no type");
    assert!(server.get("url").is_none());
    assert!(server.get("headers").is_none());
    assert_eq!(
        server["command"].as_str().unwrap(),
        std::env::current_exe().unwrap().to_string_lossy()
    );
    assert_eq!(server["args"], json!(["--oleafly-mcp-stdio"]));
    let env = server["env"].as_array().unwrap();
    let value = |name: &str| {
        env.iter()
            .find(|entry| entry["name"] == name)
            .map(|entry| entry["value"].as_str().unwrap().to_owned())
    };
    assert_eq!(
        value("OLEAFLY_MCP_URL").as_deref(),
        Some("http://127.0.0.1:1/mcp")
    );
    assert_eq!(
        value("OLEAFLY_MCP_TOKEN").as_deref(),
        Some(format!("Bearer {token}").as_str())
    );

    let snapshot = runtime.snapshot(&started.session.id).await.unwrap();
    assert!(!serde_json::to_string(&snapshot).unwrap().contains(token));
    runtime.close(&started.session.id).await.unwrap();
}

#[tokio::test]
async fn an_agent_with_http_mcp_still_receives_the_http_tool_server() {
    let token = "http-passthrough-fixture-token-12";
    let (temp, runtime, options) = pending_runtime(vec!["".into(), "--record-mcp-servers".into()]);
    let started = runtime
        .start_with_mcp(
            options,
            vec![json!({
                "type": "http",
                "name": "oleafly-research",
                "url": "http://127.0.0.1:1/mcp",
                "headers": [{"name": "Authorization", "value": format!("Bearer {token}")}],
            })],
        )
        .await
        .unwrap();
    assert!(started.session.capabilities.mcp_http);
    let received: Value = serde_json::from_str(
        &std::fs::read_to_string(temp.path().join("mcp-servers.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(received[0]["type"], "http");
    assert_eq!(received[0]["url"], "http://127.0.0.1:1/mcp");
    runtime.close(&started.session.id).await.unwrap();
}

#[tokio::test]
async fn restricted_folders_never_start_or_resume_external_agents() {
    let temp = fixture_temp();
    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    let saved = SessionRecord {
        id: new_id(),
        project_id: "acp-restricted-project".into(),
        project_path: project.to_string_lossy().into_owned(),
        agent_id: "fixture-agent".into(),
        agent_version: None,
        native_session_id: None,
        parent_session_id: None,
        task_id: None,
        title: "Saved".into(),
        status: SessionStatus::Disconnected,
        created_at: 1,
        updated_at: 1,
        turn_id: None,
        capabilities: Capabilities::default(),
        controls: SessionControls::default(),
        auth_methods: Vec::new(),
        error: None,
        last_sequence: 0,
        start_revision: None,
        start_dirty: None,
        ..SessionRecord::default()
    };
    Store::open(&temp.path().join("acp"))
        .unwrap()
        .save(&saved)
        .unwrap();
    let runtime = AcpRuntime::new(temp.path().join("acp")).unwrap();
    let _restricted = crate::trust::testing::restrict("acp-restricted-project");
    let error = runtime
        .start(StartSession {
            project_id: "acp-restricted-project".into(),
            project_path: project,
            agent_id: "fixture-agent".into(),
            owner: Some("fixture-window".into()),
            ..StartSession::default()
        })
        .await
        .unwrap_err();
    assert!(error.contains("\"code\":\"trust.agents\""), "{error}");
    let resumed = runtime
        .reconnect(&saved.id, Some("fixture-window".into()))
        .await
        .unwrap_err();
    assert!(resumed.contains("\"code\":\"trust.agents\""), "{resumed}");
    assert_eq!(runtime.list("acp-restricted-project").unwrap().len(), 1);
}

#[tokio::test]
async fn a_folder_restricted_after_the_agent_started_gets_no_more_prompts() {
    let (_temp, runtime, mut options) = pending_runtime(vec!["".into()]);
    options.project_id = "acp-prompt-restricted-project".into();
    let started = runtime.start(options).await.unwrap();
    let restricted = crate::trust::testing::restrict("acp-prompt-restricted-project");
    let refused = runtime
        .prompt(&started.session.id, "Hello".into(), Vec::new())
        .await
        .unwrap_err();
    drop(restricted);
    runtime.close(&started.session.id).await.unwrap();
    assert!(refused.contains("\"code\":\"trust.agents\""), "{refused}");
}

#[tokio::test]
async fn an_agent_bridge_is_never_started_for_a_restricted_folder() {
    let _restricted = crate::trust::testing::restrict("acp-bridge-restricted-project");
    let started = std::sync::atomic::AtomicBool::new(false);
    let refused = super::admit_agent_bridge("acp-bridge-restricted-project", async {
        started.store(true, Ordering::SeqCst);
        Ok(())
    })
    .await
    .unwrap_err();
    assert!(refused.contains("\"code\":\"trust.agents\""), "{refused}");
    assert!(!started.load(Ordering::SeqCst));
    assert_eq!(
        super::admit_agent_bridge("acp-bridge-trusted-project", async { Ok(7) })
            .await
            .unwrap(),
        7
    );
}

#[test]
fn an_agent_in_a_trusted_folder_of_an_untrusted_repository_runs_git_restricted() {
    let fixture = crate::trust::testing::LinkedFixture::new();
    let temp = fixture_temp();
    std::fs::create_dir_all(temp.path().join(".git")).unwrap();
    std::fs::write(temp.path().join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    let id = crate::linked_registry::register_folder_for_test(&project).id;
    fixture.trust(&id, crate::trust::TrustScope::Folder);
    let runtime = AcpRuntime::new(temp.path().join("acp")).unwrap();
    runtime
        .register(
            &serde_json::to_string(&fixture_definition(
                vec!["".into(), "--record-git-env".into()],
                temp.path(),
            ))
            .unwrap(),
        )
        .unwrap();
    let recorded = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(async {
            let started = runtime
                .start(StartSession {
                    project_id: id.clone(),
                    project_path: project.clone(),
                    agent_id: "fixture-agent".into(),
                    owner: Some("fixture-window".into()),
                    ..StartSession::default()
                })
                .await
                .unwrap();
            let recorded: Value = serde_json::from_str(
                &std::fs::read_to_string(temp.path().join("git-env.json")).unwrap(),
            )
            .unwrap();
            runtime.close(&started.session.id).await.unwrap();
            recorded
        });
    let start = std::env::var("GIT_CONFIG_COUNT")
        .ok()
        .and_then(|count| count.parse::<usize>().ok())
        .unwrap_or(0);
    assert_eq!(
        recorded[format!("GIT_CONFIG_KEY_{start}")],
        json!("core.fsmonitor")
    );
    assert_eq!(
        recorded[format!("GIT_CONFIG_VALUE_{start}")],
        json!("false")
    );
}

fn check_definition(root: &Path, extra: &[&str]) -> AgentDefinition {
    let mut arguments = vec![String::new(), "--fixture-any-cwd".to_string()];
    arguments.extend(extra.iter().map(ToString::to_string));
    fixture_definition(arguments, root)
}

pub(crate) fn check_runtime(extra: &[&str]) -> (tempfile::TempDir, Arc<AcpRuntime>) {
    let temp = fixture_temp();
    let runtime = AcpRuntime::new(temp.path().join("acp")).unwrap();
    runtime
        .register(&serde_json::to_string(&check_definition(temp.path(), extra)).unwrap())
        .unwrap();
    (temp, runtime)
}

#[tokio::test]
async fn the_agent_check_starts_the_agent_in_an_empty_folder_and_reads_its_answer() {
    let (temp, runtime) = check_runtime(&[]);
    let check = runtime.check_agent("fixture-agent", None).await.unwrap();
    assert!(check.ok, "{check:?}");
    assert_eq!(check.code, "ready");
    assert_eq!(check.agent_name.as_deref(), Some("fixture"));
    assert_eq!(check.version.as_deref(), Some("1.2.3"));
    assert!(!check
        .program
        .as_deref()
        .unwrap_or_default()
        .starts_with(r"\\?\"));
    let probes = temp.path().join("acp/probe");
    assert_eq!(
        std::fs::read_dir(&probes).map_or(0, |entries| entries.count()),
        0,
        "the check folder is removed"
    );
    assert!(runtime.list("fixture-project").unwrap().is_empty());
}

#[tokio::test]
async fn an_agent_that_opens_a_session_signed_out_is_reported_as_signed_out() {
    let (_temp, runtime) = check_runtime(&["--auth-status", "none"]);
    let check = runtime.check_agent("fixture-agent", None).await.unwrap();
    assert!(!check.ok, "{check:?}");
    assert_eq!(check.code, "needs_sign_in");
    assert_eq!(check.auth_methods[0].id, "fixture-login");
}

#[tokio::test]
async fn a_reported_login_or_no_report_stays_ready() {
    let (_temp, runtime) = check_runtime(&["--auth-status", "account"]);
    let check = runtime.check_agent("fixture-agent", None).await.unwrap();
    assert!(check.ok && check.signed_in, "{check:?}");

    let (_temp, runtime) = check_runtime(&[]);
    let check = runtime.check_agent("fixture-agent", None).await.unwrap();
    assert!(check.ok && !check.signed_in, "{check:?}");

    let temp = fixture_temp();
    let definition = check_definition(temp.path(), &["--auth-status-silent"]);
    let started = std::time::Instant::now();
    let check = super::setup::check_agent_within(
        &temp.path().join("acp"),
        &definition,
        None,
        None,
        super::setup::CheckLimits {
            version: Duration::from_secs(5),
            initialize: Duration::from_secs(5),
            auth_status: Duration::from_millis(300),
        },
    )
    .await;
    assert!(check.ok && !check.signed_in, "{check:?}");
    assert!(started.elapsed() >= Duration::from_millis(300));
}

#[tokio::test]
async fn a_check_saves_what_the_agent_reads_and_a_session_keeps_its_models() {
    let (temp, runtime) = check_runtime(&["--claude-options"]);
    assert!(runtime.check_agent("fixture-agent", None).await.unwrap().ok);
    let saved = runtime.agent_status("fixture-agent", false).await.unwrap();
    let saved = saved.runtime.unwrap();
    assert_eq!(saved.image, Some(true));
    assert_eq!(saved.read_only, Some(true));
    let models: Vec<_> = saved
        .models
        .unwrap()
        .into_iter()
        .map(|model| model.model_id)
        .collect();
    assert_eq!(models, ["opus", "sonnet"]);

    let (_refused, runtime_without) = check_runtime(&["--no-images"]);
    runtime_without
        .check_agent("fixture-agent", None)
        .await
        .unwrap();
    let saved = runtime_without
        .agent_status("fixture-agent", false)
        .await
        .unwrap();
    assert_eq!(saved.runtime.unwrap().image, Some(false));

    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    runtime
        .start(StartSession {
            project_id: "test-project".into(),
            project_path: project,
            agent_id: "fixture-agent".into(),
            owner: Some("fixture-window".into()),
            ..StartSession::default()
        })
        .await
        .unwrap();
    let saved = runtime.agent_status("fixture-agent", false).await.unwrap();
    assert_eq!(saved.runtime.unwrap().models.unwrap().len(), 2);
}

#[tokio::test]
async fn a_check_records_an_agent_with_no_read_only_mode() {
    let (_temp, runtime) = check_runtime(&[]);
    assert!(runtime.check_agent("fixture-agent", None).await.unwrap().ok);
    let saved = runtime.agent_status("fixture-agent", false).await.unwrap();
    assert_eq!(saved.runtime.unwrap().read_only, Some(false));
}

#[tokio::test]
async fn a_check_that_cannot_open_a_session_keeps_the_saved_models() {
    let (_temp, runtime) = check_runtime(&["--require-login"]);
    let mut saved = AgentRuntimeInfo {
        read_only: Some(true),
        models: Some(vec![oleafly_acp::controls::ModelOption {
            model_id: "opus".into(),
            name: "Opus".into(),
        }]),
        ..AgentRuntimeInfo::default()
    };
    saved.checked_at = 1;
    runtime
        .store
        .set_agent_runtime("fixture-agent", &saved)
        .unwrap();

    let check = runtime.check_agent("fixture-agent", None).await.unwrap();
    assert_eq!(check.code, "needs_sign_in");
    let kept = runtime.agent_status("fixture-agent", false).await.unwrap();
    let kept = kept.runtime.unwrap();
    assert_eq!(kept.models.unwrap().len(), 1);
    assert_eq!(kept.read_only, Some(true));
    assert!(kept.checked_at > 1);
}

#[tokio::test]
async fn the_agent_check_reports_why_a_program_cannot_be_used() {
    let (temp, runtime) = check_runtime(&[]);
    let missing = temp.path().join("missing-agent");
    let check = runtime
        .check_agent("fixture-agent", Some(missing.clone()))
        .await
        .unwrap();
    assert!(!check.ok);
    assert_eq!(check.code, "not_found");
    assert_eq!(
        check.program.as_deref(),
        Some(missing.to_string_lossy().as_ref())
    );
    let folder = runtime
        .check_agent("fixture-agent", Some(temp.path().to_path_buf()))
        .await
        .unwrap();
    assert_eq!(folder.code, "is_directory");
    let python = runtime
        .check_agent("fixture-agent", Some(fixture_python()))
        .await
        .unwrap();
    assert_eq!(python.code, "interpreter");
    assert!(runtime.check_agent("no-such-agent", None).await.is_err());
}

#[tokio::test]
async fn the_agent_check_tells_a_crash_from_a_hang() {
    let (_temp, runtime) = check_runtime(&["--stderr-crash"]);
    let check = runtime.check_agent("fixture-agent", None).await.unwrap();
    assert_eq!(check.code, "exited", "{check:?}");
    assert!(check.detail.unwrap_or_default().contains("missing runtime"));

    let temp = fixture_temp();
    let mut definition = check_definition(temp.path(), &["--initialize-barrier"]);
    definition.distribution.command.as_mut().unwrap().args[2] = "agent.pid".into();
    let started = std::time::Instant::now();
    let check = super::setup::check_agent_within(
        &temp.path().join("acp"),
        &definition,
        None,
        None,
        super::setup::CheckLimits {
            version: Duration::from_secs(5),
            initialize: Duration::from_secs(2),
            auth_status: Duration::from_secs(2),
        },
    )
    .await;
    assert_eq!(check.code, "timeout", "{check:?}");
    assert!(started.elapsed() < Duration::from_secs(15));
    #[cfg(unix)]
    {
        let pid: i32 = std::fs::read_to_string(temp.path().join("agent.pid"))
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while unsafe { libc::kill(pid, 0) } == 0 {
            assert!(
                std::time::Instant::now() < deadline,
                "the checked agent outlived its check"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}

#[test]
fn only_one_check_runs_per_agent() {
    let first = super::setup::CheckFlight::enter("flight-fixture").unwrap();
    let error = super::setup::CheckFlight::enter("flight-fixture")
        .err()
        .unwrap();
    assert!(error.contains("acp.program.check_running"), "{error}");
    assert!(super::setup::CheckFlight::enter("other-flight-fixture").is_ok());
    drop(first);
    assert!(super::setup::CheckFlight::enter("flight-fixture").is_ok());
}

#[test]
fn setup_commands_belong_to_a_project_window() {
    for label in ["main", "project-2", "project-14"] {
        assert!(
            super::setup::require_project_window(label).is_ok(),
            "{label}"
        );
    }
    for label in [
        "preview",
        "update",
        "settings-popout",
        "project-",
        "project-x",
    ] {
        assert!(super::setup::require_project_window(label)
            .unwrap_err()
            .contains("acp.program.main_window"));
    }
}

#[test]
fn chosen_programs_are_stored_per_agent_and_removed_with_the_agent() {
    let temp = tempfile::tempdir().unwrap();
    let store = Store::open(temp.path()).unwrap();
    assert_eq!(store.agent_program("pi").unwrap(), None);
    store.set_agent_program("pi", Some("/tools/pi")).unwrap();
    store.set_agent_program("pi", Some("/tools/pi-2")).unwrap();
    store
        .set_agent_program("custom", Some("/tools/custom"))
        .unwrap();
    assert_eq!(
        store.agent_program("pi").unwrap().as_deref(),
        Some("/tools/pi-2")
    );
    assert_eq!(store.agent_programs().unwrap().len(), 2);
    store.remove_agent("custom").unwrap();
    assert_eq!(store.agent_program("custom").unwrap(), None);
    store.set_agent_program("pi", None).unwrap();
    assert!(store.agent_programs().unwrap().is_empty());
}

#[test]
fn only_registered_agents_can_get_a_chosen_program() {
    let temp = tempfile::tempdir().unwrap();
    let runtime = AcpRuntime::new(temp.path().join("acp")).unwrap();
    assert!(runtime
        .save_agent_program("no-such-agent", Some(Path::new("/x")))
        .is_err());
    runtime
        .save_agent_program("pi", Some(Path::new("/tools/pi")))
        .unwrap();
    assert!(runtime.agent_definition("pi").is_ok());
}

#[tokio::test]
async fn a_chosen_program_replaces_the_command_an_agent_starts_with() {
    let (temp, runtime) = check_runtime(&[]);
    let missing = temp.path().join("gone-agent");
    runtime
        .save_agent_program("fixture-agent", Some(&missing))
        .unwrap();
    let status = runtime.agent_status("fixture-agent", false).await.unwrap();
    assert_eq!(
        status.program_override.as_deref(),
        Some(missing.to_string_lossy().as_ref())
    );
    assert!(!status.installed);
    assert!(crate::app_error::english_error(&status.reason.unwrap()).contains("Choose it again"));
    let check = runtime.check_agent("fixture-agent", None).await.unwrap();
    assert_eq!(check.code, "not_found", "{check:?}");
    runtime.save_agent_program("fixture-agent", None).unwrap();
    assert!(
        runtime
            .agent_status("fixture-agent", false)
            .await
            .unwrap()
            .installed
    );
}

#[tokio::test]
async fn sessions_start_in_the_plain_launch_root_with_the_agent_search_path() {
    let (temp, runtime, snapshot) = runtime(vec![String::new(), "--record-launch".into()]).await;
    let launch: Value =
        serde_json::from_slice(&std::fs::read(temp.path().join("launch.json")).unwrap()).unwrap();
    let cwd = launch["cwd"].as_str().unwrap();
    assert!(!cwd.starts_with(r"\\?\"), "{cwd}");
    assert!(Path::new(cwd).is_absolute());
    assert_eq!(
        Path::new(cwd).canonicalize().unwrap(),
        Path::new(&snapshot.session.project_path)
    );
    assert!(!launch["processCwd"].as_str().unwrap().starts_with(r"\\?\"));
    assert!(!launch["path"].as_str().unwrap().is_empty());
    #[cfg(windows)]
    assert_eq!(launch["noCwdSearch"], "1");
    runtime.close(&snapshot.session.id).await.unwrap();
}

#[test]
fn the_launch_root_is_the_users_own_path_when_it_leads_to_the_project() {
    use super::runtime::launch_root_from;
    let temp = tempfile::tempdir().unwrap();
    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    let canonical = project.canonicalize().unwrap();
    let other = temp.path().join("other");
    std::fs::create_dir(&other).unwrap();
    assert_eq!(
        launch_root_from(Some(&project), &canonical),
        crate::program_locator::child_path(&project)
    );
    assert_eq!(
        launch_root_from(Some(&other), &canonical),
        crate::program_locator::child_path(&canonical)
    );
    assert_eq!(
        launch_root_from(None, &canonical),
        crate::program_locator::child_path(&canonical)
    );
    assert_eq!(
        launch_root_from(Some(Path::new("relative")), &canonical),
        crate::program_locator::child_path(&canonical)
    );
    assert!(!launch_root_from(None, &canonical)
        .to_string_lossy()
        .starts_with(r"\\?\"));
}

#[cfg(unix)]
#[test]
fn agent_paths_may_use_the_launch_root_spelling_but_no_other_alias() {
    use super::runtime::register_launch_root;
    let temp = tempfile::tempdir().unwrap();
    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    let root = project.canonicalize().unwrap();
    let drive = temp.path().join("mapped-drive");
    let other = temp.path().join("other-alias");
    std::os::unix::fs::symlink(&project, &drive).unwrap();
    std::os::unix::fs::symlink(&project, &other).unwrap();
    let request = |path: &Path| json!({"locations":[{"path":path}]});
    assert!(!permission_paths_allowed(
        &root,
        &request(&drive.join("new.tex"))
    ));
    assert_eq!(super::runtime::launch_root_for(&root), root);
    super::runtime::note_launch_root(&drive);
    assert_eq!(super::runtime::launch_root_for(&root), drive);
    register_launch_root(&root, &drive);
    assert!(permission_paths_allowed(
        &root,
        &request(&drive.join("new.tex"))
    ));
    assert!(permission_paths_allowed(
        &root,
        &request(&drive.join("chapters/new.tex"))
    ));
    assert!(!permission_paths_allowed(
        &root,
        &request(&other.join("new.tex"))
    ));
    assert!(!permission_paths_allowed(
        &root,
        &request(&drive.join("../outside.tex"))
    ));
}

#[cfg(unix)]
#[test]
fn sandboxed_task_launches_keep_the_sandbox_environment() {
    let temp = fixture_temp();
    let project = temp.path().join("project");
    let scratch = temp.path().join("scratch");
    std::fs::create_dir_all(&project).unwrap();
    std::fs::create_dir_all(&scratch).unwrap();
    let definition = fixture_definition(Vec::new(), temp.path());
    let launch = catalog::Launch {
        executable: fixture_python(),
        args: vec!["-c".into(), "pass".into()],
        env: vec![
            ("PATH".into(), "/should/not/reach/the/sandbox".into()),
            ("PI_ACP_PI_COMMAND".into(), "/outside/pi".into()),
        ],
        ..catalog::Launch::default()
    };
    let record = SessionRecord {
        id: new_id(),
        project_id: "sandbox-fixture".into(),
        project_path: project
            .canonicalize()
            .unwrap()
            .to_string_lossy()
            .into_owned(),
        agent_id: definition.id.clone(),
        agent_version: None,
        native_session_id: None,
        parent_session_id: None,
        task_id: Some("task".into()),
        title: String::new(),
        status: SessionStatus::Connecting,
        created_at: 0,
        updated_at: 0,
        turn_id: None,
        capabilities: Capabilities::default(),
        controls: SessionControls::default(),
        auth_methods: Vec::new(),
        error: None,
        last_sequence: 0,
        start_revision: None,
        start_dirty: None,
        ..SessionRecord::default()
    };
    let command = super::runtime::build_agent_command(
        &temp.path().join("acp"),
        &record,
        &definition,
        &launch,
        &project,
        Some(&["paper.tex".to_string()]),
        Some(&scratch),
    );
    let command = match command {
        Ok(command) => command,
        // Linux runners without bubblewrap cannot build the sandbox at all.
        Err(error) if error.contains("bubblewrap") => return,
        Err(error) => panic!("{error}"),
    };
    let envs: Vec<(String, Option<String>)> = command
        .as_std()
        .get_envs()
        .map(|(name, value)| {
            (
                name.to_string_lossy().into_owned(),
                value.map(|value| value.to_string_lossy().into_owned()),
            )
        })
        .collect();
    assert!(envs.iter().any(
        |(name, value)| name == "PI_ACP_PI_COMMAND" && value.as_deref() == Some("/outside/pi")
    ));
    assert!(envs
        .iter()
        .all(|(_, value)| value.as_deref() != Some("/should/not/reach/the/sandbox")));
}

mod controls;
mod lifecycle;
mod live_turns;
mod one_shot;
mod review;
mod sessions048;
mod store;
mod turns048;
