use super::*;
use crate::acp::types::{Capabilities, SessionUsage};

fn launched(kind: Option<LaunchKind>, tokens: Option<u64>) -> Launched {
    Launched {
        kind,
        options: LaunchOptions {
            auto_compact_tokens: tokens,
        },
    }
}

fn resumable() -> SessionRecord {
    SessionRecord {
        capabilities: Capabilities {
            resume: true,
            ..Capabilities::default()
        },
        ..SessionRecord::default()
    }
}

#[test]
fn claude_gets_the_window_and_strict_tools_only_when_they_are_asked_for() {
    let keep = AgentPreferences::default();
    let own_tools_only = AgentPreferences {
        load_user_mcp_servers: false,
        ..AgentPreferences::default()
    };
    assert_eq!(
        launched(Some(LaunchKind::Claude), Some(150_000)).claude_meta(&own_tools_only),
        Some(json!({"claudeCode": {"options": {
            "settings": {"autoCompactWindow": 150_000},
            "strictMcpConfig": true,
        }}}))
    );
    assert_eq!(
        launched(Some(LaunchKind::Claude), None).claude_meta(&own_tools_only),
        Some(json!({"claudeCode": {"options": {"strictMcpConfig": true}}}))
    );
    assert_eq!(
        launched(Some(LaunchKind::Claude), None).claude_meta(&keep),
        None
    );
    assert_eq!(
        launched(Some(LaunchKind::Codex), Some(150_000)).claude_meta(&own_tools_only),
        None
    );
}

#[test]
fn codex_config_keeps_what_the_user_set_and_adds_the_limit() {
    let merged = codex_config(90_000, Some(OsStr::new(r#"{"model":"gpt-x"}"#))).unwrap();
    let merged: Value = serde_json::from_str(merged.to_str().unwrap()).unwrap();
    assert_eq!(
        merged,
        json!({"model": "gpt-x", "model_auto_compact_token_limit": 90_000})
    );
    let fresh = codex_config(90_000, Some(OsStr::new(""))).unwrap();
    assert_eq!(
        fresh,
        OsString::from(r#"{"model_auto_compact_token_limit":90000}"#)
    );
    assert_eq!(codex_config(90_000, Some(OsStr::new("not json"))), None);
    assert_eq!(codex_config(90_000, Some(OsStr::new("[1]"))), None);
}

#[test]
fn the_codex_variable_is_set_only_for_codex_with_a_limit() {
    let env = vec![(CODEX_CONFIG.to_owned(), OsString::from(r#"{"a":1}"#))];
    let (name, value) = launched(Some(LaunchKind::Codex), Some(5_000))
        .codex_env(&env)
        .unwrap();
    assert_eq!(name, CODEX_CONFIG);
    let value: Value = serde_json::from_str(value.to_str().unwrap()).unwrap();
    assert_eq!(
        value,
        json!({"a": 1, "model_auto_compact_token_limit": 5_000})
    );
    assert!(launched(Some(LaunchKind::Codex), None)
        .codex_env(&env)
        .is_none());
    assert!(launched(Some(LaunchKind::Claude), Some(5_000))
        .codex_env(&env)
        .is_none());
}

#[test]
fn the_state_reports_support_and_a_change_waiting_for_a_restart() {
    let mut record = resumable();
    record.launch_options = Some(LaunchOptions {
        auto_compact_tokens: Some(64_000),
    });
    let running = LaunchOptions::default();
    assert_eq!(
        launch_state(&record, Some(LaunchKind::Codex), Some(&running)),
        LaunchState {
            auto_compact_tokens: Some(64_000),
            auto_compact_supported: true,
            pending: true,
        }
    );
    let applied = record.launch_options.clone().unwrap();
    assert!(!launch_state(&record, Some(LaunchKind::Codex), Some(&applied)).pending);
    assert!(!launch_state(&record, Some(LaunchKind::Codex), None).pending);
    assert!(!launch_state(&record, None, None).auto_compact_supported);
    let task = SessionRecord {
        task_id: Some("task".into()),
        ..resumable()
    };
    assert!(!launch_state(&task, Some(LaunchKind::Claude), None).auto_compact_supported);
    let fresh = SessionRecord::default();
    assert!(!launch_state(&fresh, Some(LaunchKind::Claude), None).auto_compact_supported);
}

#[test]
fn a_limit_must_be_above_zero_and_within_the_reported_window() {
    let mut record = resumable();
    let tokens = |value| LaunchOptions {
        auto_compact_tokens: Some(value),
    };
    assert!(crate::acp::failures::is_code(
        &checked(&record, tokens(0)).unwrap_err(),
        TOKENS_INVALID
    ));
    assert_eq!(
        checked(&record, tokens(5_000_000)).unwrap(),
        Some(tokens(5_000_000))
    );
    record.usage = Some(SessionUsage {
        context_size: Some(200_000),
        ..SessionUsage::default()
    });
    let refused = checked(&record, tokens(200_001)).unwrap_err();
    assert!(crate::acp::failures::is_code(&refused, TOKENS_ABOVE_WINDOW));
    assert!(crate::app_error::english_error(&refused).contains("200000"));
    assert_eq!(
        checked(&record, tokens(200_000)).unwrap(),
        Some(tokens(200_000))
    );
    assert_eq!(checked(&record, LaunchOptions::default()).unwrap(), None);
}

#[cfg(unix)]
mod live {
    use crate::acp::tests::{codex_bridge, fixture_temp, runtime as plain_runtime};
    use crate::acp::types::*;
    use crate::acp::AcpRuntime;
    use std::path::Path;
    use std::sync::Arc;
    use std::time::Duration;

    const OWNER: &str = "fixture-window";

    async fn codex_session(
        extra: &[&str],
    ) -> (tempfile::TempDir, Arc<AcpRuntime>, SessionSnapshot) {
        let temp = fixture_temp();
        let project = temp.path().join("project");
        std::fs::create_dir(&project).unwrap();
        let runtime = AcpRuntime::new(temp.path().join("acp")).unwrap();
        let mut args = vec!["", "--codex-options", "--record-codex-config"];
        args.extend_from_slice(extra);
        runtime
            .register(&serde_json::to_string(&codex_bridge(temp.path(), &args)).unwrap())
            .unwrap();
        let snapshot = runtime
            .start(StartSession {
                project_id: "test-project".into(),
                project_path: project,
                agent_id: "fixture-codex".into(),
                owner: Some(OWNER.into()),
                ..StartSession::default()
            })
            .await
            .unwrap();
        (temp, runtime, snapshot)
    }

    fn launches(root: &Path) -> Vec<Option<serde_json::Value>> {
        std::fs::read_to_string(root.join("codex-config.log"))
            .unwrap()
            .lines()
            .map(|line| {
                serde_json::from_str::<Option<String>>(line)
                    .unwrap()
                    .map(|config| serde_json::from_str(&config).unwrap())
            })
            .collect()
    }

    fn limit(tokens: u64) -> LaunchOptions {
        LaunchOptions {
            auto_compact_tokens: Some(tokens),
        }
    }

    #[tokio::test]
    async fn an_idle_session_restarts_on_the_new_limit_and_keeps_its_conversation() {
        let (temp, runtime, snapshot) = codex_session(&[]).await;
        let id = snapshot.session.id.clone();
        let launch = snapshot.session.launch.clone().unwrap();
        assert!(launch.auto_compact_supported);
        assert_eq!(launch.auto_compact_tokens, None);
        runtime
            .prompt(&id, "First message".into(), Vec::new())
            .await
            .unwrap();
        let before = runtime.events_all(&id).unwrap();
        let title = runtime.snapshot(&id).await.unwrap().session.title;
        let refused = runtime
            .set_launch_options(&id, Some(OWNER), limit(32_001))
            .await
            .unwrap_err();
        assert!(crate::acp::failures::is_code(
            &refused,
            super::TOKENS_ABOVE_WINDOW
        ));
        let restarted = runtime
            .set_launch_options(&id, Some(OWNER), limit(24_000))
            .await
            .unwrap();
        assert_eq!(restarted.session.id, id);
        assert_eq!(restarted.session.status, SessionStatus::Ready);
        assert_eq!(restarted.session.title, title);
        let state = restarted.session.launch.unwrap();
        assert_eq!(state.auto_compact_tokens, Some(24_000));
        assert!(!state.pending);
        assert_eq!(
            launches(temp.path()),
            [
                None,
                Some(serde_json::json!({"model_auto_compact_token_limit": 24_000}))
            ]
        );
        let after = runtime.events_all(&id).unwrap();
        assert!(after.len() > before.len());
        assert!(before
            .iter()
            .zip(&after)
            .all(|(old, new)| old.sequence == new.sequence && old.kind == new.kind));
        assert!(!after
            .iter()
            .any(|event| event.kind == "status" && event.data["status"] == "disconnected"));
        runtime
            .prompt(&id, "Second message".into(), Vec::new())
            .await
            .unwrap();
        assert_eq!(launches(temp.path()).len(), 2);
        assert_eq!(
            runtime.record(&id).unwrap().launch_options,
            Some(limit(24_000))
        );
        runtime.close(&id).await.unwrap();
    }

    #[tokio::test]
    async fn a_limit_set_during_a_turn_waits_for_the_next_message() {
        let (temp, runtime, snapshot) = codex_session(&[]).await;
        let id = snapshot.session.id.clone();
        let turn = {
            let runtime = runtime.clone();
            let id = id.clone();
            tokio::spawn(async move { runtime.prompt(&id, "slow-silent".into(), Vec::new()).await })
        };
        for _ in 0..200 {
            if runtime.snapshot(&id).await.unwrap().session.status == SessionStatus::Running {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let waiting = runtime
            .set_launch_options(&id, Some(OWNER), limit(10_000))
            .await
            .unwrap();
        assert!(waiting.session.launch.unwrap().pending);
        assert_eq!(launches(temp.path()).len(), 1);
        runtime.cancel(&id).await.unwrap();
        let _ = turn.await;
        assert!(
            runtime
                .snapshot(&id)
                .await
                .unwrap()
                .session
                .launch
                .unwrap()
                .pending
        );
        runtime
            .prompt(&id, "Next message".into(), Vec::new())
            .await
            .unwrap();
        assert_eq!(
            launches(temp.path())[1],
            Some(serde_json::json!({"model_auto_compact_token_limit": 10_000}))
        );
        let after = runtime.snapshot(&id).await.unwrap().session;
        assert!(!after.launch.unwrap().pending);
        let events = runtime.events_all(&id).unwrap();
        assert!(events
            .iter()
            .any(|event| event.kind == "user_message" && event.data["text"] == "Next message"));
        runtime.close(&id).await.unwrap();
    }

    #[tokio::test]
    async fn a_restart_that_fails_leaves_the_session_disconnected() {
        let (temp, runtime, snapshot) = codex_session(&[]).await;
        let id = snapshot.session.id.clone();
        std::fs::remove_file(temp.path().join("codex-acp")).unwrap();
        let error = runtime
            .set_launch_options(&id, Some(OWNER), limit(24_000))
            .await
            .unwrap_err();
        let record = runtime.record(&id).unwrap();
        assert_eq!(record.status, SessionStatus::Disconnected, "{error}");
        assert_eq!(record.error.as_deref(), Some(error.as_str()));
        let last = runtime.events_all(&id).unwrap().pop().unwrap();
        assert_eq!(last.kind, "status");
        assert_eq!(last.data["status"], "disconnected");
        assert_eq!(last.sequence, record.last_sequence);
    }

    #[tokio::test]
    async fn another_window_and_other_agents_cannot_change_the_limit() {
        let (_temp, runtime, snapshot) = codex_session(&[]).await;
        let id = snapshot.session.id.clone();
        assert!(runtime
            .set_launch_options(&id, Some("other-window"), limit(1_000))
            .await
            .is_err());
        runtime.close(&id).await.unwrap();
        let saved = runtime
            .set_launch_options(&id, None, limit(1_000))
            .await
            .unwrap();
        assert_eq!(
            saved.session.launch.unwrap().auto_compact_tokens,
            Some(1_000)
        );
        assert_eq!(
            runtime.record(&id).unwrap().launch_options,
            Some(limit(1_000))
        );
        let (_plain_temp, plain, session) = plain_runtime(Vec::new()).await;
        let refused = plain
            .set_launch_options(&session.session.id, Some(OWNER), limit(1_000))
            .await
            .unwrap_err();
        assert!(crate::acp::failures::is_code(&refused, super::UNSUPPORTED));
        assert!(!session.session.launch.unwrap().auto_compact_supported);
        plain.close(&session.session.id).await.unwrap();
    }
}
