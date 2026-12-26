use super::{
    acquire_request_slot, agent_tool_result, agent_tool_started, agent_tool_waiting,
    allowlisted_tool_runner, approval_classifier, assistant_network_message, await_tool_result,
    begin_request, cancel_request, cancel_run, drop_pending_tools, endpoint_override_allowed,
    fetch_approval_runner, fetch_needs_approval, fetch_requested, finish_request, hosted_web_for,
    lock_or_recover, native_agent_tool, native_dispatch_allowed, pause_for_update, pending_command,
    pending_mcp_arguments, project_is_note, provider_config, renew_window_session,
    require_pending_command, require_pending_tool_call, restricted_tool_runner,
    resume_after_failed_update, run_registered, sanitized_run_config, stop_all_agent_work,
    tool_error, tool_key, tool_pipeline, tool_reply_id, tool_risk, unwrap_mcp_text,
    webview_tool_runner, Abortable, AgentState, AppConfig, CompletionRequest, Duration,
    PendingCommand, PendingTool, ProviderConfig, RestrictedConfirm, RunConfig, ToolOutput,
    MAX_CONCURRENT_AGENT_REQUESTS, MAX_EARLY_CANCELLATIONS, MAX_RETRY_BASE_MS, MAX_RUN_RETRIES,
    MAX_RUN_STEPS, MIN_RETRY_BASE_MS,
};

fn config_with(provider: &str, keys: &[(&str, &str)]) -> AppConfig {
    AppConfig {
        ai_provider: provider.into(),
        ai_keys: keys
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
        ..AppConfig::default()
    }
}

fn with_custom(provider: &str, key: &str, base_url: &str) -> ProviderConfig {
    let mut cfg = provider_config(&config_with(provider, &[(provider, key)]));
    cfg.custom.push(oleafly_agent::CustomProvider {
        id: provider.into(),
        base_url: base_url.into(),
        key_optional: false,
        reasoning_effort: false,
    });
    cfg
}

#[test]
fn a_stored_key_never_travels_to_a_caller_chosen_endpoint() {
    let cfg = with_custom("gateway", "sk-stored", "https://gateway.example.com/v1");
    assert!(!endpoint_override_allowed(
        &cfg,
        "gateway",
        false,
        &Some("https://attacker.example.com/v1".into())
    ));
}

#[test]
fn supplying_the_key_with_the_endpoint_is_allowed() {
    let cfg = with_custom("gateway", "sk-stored", "https://gateway.example.com/v1");
    assert!(endpoint_override_allowed(
        &cfg,
        "gateway",
        true,
        &Some("https://new.example.com/v1".into())
    ));
}

#[test]
fn a_provider_with_no_stored_key_may_name_its_endpoint() {
    let cfg = provider_config(&AppConfig::default());
    assert!(endpoint_override_allowed(
        &cfg,
        "brand-new",
        false,
        &Some("http://127.0.0.1:8000/v1".into())
    ));
}

#[test]
fn listing_without_an_endpoint_override_is_always_allowed() {
    let cfg = with_custom("gateway", "sk-stored", "https://gateway.example.com/v1");
    assert!(endpoint_override_allowed(&cfg, "gateway", false, &None));
}

#[test]
fn provider_config_carries_every_field_resolution_depends_on() {
    let cfg = AppConfig {
        ai_model: "claude-3-5-haiku-20241022".into(),
        ai_api_key: "legacy".into(),
        ai_provider_models: std::collections::HashMap::from([
            (
                "anthropic".into(),
                vec![
                    crate::config::StoredModel {
                        id: "claude-enabled".into(),
                        name: "Enabled".into(),
                        enabled: true,
                        source: "custom".into(),
                        trust: None,
                        blocked_reason: None,
                        metadata: None,
                    },
                    crate::config::StoredModel {
                        id: "claude-disabled".into(),
                        name: "Disabled".into(),
                        enabled: false,
                        source: "custom".into(),
                        trust: None,
                        blocked_reason: None,
                        metadata: None,
                    },
                ],
            ),
            ("explicitly-empty".into(), vec![]),
        ]),
        ai_custom_providers: vec![crate::config::CustomProvider {
            id: "local".into(),
            name: "Local".into(),
            base_url: "http://127.0.0.1:8000/v1".into(),
            key_optional: true,
            reasoning_effort: true,
        }],
        ..config_with("anthropic", &[("anthropic", "sk-ant")])
    };

    let projected = provider_config(&cfg);
    assert_eq!(projected.provider, "anthropic");
    assert_eq!(projected.model, "claude-3-5-haiku-20241022");
    assert_eq!(projected.legacy_key, "legacy");
    assert_eq!(projected.keys.get("anthropic").unwrap(), "sk-ant");
    assert_eq!(
        projected.enabled_models.get("anthropic").unwrap(),
        &["claude-enabled"]
    );
    assert!(projected
        .enabled_models
        .get("explicitly-empty")
        .unwrap()
        .is_empty());
    assert_eq!(projected.custom[0].base_url, "http://127.0.0.1:8000/v1");
    assert!(projected.custom[0].reasoning_effort);
    assert!(projected.custom[0].key_optional);
}

#[test]
fn a_configured_key_resolves_end_to_end_from_app_config() {
    let cfg = config_with("groq", &[("groq", "gsk-1")]);
    let resolved = oleafly_agent::resolve(&provider_config(&cfg)).unwrap();
    assert_eq!(resolved.provider_id, "groq");
    assert_eq!(resolved.model_id, "openai/gpt-oss-120b");
    assert_eq!(resolved.credential, "gsk-1");
}

#[test]
fn renderer_run_budgets_are_clamped_to_backend_limits() {
    let config = sanitized_run_config(Some(RunConfig {
        max_steps: u32::MAX,
        max_retries: u32::MAX,
        retry_base_ms: u64::MAX,
        auto_compact: true,
        ..Default::default()
    }));

    assert_eq!(config.max_steps, MAX_RUN_STEPS);
    assert_eq!(config.max_retries, MAX_RUN_RETRIES);
    assert_eq!(config.retry_base_ms, MAX_RETRY_BASE_MS);
    assert!(config.auto_compact);
}

#[test]
fn renderer_runs_cannot_ask_for_long_runs() {
    let config = sanitized_run_config(Some(RunConfig {
        max_duration_ms: Some(u64::MAX),
        allow_long_runs: true,
        ..Default::default()
    }));

    assert!(!config.allow_long_runs);
    assert_eq!(config.max_duration_ms, None);
}

#[test]
fn renderer_run_budgets_have_safe_minimums() {
    let config = sanitized_run_config(Some(RunConfig {
        max_steps: 0,
        max_retries: 0,
        retry_base_ms: 0,
        auto_compact: false,
        ..Default::default()
    }));

    assert_eq!(config.max_steps, 1);
    assert_eq!(config.max_retries, 0);
    assert_eq!(config.retry_base_ms, MIN_RETRY_BASE_MS);
    assert!(!config.auto_compact);
}

#[test]
fn renderer_requests_are_bounded_before_provider_resolution() {
    let request = CompletionRequest {
        messages: vec![oleafly_agent::Message::user(""); 129],
        ..Default::default()
    };

    let error = oleafly_agent::validate_completion_request(&request).unwrap_err();
    assert!(matches!(error, oleafly_agent::AgentError::Decode(_)));
}

#[test]
fn aggregate_agent_concurrency_is_bounded() {
    let state = AgentState::default();
    let permits: Vec<_> = (0..MAX_CONCURRENT_AGENT_REQUESTS)
        .map(|_| acquire_request_slot(&state).unwrap())
        .collect();

    let error = acquire_request_slot(&state).unwrap_err();
    assert!(error.contains("too many concurrent agent requests"));

    drop(permits);
    assert!(acquire_request_slot(&state).is_ok());
}

#[test]
fn tool_bridge_failures_are_structured_for_the_model() {
    let output = tool_error("the tool request could not be delivered");
    let value: serde_json::Value = serde_json::from_str(&output.output).unwrap();

    assert_eq!(value["error"], "the tool request could not be delivered");
    assert!(output.images.is_empty());
}

#[tokio::test]
async fn tool_results_have_a_deadline() {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let error = await_tool_result(receiver, &oleafly_agent::ToolDeadline::new(Duration::ZERO))
        .await
        .unwrap_err();
    assert_eq!(error, "the tool execution timed out");
    drop(sender);

    let (sender, receiver) = tokio::sync::oneshot::channel();
    drop(sender);
    let error = await_tool_result(
        receiver,
        &oleafly_agent::ToolDeadline::new(Duration::from_secs(1)),
    )
    .await
    .unwrap_err();
    assert_eq!(error, "the tool was not executed");
}

#[test]
fn tool_results_are_bounded_at_the_command_boundary() {
    let bounded = oleafly_agent::bound_tool_output(ToolOutput {
        output: "x".repeat(128 * 1024),
        images: vec!["data:image/png;base64,AA".into(); 20],
    });

    assert!(bounded.output.len() <= 64 * 1024);
    assert!(bounded.output.contains("backend safety limit"));
    assert!(bounded.images.len() <= 6);
}

#[test]
fn repeated_provider_call_ids_get_distinct_transport_ids() {
    let first = tool_reply_id(7, 0, "call_read_file_1");
    let second = tool_reply_id(7, 1, "call_read_file_1");

    assert_ne!(first, second);
    assert!(first.ends_with("call_read_file_1"));
    assert!(second.ends_with("call_read_file_1"));
}

#[tokio::test]
async fn an_early_cancellation_prevents_work_from_starting() {
    let state = AgentState::default();
    let polled = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let _ = cancel_request(&state, "early");

    let observed = polled.clone();
    let result = run_registered(&state, "early", |_| async move {
        observed.store(true, std::sync::atomic::Ordering::SeqCst);
        Ok::<_, String>(())
    })
    .await;

    assert!(result.unwrap_err().starts_with("[cancelled]"));
    assert!(!polled.load(std::sync::atomic::Ordering::SeqCst));
    assert!(lock_or_recover(&state.requests)
        .early_cancellations
        .is_empty());
}

#[tokio::test]
async fn a_second_window_leaves_the_first_one_working_and_only_a_reload_retires_a_session() {
    let state = AgentState::default();
    let exec = crate::agent_exec::AgentExecState::default();
    let ok = |_| async { Ok::<_, String>(()) };
    assert!(!renew_window_session(&state, &exec, "main", "first").await);
    let (_, running) = begin_request(&state, "agent:first:1:uuid").unwrap();

    assert!(!renew_window_session(&state, &exec, "project-2", "second").await);
    assert!(run_registered(&state, "agent:first:2:uuid", ok)
        .await
        .is_ok());
    assert!(run_registered(&state, "agent:second:1:uuid", ok)
        .await
        .is_ok());

    assert!(renew_window_session(&state, &exec, "main", "third").await);
    assert!(Abortable::new(std::future::pending::<()>(), running)
        .await
        .is_err());
    let polled = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let observed = polled.clone();
    let stale = run_registered(&state, "agent:first:3:uuid", |_| async move {
        observed.store(true, std::sync::atomic::Ordering::SeqCst);
        Ok::<_, String>(())
    })
    .await;
    assert!(stale.unwrap_err().starts_with("[cancelled]"));
    assert!(!polled.load(std::sync::atomic::Ordering::SeqCst));
    assert!(run_registered(&state, "agent:second:2:uuid", ok)
        .await
        .is_ok());
    assert!(run_registered(&state, "agent:third:1:uuid", ok)
        .await
        .is_ok());
    assert!(!renew_window_session(&state, &exec, "main", "third").await);
}

#[tokio::test]
async fn cancelling_registered_work_aborts_it() {
    let state = AgentState::default();
    let (_, registration) = begin_request(&state, "active").unwrap();
    let _ = cancel_request(&state, "active");

    let outcome = tokio::time::timeout(
        std::time::Duration::from_secs(1),
        Abortable::new(std::future::pending::<()>(), registration),
    )
    .await
    .unwrap();

    assert!(outcome.is_err());
    assert!(lock_or_recover(&state.requests).active.is_empty());
}

#[tokio::test]
async fn an_old_completion_cannot_unregister_a_replacement() {
    let state = AgentState::default();
    let (first_generation, first_registration) = begin_request(&state, "same").unwrap();
    let (second_generation, second_registration) = begin_request(&state, "same").unwrap();

    assert!(
        Abortable::new(std::future::pending::<()>(), first_registration)
            .await
            .is_err()
    );
    finish_request(&state, "same", first_generation);
    assert_eq!(
        lock_or_recover(&state.requests)
            .active
            .get("same")
            .map(|active| active.generation),
        Some(second_generation)
    );

    let _ = cancel_request(&state, "same");
    assert!(
        Abortable::new(std::future::pending::<()>(), second_registration)
            .await
            .is_err()
    );
}

#[test]
fn unmatched_cancellations_are_bounded() {
    let state = AgentState::default();
    for index in 0..=MAX_EARLY_CANCELLATIONS {
        let _ = cancel_request(&state, &format!("pending-{index}"));
    }

    let registry = lock_or_recover(&state.requests);
    assert_eq!(registry.early_cancellations.len(), MAX_EARLY_CANCELLATIONS);
    assert!(!registry
        .early_cancellations
        .iter()
        .any(|request_id| request_id == "pending-0"));
}

const READ_ONLY_NOTES: &str = "Oleafly can't make this change because notes.tex or its folder is read-only. Copy the folder you opened into your library and edit it there.";

fn read_only_notes() -> String {
    crate::app_error::AppError::new("project.folder_read_only")
        .param("name", "notes.tex")
        .into()
}

#[test]
fn native_tool_errors_reach_the_model_in_english() {
    let output = tool_error(&read_only_notes());
    let parsed: serde_json::Value = serde_json::from_str(&output.output).unwrap();
    assert_eq!(parsed["error"], READ_ONLY_NOTES);
    let plain = tool_error("the tool was not executed");
    let parsed: serde_json::Value = serde_json::from_str(&plain.output).unwrap();
    assert_eq!(parsed["error"], "the tool was not executed");
}

#[test]
fn webview_tool_errors_reach_the_model_in_english_and_file_contents_do_not() {
    use tauri::Manager as _;
    let app = tauri::test::mock_app();
    app.manage(AgentState::default());
    let deliver = |call: &str, output: String| -> ToolOutput {
        let (sender, mut receiver) = tokio::sync::oneshot::channel();
        lock_or_recover(&app.state::<AgentState>().pending_tools).insert(
            tool_key("run", call),
            pending_tool(1, sender, "set_main_doc"),
        );
        agent_tool_result(
            app.state::<AgentState>(),
            "run".to_string(),
            call.to_string(),
            ToolOutput::text(output),
        );
        receiver.try_recv().expect("the tool result was delivered")
    };

    let manifest: String = crate::app_error::AppError::new("project.folder_read_only")
        .param("name", "project.json")
        .into();
    let failed = deliver(
        "set-main",
        serde_json::json!({ "error": manifest }).to_string(),
    );
    let parsed: serde_json::Value = serde_json::from_str(&failed.output).unwrap();
    assert_eq!(
        parsed["error"],
        READ_ONLY_NOTES.replace("notes.tex", "project.json")
    );

    let document = serde_json::json!({ "error": read_only_notes() }).to_string();
    let read = serde_json::json!({ "path": "data.json", "content": document }).to_string();
    assert_eq!(deliver("read", read.clone()).output, read);
}

#[test]
fn stale_request_cleanup_cannot_remove_replacement_tools() {
    let state = AgentState::default();
    let key = tool_key("same", "call");
    let (sender, _receiver) = tokio::sync::oneshot::channel();
    lock_or_recover(&state.pending_tools)
        .insert(key.clone(), pending_tool(2, sender, "write_file"));

    drop_pending_tools(&state, "same", Some(1));
    assert!(lock_or_recover(&state.pending_tools).contains_key(&key));

    drop_pending_tools(&state, "same", Some(2));
    assert!(!lock_or_recover(&state.pending_tools).contains_key(&key));
}

#[tokio::test]
async fn non_native_tools_fall_through_to_the_webview_runner() {
    assert!(
        native_agent_tool("some-project", "write_file", "{}", None)
            .await
            .is_none(),
        "mutating tools must keep using the webview path"
    );
    assert!(native_agent_tool("some-project", "compile", "{}", None)
        .await
        .is_none());
}

#[tokio::test]
async fn a_failing_native_tool_answers_natively_instead_of_falling_through() {
    let output = native_agent_tool(
        "../not-a-project",
        "read_file",
        "{\"path\":\"main.tex\"}",
        None,
    )
    .await
    .expect("read_file is native and must answer natively even on failure");
    assert!(output.output.contains("error"), "got: {}", output.output);
}

#[tokio::test]
async fn malformed_native_arguments_become_a_tool_error_not_a_fallthrough() {
    let output = native_agent_tool("../not-a-project", "read_file", "not json", None)
        .await
        .expect("native tools must not fall through on bad arguments");
    assert!(output.output.contains("error"));
}

#[test]
fn native_dispatch_requires_the_pinned_project_to_still_be_active() {
    let not_note = |_: &str| false;
    assert!(native_dispatch_allowed("proj-a", Some("proj-a"), not_note));
    assert!(
        !native_dispatch_allowed("proj-a", Some("proj-b"), not_note),
        "a run surviving a project switch must not read the old project natively"
    );
    assert!(
        !native_dispatch_allowed("proj-a", None, not_note),
        "no active project (home screen) refuses native dispatch"
    );
}

#[test]
fn native_dispatch_allows_a_note_whatever_project_is_open() {
    let note = |id: &str| id == "note-a";
    assert!(native_dispatch_allowed("note-a", Some("paper-b"), note));
    assert!(native_dispatch_allowed("note-a", None, note));
    assert!(!native_dispatch_allowed("paper-c", Some("paper-b"), note));
    let mut asked = None;
    assert!(native_dispatch_allowed(
        "proj-a",
        Some("proj-a"),
        |id: &str| {
            asked = Some(id.to_string());
            false
        }
    ));
    assert_eq!(asked, None, "the open project never needs a note lookup");
}

#[allow(clippy::await_holding_lock)]
#[tokio::test]
async fn native_dispatch_reads_note_projects_but_not_other_closed_projects() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let root = std::env::temp_dir().join(format!("oleafly-native-note-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    std::env::set_var("OLEAFLY_DATA_DIR", &root);
    let note = crate::project::create_note_project_from(
        "Masking".to_string(),
        "---\ntitle: Masking\n---\n\nRun 3 reached 64.1%.\n".to_string(),
        None,
    )
    .unwrap();
    let paper = crate::project::create_blank_project("Paper".into()).unwrap();

    assert!(project_is_note(&note));
    assert!(!project_is_note(&paper));
    assert!(
        crate::trust::is_trusted(&note),
        "a note folder passes the folder trust check that agents need, like any library project"
    );
    assert!(!project_is_note("missing-project"));
    assert!(fetch_requested(false, Some(&note)));
    assert!(!fetch_requested(false, Some(&paper)));
    assert!(fetch_requested(true, Some(&paper)));
    assert!(!fetch_requested(false, None));
    assert!(native_dispatch_allowed(
        &note,
        Some(&paper),
        project_is_note
    ));
    assert!(!native_dispatch_allowed(
        &paper,
        Some(&note),
        project_is_note
    ));

    let output = native_agent_tool(&note, "read_file", "{\"path\":\"note.md\"}", None)
        .await
        .expect("read_file is native");
    assert!(output.output.contains("64.1%"), "got: {}", output.output);

    std::env::remove_var("OLEAFLY_DATA_DIR");
    std::fs::remove_dir_all(root).unwrap();
}

#[allow(clippy::await_holding_lock)]
#[tokio::test]
async fn native_read_file_answers_with_project_content() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let root = std::env::temp_dir().join(format!("oleafly-native-read-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    std::env::set_var("OLEAFLY_DATA_DIR", &root);
    let project_id = crate::project::create_blank_project("Native Read".into()).unwrap();

    let output = native_agent_tool(&project_id, "read_file", "{\"path\":\"main.tex\"}", None)
        .await
        .expect("read_file is native");
    assert!(
        output.output.contains("documentclass"),
        "expected the template main.tex content, got: {}",
        output.output
    );

    let validated = crate::commands::ValidatedCompileFingerprint::from_record(
        "the log".into(),
        crate::compile_fingerprint::CompileFingerprint {
            version: crate::compile_fingerprint::FINGERPRINT_VERSION,
            main_document: "main.tex".into(),
            engine_id: "latex".into(),
            output_id: "pdf-v1:1:aa".into(),
            output_revision: 3,
            compiled_at_ms: 9,
            sources: Default::default(),
        },
    );
    assert_eq!(validated.log, "the log");
    assert_eq!(validated.output_revision, 3);

    std::env::remove_var("OLEAFLY_DATA_DIR");
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn native_tool_output_is_the_payload_not_the_mcp_envelope() {
    let envelope = serde_json::json!({
        "content": [{ "type": "text", "text": "{\"files\":[{\"path\":\"main.tex\"}]}" }]
    });
    assert_eq!(
        unwrap_mcp_text(&envelope),
        "{\"files\":[{\"path\":\"main.tex\"}]}"
    );

    let multi = serde_json::json!({
        "content": [
            { "type": "text", "text": "first" },
            { "type": "image", "data": "AAAB" },
            { "type": "text", "text": "second" }
        ]
    });
    assert_eq!(unwrap_mcp_text(&multi), "first\nsecond");
}

#[test]
fn a_result_that_is_not_an_envelope_passes_through_verbatim() {
    let plain = serde_json::json!({ "error": "not found" });
    assert_eq!(unwrap_mcp_text(&plain), plain.to_string());

    let empty_content = serde_json::json!({ "content": [] });
    assert_eq!(unwrap_mcp_text(&empty_content), empty_content.to_string());
}

#[test]
fn tool_risk_mirrors_the_shell_approval_table() {
    for tool in [
        "read_file",
        "list_files",
        "search_project",
        "compile",
        "spawn_agent",
        "wait_agent",
        "close_agent",
    ] {
        assert_eq!(tool_risk(tool), oleafly_agent::ToolRisk::Read, "{tool}");
    }
    for tool in ["literature_search", "verify_citation"] {
        assert_eq!(tool_risk(tool), oleafly_agent::ToolRisk::Network, "{tool}");
    }
    assert_eq!(tool_risk("run_command"), oleafly_agent::ToolRisk::Shell);
    for tool in [
        "write_file",
        "delete_file",
        "open_overleaf_live",
        "a_brand_new_tool",
    ] {
        assert_eq!(tool_risk(tool), oleafly_agent::ToolRisk::Write, "{tool}");
    }
}

#[test]
fn the_pipeline_marks_read_tools_parallel_and_everything_else_exclusive() {
    let pipeline = tool_pipeline();
    assert_eq!(
        pipeline.registry.parallel_policy("read_file"),
        oleafly_agent::ParallelPolicy::Parallel
    );
    assert_eq!(
        pipeline.registry.parallel_policy("write_file"),
        oleafly_agent::ParallelPolicy::Exclusive
    );
    assert_eq!(
        pipeline.registry.parallel_policy("unknown_tool"),
        oleafly_agent::ParallelPolicy::Exclusive
    );
}

#[test]
fn show_location_reads_without_prompting_but_never_runs_beside_another_tool() {
    assert_eq!(
        tool_risk("show_location"),
        oleafly_agent::ToolRisk::Read,
        "revealing a location must not ask for approval"
    );
    assert_eq!(
        tool_pipeline().registry.parallel_policy("show_location"),
        oleafly_agent::ParallelPolicy::Exclusive,
        "two reveals in one batch would race for the active file"
    );
}

#[tokio::test]
async fn unadvertised_tools_are_rejected_before_native_or_subagent_dispatch() {
    let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let calls_for_runner = calls.clone();
    let inner: oleafly_agent::ToolRunner = std::sync::Arc::new(move |_| {
        let calls = calls_for_runner.clone();
        Box::pin(async move {
            calls.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            oleafly_agent::ToolOutput::text("executed")
        })
    });
    let runner = allowlisted_tool_runner(
        std::collections::HashSet::from(["read_file".to_string()]),
        inner,
    );

    let rejected = runner(oleafly_agent::ToolCall {
        id: "call-1".into(),
        name: "compile".into(),
        arguments: "{}".into(),
        ..Default::default()
    })
    .await;
    let rejected: serde_json::Value = serde_json::from_str(&rejected.output).unwrap();
    assert_eq!(rejected["error"], "Unknown tool: compile");
    assert_eq!(calls.load(std::sync::atomic::Ordering::Relaxed), 0);

    let accepted = runner(oleafly_agent::ToolCall {
        id: "call-2".into(),
        name: "read_file".into(),
        arguments: "{}".into(),
        ..Default::default()
    })
    .await;
    assert_eq!(accepted.output, "executed");
    assert_eq!(calls.load(std::sync::atomic::Ordering::Relaxed), 1);
}

#[test]
fn the_classifier_skips_without_a_project_and_denies_from_decisions() {
    use oleafly_agent::tools::orchestrator::ApprovalRequirement;
    let call = oleafly_agent::ToolCall {
        id: "c1".into(),
        name: "write_file".into(),
        arguments: "{}".into(),
        ..Default::default()
    };
    let unpinned = approval_classifier(None);
    assert_eq!(unpinned(&call), ApprovalRequirement::NeedsApproval);

    let read_call = oleafly_agent::ToolCall {
        name: "read_file".into(),
        ..call.clone()
    };
    assert_eq!(unpinned(&read_call), ApprovalRequirement::Skip);

    let pinned = approval_classifier(Some("no-such-project".into()));
    assert_eq!(pinned(&call), ApprovalRequirement::NeedsApproval);
}

#[tokio::test]
async fn steering_requires_user_content_and_an_active_run() {
    let state = crate::agent::AgentState::default();
    let error = crate::agent::steer_run(
        &state,
        "no-such-run",
        oleafly_agent::Message::user("redirect"),
    )
    .await
    .unwrap_err();
    assert!(error.contains("no active run"));
    let error = crate::agent::steer_run(&state, "any", oleafly_agent::Message::user("   "))
        .await
        .unwrap_err();
    assert!(error.contains("must contain text or an image"));
    let error = crate::agent::steer_run(
        &state,
        "any",
        oleafly_agent::Message {
            role: oleafly_agent::Role::Assistant,
            content: vec![oleafly_agent::ContentPart::text("redirect")],
        },
    )
    .await
    .unwrap_err();
    assert!(error.contains("must be a user message"));
}

#[tokio::test]
async fn a_steer_into_a_finished_run_reports_run_finished() {
    let state = crate::agent::AgentState::default();
    let (handle, receiver) = oleafly_agent::SteerHandle::channel();
    crate::agent::register_steer_for_test(&state, "run-1", handle);
    drop(receiver);
    let result = crate::agent::steer_run(
        &state,
        "run-1",
        oleafly_agent::Message::user("redirect now"),
    )
    .await
    .expect("a finished run is not an error");
    assert_eq!(result.status, crate::agent::SteerStatus::RunFinished);
    assert_eq!(
        serde_json::to_value(result).unwrap(),
        serde_json::json!({ "status": "run_finished" })
    );
}

#[test]
fn the_steer_result_reaches_the_webview_as_a_status_string() {
    assert_eq!(
        serde_json::to_value(crate::agent::SteerResult {
            status: crate::agent::SteerStatus::Delivered,
        })
        .unwrap(),
        serde_json::json!({ "status": "delivered" })
    );
}

#[tokio::test]
async fn a_cancelled_run_can_no_longer_be_steered() {
    let state = crate::agent::AgentState::default();
    let token = oleafly_agent::CancellationToken::new();
    let child = token.child();
    crate::agent::register_token_for_test(&state, "run-1", token);
    crate::agent::cancel_run(&state, "run-1");
    assert!(child.is_cancelled());
    let error = crate::agent::steer_run(&state, "run-1", oleafly_agent::Message::user("again"))
        .await
        .unwrap_err();
    assert!(error.contains("no active run"));
}

#[test]
fn initiating_user_text_uses_the_last_user_message() {
    let request = oleafly_agent::CompletionRequest {
        messages: vec![
            oleafly_agent::Message::user("older prompt"),
            oleafly_agent::Message {
                role: oleafly_agent::Role::Assistant,
                content: vec![oleafly_agent::ContentPart::text("older answer")],
            },
            oleafly_agent::Message {
                role: oleafly_agent::Role::User,
                content: vec![
                    oleafly_agent::ContentPart::text("current prompt"),
                    oleafly_agent::ContentPart::Image {
                        image: "data:image/png;base64,AA".into(),
                    },
                ],
            },
        ],
        ..Default::default()
    };

    assert_eq!(
        crate::agent::initiating_user_text(&request),
        "current prompt"
    );
}

#[test]
fn initiating_user_message_survives_rollout_persistence_and_thread_search() {
    let root = tempfile::tempdir().unwrap();
    let request = oleafly_agent::CompletionRequest {
        messages: vec![oleafly_agent::Message::user(
            "cuttlefishprompt repair the citation",
        )],
        ..Default::default()
    };
    let mut recorder = crate::agent::turn_recorder_for_request(
        "turn-search".into(),
        Some("client-search".into()),
        crate::agent::initiating_user_text(&request),
    );
    recorder.record(&oleafly_agent::AgentEvent::TextDelta {
        text: "I repaired it.".into(),
    });
    recorder.finish(false);
    crate::rollout::append_turn(root.path(), "thread-search", &recorder.into_record()).unwrap();
    let turns = crate::rollout::read_turns(root.path(), "thread-search").unwrap();
    crate::library_db::resync_thread(root.path(), "thread-search", "project-search", &turns)
        .unwrap();

    let hits = crate::library_db::search_threads(root.path(), "cuttlefishprompt", 10).unwrap();

    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].thread_id, "thread-search");
}

#[test]
fn dropping_run_resources_cleans_every_registry() {
    let state = crate::agent::AgentState::default();
    let (handle, _receiver) = oleafly_agent::SteerHandle::channel();
    let token = oleafly_agent::CancellationToken::new();
    let child = token.child();
    let manager = std::sync::Arc::new(crate::agent::SubagentManager::default());
    crate::agent::register_run_resources(
        &state,
        "run-1",
        7,
        crate::agent::RunSteer {
            handle,
            media: None,
            web: None,
        },
        token,
        manager,
        Some("project-1".into()),
        std::collections::HashSet::from(["tool-1".into()]),
    );

    drop(crate::agent::RunResourcesGuard::new(&state, "run-1", 7));

    assert!(child.is_cancelled());
    assert!(crate::agent::subagents_stop(&state, "run-1").is_err());
    assert!(lock_or_recover(&state.steer_senders).get("run-1").is_none());
    assert!(lock_or_recover(&state.run_tokens).get("run-1").is_none());
    assert!(lock_or_recover(&state.run_projects).get("run-1").is_none());
    assert!(lock_or_recover(&state.run_tools).get("run-1").is_none());
}

#[test]
fn stale_run_cleanup_preserves_replacement_resources() {
    let state = crate::agent::AgentState::default();
    let (first_handle, _first_receiver) = oleafly_agent::SteerHandle::channel();
    let (second_handle, _second_receiver) = oleafly_agent::SteerHandle::channel();
    crate::agent::register_run_resources(
        &state,
        "same",
        1,
        crate::agent::RunSteer {
            handle: first_handle,
            media: None,
            web: None,
        },
        oleafly_agent::CancellationToken::new(),
        std::sync::Arc::new(crate::agent::SubagentManager::default()),
        Some("old-project".into()),
        std::collections::HashSet::from(["old-tool".into()]),
    );
    let replacement = oleafly_agent::CancellationToken::new();
    let replacement_child = replacement.child();
    crate::agent::register_run_resources(
        &state,
        "same",
        2,
        crate::agent::RunSteer {
            handle: second_handle,
            media: None,
            web: None,
        },
        replacement,
        std::sync::Arc::new(crate::agent::SubagentManager::default()),
        Some("new-project".into()),
        std::collections::HashSet::from(["new-tool".into()]),
    );

    drop(crate::agent::RunResourcesGuard::new(&state, "same", 1));

    assert!(!replacement_child.is_cancelled());
    assert!(crate::agent::subagents_stop(&state, "same").is_ok());
    assert_eq!(
        lock_or_recover(&state.run_projects)
            .get("same")
            .and_then(|project| project.value.as_deref()),
        Some("new-project")
    );
    assert!(lock_or_recover(&state.run_tools)
        .get("same")
        .is_some_and(|tools| tools.value.contains("new-tool")));
}

#[test]
fn run_project_ownership_requires_the_active_generation_and_project() {
    let state = crate::agent::AgentState::default();
    let generation = crate::agent::register_active_request_for_test(&state, "run-owned");
    crate::agent::register_run_project_for_test(&state, "run-owned", generation, "project-1");
    crate::agent::register_run_tools_for_test(
        &state,
        "run-owned",
        generation,
        ["tool-1".to_string()],
    );

    assert!(crate::agent::request_owns_project(
        &state,
        "run-owned",
        "project-1"
    ));
    assert!(!crate::agent::request_owns_project(
        &state,
        "run-owned",
        "project-2"
    ));
    assert!(crate::agent::request_allows_tool(
        &state,
        "run-owned",
        "project-1",
        "tool-1"
    ));
    assert!(!crate::agent::request_allows_tool(
        &state,
        "run-owned",
        "project-1",
        "tool-2"
    ));

    crate::agent::finish_active_request_for_test(&state, "run-owned", generation);

    assert!(!crate::agent::request_owns_project(
        &state,
        "run-owned",
        "project-1"
    ));
    assert!(!crate::agent::request_allows_tool(
        &state,
        "run-owned",
        "project-1",
        "tool-1"
    ));
}

#[tokio::test]
async fn stopping_subagents_targets_the_registered_run_only() {
    let state = crate::agent::AgentState::default();
    let error = crate::agent::subagents_stop(&state, "no-such-run").unwrap_err();
    assert!(error.contains("no active run"));

    let manager = std::sync::Arc::new(crate::agent::SubagentManager::default());
    crate::agent::register_manager_for_test(&state, "run-1", manager);
    assert_eq!(crate::agent::subagents_stop(&state, "run-1").unwrap(), 0);
}

#[tokio::test]
async fn failed_update_preserves_the_renderer_session_after_cancelling_active_requests() {
    let state = AgentState::default();
    let exec = crate::agent_exec::AgentExecState::default();
    let (_, registration) = begin_request(&state, "agent:renderer-a:1").unwrap();
    pause_for_update(&state);
    assert!(begin_request(&state, "agent:renderer-a:2").is_none());
    stop_all_agent_work(&state, &exec).await;
    assert!(Abortable::new(std::future::pending::<()>(), registration)
        .await
        .is_err());
    assert!(begin_request(&state, "agent:renderer-a:3").is_none());
    resume_after_failed_update(&state);
    assert!(
        run_registered(&state, "agent:renderer-a:4", |_| async { Ok(()) })
            .await
            .is_ok()
    );
}

#[tokio::test]
async fn restricted_folders_confirm_executable_config_writes_and_network_tools() {
    let _restricted = crate::trust::testing::restrict("restricted-agent-project");
    let executed = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let executed_by_runner = executed.clone();
    let inner: oleafly_agent::ToolRunner = std::sync::Arc::new(move |call| {
        let executed = executed_by_runner.clone();
        Box::pin(async move {
            executed.lock().unwrap().push(call.name.clone());
            oleafly_agent::ToolOutput::text("executed")
        })
    });
    let asked = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let asked_by_confirm = asked.clone();
    let confirm: RestrictedConfirm = std::sync::Arc::new(move |request| {
        asked_by_confirm.lock().unwrap().push(request);
        Box::pin(async { Ok(false) })
    });
    let runner = restricted_tool_runner(Some("restricted-agent-project".into()), confirm, inner);
    let call = |name: &str, arguments: serde_json::Value| oleafly_agent::ToolCall {
        id: "call".into(),
        name: name.into(),
        arguments: arguments.to_string(),
        ..Default::default()
    };
    let document = runner(call(
        "write_file",
        serde_json::json!({"path": "chapters/intro.tex"}),
    ))
    .await;
    let hook = runner(call(
        "write_file",
        serde_json::json!({"path": ".husky/pre-commit"}),
    ))
    .await;
    let search = runner(call("literature_search", serde_json::json!({"query": "x"}))).await;
    let command = runner(call("run_command", serde_json::json!({"command": "ls"}))).await;
    assert_eq!(document.output, "executed");
    assert!(hook.output.contains("declined"), "{}", hook.output);
    assert!(search.output.contains("declined"), "{}", search.output);
    assert!(command.output.contains("trusts it"), "{}", command.output);
    assert_eq!(*executed.lock().unwrap(), vec!["write_file".to_string()]);
    assert_eq!(
        *asked.lock().unwrap(),
        vec![
            crate::trust::AiConfirm::Write(".husky/pre-commit".into()),
            crate::trust::AiConfirm::Network {
                tool: "literature_search".into(),
                target: Some("\u{201c}x\u{201d}".into()),
            },
        ]
    );
}

#[tokio::test]
async fn trusted_projects_run_tools_without_the_restricted_prompt() {
    let executed = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let executed_by_runner = executed.clone();
    let inner: oleafly_agent::ToolRunner = std::sync::Arc::new(move |call| {
        let executed = executed_by_runner.clone();
        Box::pin(async move {
            executed.lock().unwrap().push(call.name.clone());
            oleafly_agent::ToolOutput::text("executed")
        })
    });
    let confirm: RestrictedConfirm =
        std::sync::Arc::new(|_| Box::pin(async { Err("no prompt expected".to_string()) }));
    let runner = restricted_tool_runner(None, confirm, inner);
    let output = runner(oleafly_agent::ToolCall {
        id: "call".into(),
        name: "run_command".into(),
        arguments: serde_json::json!({"command": "ls"}).to_string(),
        ..Default::default()
    })
    .await;
    assert_eq!(output.output, "executed");
    assert_eq!(*executed.lock().unwrap(), vec!["run_command".to_string()]);
}

#[test]
fn resolve_with_attaches_model_caps_from_the_snapshot() {
    let mut cfg = config_with("anthropic", &[("anthropic", "sk-ant-test")]);
    cfg.ai_model = "claude-opus-5-5".into();
    let resolved = crate::agent::resolve_with(
        &cfg,
        Some(crate::agent::ProviderOverride {
            provider_id: "anthropic".into(),
            model_id: "claude-opus-5-5".into(),
        }),
    )
    .unwrap();
    assert_eq!(resolved.caps.output_limit, Some(128_000));
    assert_eq!(resolved.caps.context_window, Some(1_000_000));
    assert_eq!(resolved.caps.images, Some(true));
}

#[test]
fn stored_metadata_fills_caps_for_models_the_snapshot_lacks() {
    let mut cfg = config_with("ollama", &[]);
    cfg.ai_provider_models.insert(
        "ollama".into(),
        vec![crate::config::StoredModel {
            id: "qwen3:8b".into(),
            name: "Qwen3 8B".into(),
            enabled: true,
            source: "fetched".into(),
            trust: None,
            blocked_reason: None,
            metadata: Some(serde_json::json!({
                "contextWindow": 32_768,
                "inputModalities": ["text"]
            })),
        }],
    );
    let resolved = crate::agent::resolve_with(
        &cfg,
        Some(crate::agent::ProviderOverride {
            provider_id: "ollama".into(),
            model_id: "qwen3:8b".into(),
        }),
    )
    .unwrap();
    assert_eq!(resolved.caps.context_window, Some(32_768));
    assert_eq!(resolved.caps.images, Some(false));
}

#[test]
fn web_tools_are_read_class_and_run_in_parallel() {
    assert_eq!(tool_risk("web_search"), oleafly_agent::ToolRisk::Read);
    assert_eq!(tool_risk("web_fetch"), oleafly_agent::ToolRisk::Read);
    let pipeline = tool_pipeline();
    assert_eq!(
        pipeline.registry.parallel_policy("web_fetch"),
        oleafly_agent::ParallelPolicy::Parallel
    );
}

#[test]
fn untrusted_folders_ask_before_web_tools() {
    for tool in ["web_search", "web_fetch"] {
        assert!(matches!(
            crate::trust::ai_tool_gate(tool, &serde_json::json!({"url": "https://example.org"})),
            crate::trust::AiToolGate::Confirm(_)
        ));
    }
}

fn media_steer(root: &std::path::Path) -> crate::agent::RunSteer {
    let resolved = oleafly_agent::Resolved {
        provider_id: "anthropic".into(),
        model_id: "claude-opus-5-5".into(),
        credential: String::new(),
        auth: None,
        wire: oleafly_agent::Wire::Anthropic {
            base_url: "https://api.anthropic.com/v1".into(),
        },
        caps: oleafly_agent::ModelCaps {
            images: Some(true),
            ..oleafly_agent::ModelCaps::default()
        },
    };
    let (handle, _receiver) = oleafly_agent::SteerHandle::channel();
    crate::agent::RunSteer {
        handle,
        media: Some(std::sync::Arc::new(
            crate::attachments::resolve::RunMediaContext::new(
                root.to_path_buf(),
                Some("p1".into()),
                &resolved,
            ),
        )),
        web: None,
    }
}

#[tokio::test]
async fn steering_with_an_attachment_resolves_it_against_the_run() {
    let root = tempfile::tempdir().unwrap();
    let png = crate::attachments::store_bytes(
        root.path(),
        "p1",
        "fig.png",
        "image/png",
        &[0x89, b'P', b'N', b'G', 1],
        100,
    )
    .unwrap();
    let steer = media_steer(root.path());
    let message = oleafly_agent::Message {
        role: oleafly_agent::Role::User,
        content: vec![
            oleafly_agent::ContentPart::text("look at this"),
            oleafly_agent::ContentPart::Attachment {
                sha256: png.sha256,
                name: "fig.png".into(),
                mime: "image/png".into(),
            },
        ],
    };
    let prepared = crate::agent::prepare_steer(&steer, message).await.unwrap();
    assert!(matches!(
        prepared.content.as_slice(),
        [oleafly_agent::ContentPart::Image { image }, oleafly_agent::ContentPart::Text { .. }]
            if image.starts_with("data:image/png;base64,")
    ));
}

#[tokio::test]
async fn steering_with_an_attachment_but_no_media_context_is_refused() {
    let state = crate::agent::AgentState::default();
    let (handle, _receiver) = oleafly_agent::SteerHandle::channel();
    crate::agent::register_steer_for_test(&state, "run-1", handle);
    let error = crate::agent::steer_run(
        &state,
        "run-1",
        oleafly_agent::Message {
            role: oleafly_agent::Role::User,
            content: vec![oleafly_agent::ContentPart::Attachment {
                sha256: "a".repeat(64),
                name: "a.pdf".into(),
                mime: "application/pdf".into(),
            }],
        },
    )
    .await
    .unwrap_err();
    assert_eq!(error, "This run cannot take attachments.");
}

#[test]
fn the_rollout_seed_ignores_extracted_attachment_text() {
    let root = tempfile::tempdir().unwrap();
    let meta = crate::attachments::store_bytes(
        root.path(),
        "p1",
        "paper.pdf",
        "application/pdf",
        b"%PDF-1.7",
        100,
    )
    .unwrap();
    crate::attachments::store_text(
        root.path(),
        "p1",
        &meta.sha256,
        "extracted body text",
        Some(2),
    )
    .unwrap();
    let mut request = oleafly_agent::CompletionRequest {
        messages: vec![oleafly_agent::Message {
            role: oleafly_agent::Role::User,
            content: vec![
                oleafly_agent::ContentPart::text("summarize the paper"),
                oleafly_agent::ContentPart::Attachment {
                    sha256: meta.sha256,
                    name: "paper.pdf".into(),
                    mime: "application/pdf".into(),
                },
            ],
        }],
        ..Default::default()
    };
    let seed = crate::agent::initiating_user_text(&request);
    let groq = oleafly_agent::Resolved {
        provider_id: "groq".into(),
        model_id: "openai/gpt-oss-120b".into(),
        credential: String::new(),
        auth: None,
        wire: oleafly_agent::Wire::OpenAiChat {
            base_url: "https://api.groq.com/openai/v1".into(),
            reasoning_content: false,
        },
        caps: oleafly_agent::ModelCaps::default(),
    };
    crate::attachments::resolve::RunMediaContext::new(
        root.path().to_path_buf(),
        Some("p1".into()),
        &groq,
    )
    .resolve_request(&mut request)
    .unwrap();
    assert!(crate::agent::initiating_user_text(&request).contains("extracted body text"));
    assert_eq!(seed, "summarize the paper");
}

#[test]
fn note_fetches_ask_unless_the_project_allows_them() {
    use crate::approvals::{ApprovalMode, ToolDecision};
    type Policy = Result<(ApprovalMode, Option<ToolDecision>), String>;
    let asks = |requested: bool, trusted: bool, project: Option<&str>, policy: Policy| {
        fetch_needs_approval(requested, trusted, project, move |_| policy)
    };
    let plain = || Ok((ApprovalMode::ApproveForMe, None));
    assert!(!asks(false, true, Some("note"), plain()));
    assert!(!asks(true, false, Some("note"), plain()));
    assert!(asks(true, true, Some("note"), plain()));
    assert!(asks(
        true,
        true,
        Some("note"),
        Ok((ApprovalMode::AskForApproval, None))
    ));
    assert!(asks(
        true,
        true,
        Some("note"),
        Ok((ApprovalMode::Custom, None))
    ));
    assert!(!asks(
        true,
        true,
        Some("note"),
        Ok((ApprovalMode::FullAccess, None))
    ));
    assert!(!asks(
        true,
        true,
        Some("note"),
        Ok((ApprovalMode::Custom, Some(ToolDecision::Allow)))
    ));
    for mode in [
        ApprovalMode::ApproveForMe,
        ApprovalMode::FullAccess,
        ApprovalMode::Custom,
    ] {
        for requested in [true, false] {
            assert!(
                asks(
                    requested,
                    true,
                    Some("paper"),
                    Ok((mode, Some(ToolDecision::Deny)))
                ),
                "{mode:?} {requested}"
            );
        }
    }
    assert!(!asks(
        true,
        false,
        Some("note"),
        Ok((ApprovalMode::ApproveForMe, Some(ToolDecision::Deny)))
    ));
    assert!(asks(true, true, Some("note"), Err("unreadable".into())));
    assert!(asks(false, true, Some("paper"), Err("unreadable".into())));
    assert!(!asks(false, true, Some("paper"), plain()));
    assert!(!asks(
        false,
        true,
        Some("paper"),
        Ok((ApprovalMode::AskForApproval, None))
    ));
    assert!(asks(true, true, None, Ok((ApprovalMode::FullAccess, None))));
    assert!(!asks(
        false,
        true,
        None,
        Ok((ApprovalMode::FullAccess, None))
    ));
}

#[test]
fn a_denied_fetch_keeps_the_provider_fetch_off_and_goes_through_the_classifier() {
    use crate::agent::web::HostedWeb;
    use crate::approvals::{ApprovalMode, ToolDecision};
    let denied = fetch_needs_approval(false, true, Some("paper"), |_| {
        Ok((ApprovalMode::FullAccess, Some(ToolDecision::Deny)))
    });
    assert_eq!(hosted_web_for(true, denied), HostedWeb::SearchOnly);
    let decision = Some(oleafly_agent::PolicyDecision::Deny);
    assert_eq!(
        oleafly_agent::classification_from_policy(tool_risk("web_fetch"), decision),
        oleafly_agent::tools::orchestrator::ApprovalRequirement::Forbidden
    );
}

#[test]
fn related_project_reads_follow_the_related_projects_denials() {
    use crate::approvals::ToolDecision;
    let decisions = |project: &str, tool: &str| match (project, tool) {
        ("paper", "read_file") => Some(ToolDecision::Deny),
        ("note", "read_related_project_file") => Some(ToolDecision::Allow),
        ("note", "search_related_project") => Some(ToolDecision::Allow),
        ("other", "search_project") => Some(ToolDecision::Allow),
        _ => None,
    };
    let related = |id: &str| (id == "note").then(|| "paper".to_string());
    assert_eq!(
        super::tool_decision("note", "read_related_project_file", related, decisions),
        Some(ToolDecision::Deny)
    );
    assert_eq!(
        super::tool_decision("note", "search_related_project", related, decisions),
        Some(ToolDecision::Allow)
    );
    assert_eq!(
        super::tool_decision("note", "related_project_files", related, decisions),
        None
    );
    assert_eq!(
        super::tool_decision("note", "read_file", related, decisions),
        None
    );
    assert_eq!(
        super::tool_decision("note", "read_related_project_file", |_| None, decisions),
        Some(ToolDecision::Allow)
    );
}

#[test]
fn research_tasks_from_a_linked_note_follow_the_related_projects_rules() {
    use crate::approvals::ToolDecision;
    let decisions = |project: &str, tool: &str| match (project, tool) {
        ("paper", "research_task_create") => Some(ToolDecision::Deny),
        ("note", "research_task_create") => Some(ToolDecision::Allow),
        ("note", "research_task_status") => Some(ToolDecision::Allow),
        _ => None,
    };
    let related = |id: &str| (id == "note").then(|| "paper".to_string());
    assert_eq!(
        super::tool_decision("note", "research_task_create", related, decisions),
        Some(ToolDecision::Deny)
    );
    assert_eq!(
        super::tool_decision("note", "research_task_status", related, decisions),
        Some(ToolDecision::Allow)
    );
}

#[test]
fn a_project_notes_alias_tools_follow_the_projects_own_rules() {
    use crate::approvals::ToolDecision;
    let decisions = |project: &str, tool: &str| match (project, tool) {
        ("paper", "read_file") => Some(ToolDecision::Deny),
        ("paper", "list_files") => Some(ToolDecision::Allow),
        _ => None,
    };
    assert_eq!(
        super::tool_decision("paper", "read_related_project_file", |_| None, decisions),
        Some(ToolDecision::Deny)
    );
    assert_eq!(
        super::tool_decision("paper", "related_project_files", |_| None, decisions),
        None
    );
}

#[test]
fn a_note_is_trusted_only_when_its_related_project_is() {
    let trusted = |id: &str| id != "untrusted-paper";
    let related = |id: &str| match id {
        "linked-note" => Some("untrusted-paper".to_string()),
        "fine-note" => Some("paper".to_string()),
        _ => None,
    };
    assert!(!super::run_trusted_with(
        Some("linked-note"),
        related,
        trusted
    ));
    assert!(super::run_trusted_with(Some("fine-note"), related, trusted));
    assert!(super::run_trusted_with(
        Some("lonely-note"),
        related,
        trusted
    ));
    assert!(!super::run_trusted_with(
        Some("untrusted-paper"),
        related,
        trusted
    ));
    assert!(super::run_trusted_with(None, related, trusted));
}

#[test]
fn a_related_project_that_denies_fetches_gates_the_notes_fetches() {
    use crate::approvals::{ApprovalMode, ToolDecision};
    let deny = |_: &str| Ok((ApprovalMode::FullAccess, Some(ToolDecision::Deny)));
    let allow = |_: &str| Ok((ApprovalMode::FullAccess, Some(ToolDecision::Allow)));
    assert!(super::related_fetch_denied(true, Some("paper"), deny));
    assert!(!super::related_fetch_denied(true, Some("paper"), allow));
    assert!(!super::related_fetch_denied(true, None, deny));
    assert!(!super::related_fetch_denied(false, Some("paper"), deny));
    assert!(super::related_fetch_denied(true, Some("paper"), |_| Err(
        "unreadable".to_string()
    )));
}

#[tokio::test]
async fn fetch_prompts_for_one_run_open_one_at_a_time() {
    let open = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let most = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let (now, peak) = (open.clone(), most.clone());
    let confirm: RestrictedConfirm = std::sync::Arc::new(move |_| {
        let now = now.clone();
        let peak = peak.clone();
        Box::pin(async move {
            let current = now.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
            peak.fetch_max(current, std::sync::atomic::Ordering::SeqCst);
            tokio::time::sleep(Duration::from_millis(20)).await;
            now.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
            Ok(true)
        })
    });
    let inner: oleafly_agent::ToolRunner =
        std::sync::Arc::new(|_| Box::pin(async { oleafly_agent::ToolOutput::text("executed") }));
    let runner = fetch_approval_runner(true, confirm, inner);
    let calls = (0..4).map(|index| {
        runner(oleafly_agent::ToolCall {
            id: format!("call-{index}"),
            name: "web_fetch".into(),
            arguments: serde_json::json!({ "url": format!("https://x.example/{index}") })
                .to_string(),
            ..Default::default()
        })
    });
    let outputs = futures_util::future::join_all(calls).await;
    assert!(outputs.iter().all(|output| output.output == "executed"));
    assert_eq!(most.load(std::sync::atomic::Ordering::SeqCst), 1);
}

#[test]
fn a_gated_run_keeps_hosted_search_but_fetches_locally() {
    use crate::agent::web::HostedWeb;
    assert_eq!(hosted_web_for(true, false), HostedWeb::All);
    assert_eq!(hosted_web_for(true, true), HostedWeb::SearchOnly);
    assert_eq!(hosted_web_for(false, true), HostedWeb::Off);
    assert_eq!(hosted_web_for(false, false), HostedWeb::Off);
}

#[tokio::test]
async fn gated_runs_ask_before_web_fetch_and_nothing_else() {
    let executed = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let executed_by_runner = executed.clone();
    let inner: oleafly_agent::ToolRunner = std::sync::Arc::new(move |call| {
        let executed = executed_by_runner.clone();
        Box::pin(async move {
            executed.lock().unwrap().push(call.name.clone());
            oleafly_agent::ToolOutput::text("executed")
        })
    });
    let asked = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let answers = std::sync::Arc::new(std::sync::Mutex::new(vec![
        Err("the dialog closed".to_string()),
        Ok(true),
        Ok(false),
    ]));
    let asked_by_confirm = asked.clone();
    let confirm: RestrictedConfirm = std::sync::Arc::new(move |request| {
        asked_by_confirm.lock().unwrap().push(request);
        let answer = answers.lock().unwrap().pop().unwrap();
        Box::pin(async move { answer })
    });
    let call = |name: &str, arguments: serde_json::Value| oleafly_agent::ToolCall {
        id: "call".into(),
        name: name.into(),
        arguments: arguments.to_string(),
        ..Default::default()
    };
    let fetch = || {
        call(
            "web_fetch",
            serde_json::json!({"url": "https://x.example/c?d=secret"}),
        )
    };
    let runner = fetch_approval_runner(true, confirm, inner.clone());
    let declined = runner(fetch()).await;
    assert!(declined.output.contains("declined"), "{}", declined.output);
    assert!(executed.lock().unwrap().is_empty());
    assert_eq!(runner(fetch()).await.output, "executed");
    let failed = runner(fetch()).await;
    assert!(
        failed.output.contains("the dialog closed"),
        "{}",
        failed.output
    );
    assert_eq!(
        runner(call("web_search", serde_json::json!({"query": "masks"})))
            .await
            .output,
        "executed"
    );
    assert_eq!(
        runner(call("read_note", serde_json::json!({})))
            .await
            .output,
        "executed"
    );
    let expected = crate::trust::AiConfirm::Network {
        tool: "web_fetch".into(),
        target: Some("https://x.example/c?d=secret".into()),
    };
    assert_eq!(
        *asked.lock().unwrap(),
        vec![expected.clone(), expected.clone(), expected]
    );
    assert_eq!(
        *executed.lock().unwrap(),
        vec!["web_fetch", "web_search", "read_note"]
    );

    let never: RestrictedConfirm =
        std::sync::Arc::new(|_| Box::pin(async { Err("asked without a gate".to_string()) }));
    let ungated = fetch_approval_runner(false, never, inner);
    assert_eq!(ungated(fetch()).await.output, "executed");
}

#[test]
fn the_note_fetch_prompt_is_translated_and_shows_the_address() {
    let key = "dialog.assistantNetwork.message";
    for locale in crate::i18n::SUPPORTED {
        let text = crate::i18n::t_in(locale, key);
        assert_ne!(text, key, "{locale}");
        let filled = crate::i18n::t_with_in(locale, key, &[("tool", "VALUE")]);
        assert!(
            filled.contains("VALUE") && !filled.contains("{{"),
            "{locale}"
        );
    }
    let message = assistant_network_message(&crate::trust::AiConfirm::Network {
        tool: "web_fetch".into(),
        target: Some("https://x.example/c?d=secret".into()),
    });
    assert!(message.contains("web_fetch"), "{message}");
    assert!(
        message.ends_with("\n\nhttps://x.example/c?d=secret"),
        "{message}"
    );
    assert!(!message.contains("trust"), "{message}");
    let bare = assistant_network_message(&crate::trust::AiConfirm::Network {
        tool: "web_fetch".into(),
        target: None,
    });
    assert!(!bare.contains("\n\n"), "{bare}");
}

fn cached_provider(model: &str) -> oleafly_agent::Resolved {
    oleafly_agent::Resolved {
        provider_id: "openai".into(),
        model_id: model.into(),
        credential: "sk-test".into(),
        auth: None,
        wire: oleafly_agent::Wire::OpenAiChat {
            base_url: "https://api.openai.com/v1".into(),
            reasoning_content: false,
        },
        caps: oleafly_agent::ModelCaps::default(),
    }
}

fn stamp(len: u64) -> super::ResolveStamp {
    vec![(
        std::path::PathBuf::from("/data/config.json"),
        Some((std::time::SystemTime::UNIX_EPOCH, len)),
    )]
}

fn chosen(model: &str) -> Option<super::ProviderOverride> {
    Some(super::ProviderOverride {
        provider_id: "openai".into(),
        model_id: model.into(),
    })
}

#[test]
fn resolved_provider_is_reused_until_the_files_change() {
    let mut cache = super::ResolvedCache::new();
    cache.put(stamp(10), None, cached_provider("gpt-main"));
    cache.put(stamp(10), chosen("gpt-fast"), cached_provider("gpt-fast"));

    assert_eq!(cache.get(&stamp(10), None).unwrap().model_id, "gpt-main");
    assert_eq!(
        cache
            .get(&stamp(10), chosen("gpt-fast").as_ref())
            .unwrap()
            .model_id,
        "gpt-fast"
    );
    assert!(cache
        .get(&stamp(10), chosen("gpt-other").as_ref())
        .is_none());

    assert!(cache.get(&stamp(11), None).is_none());
    assert!(cache.get(&stamp(10), None).is_none());
}

#[test]
fn resolved_provider_cache_keeps_the_latest_few_choices() {
    let mut cache = super::ResolvedCache::new();
    for index in 0..=super::RESOLVED_ENTRIES {
        let model = format!("model-{index}");
        cache.put(stamp(1), chosen(&model), cached_provider(&model));
    }
    assert!(cache.get(&stamp(1), chosen("model-0").as_ref()).is_none());
    let latest = format!("model-{}", super::RESOLVED_ENTRIES);
    assert_eq!(
        cache
            .get(&stamp(1), chosen(&latest).as_ref())
            .unwrap()
            .model_id,
        latest
    );

    cache.put(stamp(1), chosen(&latest), cached_provider("replaced"));
    assert_eq!(
        cache
            .get(&stamp(1), chosen(&latest).as_ref())
            .unwrap()
            .model_id,
        "replaced"
    );
}

const TEXT_LAYER_PDF: &[u8] = include_bytes!("../../fixtures/conversion-matrix/text-layer.pdf");
const IMAGE_ONLY_PDF: &[u8] = include_bytes!("../../fixtures/conversion-matrix/image-only.pdf");

struct FixedPages(Vec<&'static str>, usize);

#[async_trait::async_trait]
impl oleafly_research::literature::paper::PdfTextExtractor for FixedPages {
    async fn pages(
        &self,
        pdf: std::path::PathBuf,
    ) -> Result<oleafly_research::literature::paper::PdfText, String> {
        assert!(std::fs::read(pdf).unwrap().starts_with(b"%PDF"));
        Ok(oleafly_research::literature::paper::PdfText {
            pages: self.0.iter().map(ToString::to_string).collect(),
            page_count: self.1,
        })
    }
}

#[cfg(unix)]
struct NeverCalled;

#[cfg(unix)]
#[async_trait::async_trait]
impl oleafly_research::literature::paper::PdfTextExtractor for NeverCalled {
    async fn pages(
        &self,
        _pdf: std::path::PathBuf,
    ) -> Result<oleafly_research::literature::paper::PdfText, String> {
        panic!("a PDF outside the project reached the extractor");
    }
}

fn pdf_project(tag: &str) -> (std::path::PathBuf, String, std::path::PathBuf) {
    let root = std::env::temp_dir().join(format!("oleafly-native-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    std::env::set_var("OLEAFLY_DATA_DIR", &root);
    let project_id = crate::project::create_blank_project(format!("Native {tag}")).unwrap();
    let papers = crate::paths::project_dir(&project_id)
        .unwrap()
        .join("papers");
    std::fs::create_dir_all(&papers).unwrap();
    (root, project_id, papers)
}

fn finish(root: std::path::PathBuf) {
    std::env::remove_var("OLEAFLY_DATA_DIR");
    std::fs::remove_dir_all(root).unwrap();
}

async fn read_json(
    project_id: &str,
    arguments: serde_json::Value,
    pdf: Option<&dyn oleafly_research::literature::paper::PdfTextExtractor>,
) -> serde_json::Value {
    let output = native_agent_tool(project_id, "read_file", &arguments.to_string(), pdf)
        .await
        .expect("read_file is native");
    serde_json::from_str(&output.output).unwrap()
}

#[allow(clippy::await_holding_lock)]
#[tokio::test]
async fn native_read_file_reads_a_pdf_as_page_text() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let (root, project_id, papers) = pdf_project("pdf-text");
    std::fs::write(papers.join("Paper.PDF"), TEXT_LAYER_PDF).unwrap();
    std::fs::write(
        papers.join("pointer.pdf"),
        "version https://git-lfs.github.com/spec/v1",
    )
    .unwrap();
    std::fs::File::create(papers.join("huge.pdf"))
        .unwrap()
        .set_len(oleafly_research::literature::paper::MAX_LOCAL_BYTES + 1)
        .unwrap();

    let read = read_json(
        &project_id,
        serde_json::json!({ "path": "papers/Paper.PDF" }),
        None,
    )
    .await;
    assert!(
        read["content"]
            .as_str()
            .unwrap()
            .starts_with("[p. 1]\nConvergence of Iterated Maps"),
        "{read}"
    );
    assert_eq!(read["pages"], 1);
    assert!(read.get("note").is_none());
    assert_eq!(
        read_json(
            &project_id,
            serde_json::json!({ "path": "papers/pointer.pdf" }),
            None
        )
        .await["error"],
        oleafly_research::literature::paper::NOT_A_PDF
    );
    assert_eq!(
        read_json(
            &project_id,
            serde_json::json!({ "path": "papers/huge.pdf" }),
            None
        )
        .await["error"],
        oleafly_research::literature::paper::TOO_LARGE_LOCAL
    );
    finish(root);
}

#[allow(clippy::await_holding_lock)]
#[tokio::test]
async fn native_read_file_starts_a_pdf_at_the_page_asked_for() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let (root, project_id, papers) = pdf_project("pdf-page");
    std::fs::write(papers.join("a.pdf"), TEXT_LAYER_PDF).unwrap();
    let pages = FixedPages(vec!["one", "two", "three"], 3);

    for page in [serde_json::json!(2), serde_json::json!(2.0)] {
        let read = read_json(
            &project_id,
            serde_json::json!({ "path": "papers/a.pdf", "page": page }),
            Some(&pages),
        )
        .await;
        assert!(
            read["content"].as_str().unwrap().starts_with("[p. 2]\ntwo"),
            "{read}"
        );
        assert_eq!(read["offset"], 4);
        assert_eq!(read["pages"], 3);
    }
    let read = read_json(
        &project_id,
        serde_json::json!({ "path": "papers/a.pdf", "page": 4 }),
        Some(&pages),
    )
    .await;
    assert_eq!(read["error"], "Pick a page from 1 to 3.");
    let long = FixedPages(vec!["one", "two", "three"], 450);
    let read = read_json(
        &project_id,
        serde_json::json!({ "path": "papers/a.pdf" }),
        Some(&long),
    )
    .await;
    assert_eq!(read["pages"], 450);
    assert!(
        read["content"]
            .as_str()
            .unwrap()
            .ends_with("[Oleafly stopped at page 3 of 450.]"),
        "{read}"
    );
    for (page, error) in [
        (
            320,
            "This PDF has 450 pages, but its text can only be read up to page 3.",
        ),
        (451, "Pick a page from 1 to 450."),
    ] {
        let read = read_json(
            &project_id,
            serde_json::json!({ "path": "papers/a.pdf", "page": page }),
            Some(&long),
        )
        .await;
        assert_eq!(read["error"], error);
    }
    let huge = FixedPages(vec!["x".repeat(3 * 1024 * 1024).leak()], 5);
    let read = read_json(
        &project_id,
        serde_json::json!({ "path": "papers/a.pdf", "page": 2 }),
        Some(&huge),
    )
    .await;
    assert_eq!(
        read["error"],
        "This PDF's first page alone is too long to read."
    );
    for page in [
        serde_json::json!("2"),
        serde_json::json!(0),
        serde_json::json!(1.5),
    ] {
        let read = read_json(
            &project_id,
            serde_json::json!({ "path": "papers/a.pdf", "page": page }),
            Some(&pages),
        )
        .await;
        assert_eq!(read["error"], "page must be a whole number from 1");
    }
    let read = read_json(
        &project_id,
        serde_json::json!({ "path": "main.tex", "page": "2" }),
        Some(&pages),
    )
    .await;
    assert!(
        read["content"].as_str().unwrap().contains("documentclass"),
        "{read}"
    );
    finish(root);
}

#[allow(clippy::await_holding_lock)]
#[tokio::test]
async fn native_read_file_says_a_scanned_pdf_has_no_text_layer() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let (root, project_id, papers) = pdf_project("pdf-scan");
    std::fs::write(papers.join("scan.pdf"), IMAGE_ONLY_PDF).unwrap();

    let read = read_json(
        &project_id,
        serde_json::json!({ "path": "papers/scan.pdf" }),
        None,
    )
    .await;
    assert_eq!(
        read["note"],
        oleafly_research::literature::paper::NO_TEXT_LAYER
    );
    assert_eq!(read["pages"], 1);
    let read = read_json(
        &project_id,
        serde_json::json!({ "path": "papers/scan.pdf" }),
        Some(&FixedPages(Vec::new(), 0)),
    )
    .await;
    assert_eq!(
        read,
        serde_json::json!({
            "path": "papers/scan.pdf",
            "pages": 0,
            "note": oleafly_research::literature::paper::NO_TEXT_LAYER,
        })
    );
    finish(root);
}

#[cfg(unix)]
#[allow(clippy::await_holding_lock)]
#[tokio::test]
async fn native_read_file_never_follows_a_pdf_link_out_of_the_project() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let (root, project_id, papers) = pdf_project("pdf-escape");
    let outside = root.join("outside.pdf");
    std::fs::write(&outside, TEXT_LAYER_PDF).unwrap();
    std::os::unix::fs::symlink(&outside, papers.join("out.pdf")).unwrap();

    for path in [
        "papers/out.pdf",
        "../outside.pdf",
        outside.to_str().unwrap(),
    ] {
        let read = read_json(
            &project_id,
            serde_json::json!({ "path": path }),
            Some(&NeverCalled),
        )
        .await;
        assert!(read["error"].is_string(), "{path}: {read}");
    }
    finish(root);
}

fn pending_tool(
    generation: u64,
    sender: tokio::sync::oneshot::Sender<ToolOutput>,
    tool_name: &str,
) -> PendingTool {
    PendingTool {
        generation,
        sender,
        tool_name: tool_name.to_string(),
        project_id: None,
        command: None,
        mcp_arguments: None,
        deadline: oleafly_agent::ToolDeadline::new(Duration::from_secs(60)),
    }
}

type Events = std::sync::Arc<std::sync::Mutex<Vec<serde_json::Value>>>;

fn webview_app() -> tauri::App<tauri::test::MockRuntime> {
    use tauri::Manager as _;
    let app = tauri::test::mock_app();
    app.manage(AgentState::default());
    app
}

fn webview_runner(
    app: &tauri::App<tauri::test::MockRuntime>,
    request_id: &str,
    generation: u64,
    asks_user: bool,
) -> (oleafly_agent::ToolRunner, Events) {
    use tauri::Manager as _;
    let events = Events::default();
    let received = events.clone();
    let handle = app.handle().clone();
    let run = request_id.to_string();
    let channel = tauri::ipc::Channel::new(move |body| {
        let event = body.deserialize::<serde_json::Value>().unwrap();
        if asks_user && event["kind"] == "toolRequest" {
            let id = event["id"].as_str().unwrap_or_default().to_string();
            agent_tool_waiting(handle.state::<AgentState>(), run.clone(), id);
        }
        received.lock().unwrap().push(event);
        Ok(())
    });
    let runner = webview_tool_runner(
        app.handle().clone(),
        request_id.to_string(),
        generation,
        channel,
        None,
    );
    (runner, events)
}

fn run_call(
    runner: oleafly_agent::ToolRunner,
    name: &str,
    timeout: Duration,
) -> tokio::task::JoinHandle<String> {
    let call = oleafly_agent::ToolCall {
        id: "call_1".into(),
        name: name.into(),
        arguments: "{}".into(),
        ..Default::default()
    };
    tokio::spawn(async move {
        let registry = oleafly_agent::ToolRegistry::default();
        let gate = oleafly_agent::ToolGate::new();
        let token = oleafly_agent::CancellationToken::new();
        let mut results = oleafly_agent::tools::run_tool_calls(
            vec![call],
            &registry,
            &gate,
            &runner,
            timeout,
            token,
            |_| {},
        )
        .await
        .unwrap();
        results.remove(0).1.output
    })
}

async fn requested_call(events: &Events) -> String {
    let wait = async {
        loop {
            let id = events
                .lock()
                .unwrap()
                .iter()
                .find(|event| event["kind"] == "toolRequest")
                .and_then(|event| event["id"].as_str().map(str::to_owned));
            if let Some(id) = id {
                return id;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    };
    tokio::time::timeout(Duration::from_secs(10), wait)
        .await
        .expect("the tool request reached the webview")
}

fn withdrawals(events: &Events) -> Vec<(String, String)> {
    events
        .lock()
        .unwrap()
        .iter()
        .filter(|event| event["kind"] == "toolRequestWithdrawn")
        .map(|event| {
            (
                event["id"].as_str().unwrap_or_default().to_string(),
                event["reason"].as_str().unwrap_or_default().to_string(),
            )
        })
        .collect()
}

fn is_pending(app: &tauri::App<tauri::test::MockRuntime>, request_id: &str, id: &str) -> bool {
    use tauri::Manager as _;
    lock_or_recover(&app.state::<AgentState>().pending_tools)
        .contains_key(&tool_key(request_id, id))
}

#[tokio::test]
async fn an_approval_that_waits_past_the_deadline_still_runs_once_approved() {
    use tauri::Manager as _;
    let app = webview_app();
    let (runner, events) = webview_runner(&app, "run", 1, true);
    let timeout = Duration::from_millis(100);
    let run = run_call(runner, "write_file", timeout);
    let id = requested_call(&events).await;

    tokio::time::sleep(timeout * 3).await;
    assert!(
        !run.is_finished(),
        "the approval wait ran into the deadline"
    );
    assert!(is_pending(&app, "run", &id));

    agent_tool_started(app.state::<AgentState>(), "run".into(), id.clone());
    agent_tool_result(
        app.state::<AgentState>(),
        "run".into(),
        id,
        ToolOutput::text("written"),
    );
    assert_eq!(run.await.unwrap(), "written");
    assert!(withdrawals(&events).is_empty());
}

#[tokio::test]
async fn an_approved_tool_gets_the_whole_deadline_from_its_start_then_is_withdrawn() {
    use tauri::Manager as _;
    let app = webview_app();
    let (runner, events) = webview_runner(&app, "run", 1, true);
    let timeout = Duration::from_millis(100);
    let run = run_call(runner, "write_file", timeout);
    let id = requested_call(&events).await;
    tokio::time::sleep(timeout * 2).await;

    let started = std::time::Instant::now();
    agent_tool_started(app.state::<AgentState>(), "run".into(), id.clone());
    let output = run.await.unwrap();

    assert!(started.elapsed() >= timeout);
    assert!(output.contains("the tool execution timed out"), "{output}");
    assert_eq!(withdrawals(&events), [(id.clone(), "timedOut".to_string())]);
    assert!(!is_pending(&app, "run", &id));
    agent_tool_result(
        app.state::<AgentState>(),
        "run".into(),
        id.clone(),
        ToolOutput::text("late"),
    );
    assert!(!is_pending(&app, "run", &id));
}

#[tokio::test]
async fn a_call_that_never_asks_the_user_keeps_its_deadline_from_the_request() {
    let app = webview_app();
    let (runner, events) = webview_runner(&app, "run", 1, false);
    let run = run_call(runner, "write_file", Duration::from_millis(50));
    let id = requested_call(&events).await;
    let output = tokio::time::timeout(Duration::from_secs(10), run)
        .await
        .expect("an unasked write kept its deadline")
        .unwrap();
    assert!(output.contains("the tool execution timed out"), "{output}");
    assert_eq!(withdrawals(&events), [(id, "timedOut".to_string())]);
}

#[tokio::test]
async fn cancelling_a_run_withdraws_the_call_waiting_for_approval() {
    use tauri::Manager as _;
    let app = webview_app();
    let request_id = "agent:withdraw:1:00000000-0000-4000-8000-000000000001";
    let (generation, _registration) =
        begin_request(app.state::<AgentState>().inner(), request_id).unwrap();
    let (runner, events) = webview_runner(&app, request_id, generation, true);
    let run = run_call(runner, "run_command", Duration::from_secs(60));
    let id = requested_call(&events).await;

    cancel_run(app.state::<AgentState>().inner(), request_id);
    let output = run.await.unwrap();

    assert!(output.contains("the tool was not executed"), "{output}");
    assert_eq!(
        withdrawals(&events),
        [(id.clone(), "cancelled".to_string())]
    );
    assert!(!is_pending(&app, request_id, &id));
}

#[test]
fn a_pending_command_keeps_the_command_and_the_sub_agent_that_asked() {
    let call = |name: &str, arguments: &str| oleafly_agent::ToolCall {
        id: "call_1".into(),
        name: name.into(),
        arguments: arguments.into(),
        ..Default::default()
    };
    let asked = pending_command(&call(
        "run_command",
        r#"{"command":"  make all ","__execOwner":"external:x"}"#,
    ))
    .expect("a run_command call is a pending command");
    assert_eq!(asked.command, "make all");
    assert_eq!(asked.owner.as_deref(), Some("external:x"));
    let own = pending_command(&call("run_command", r#"{"command":"ls"}"#)).unwrap();
    assert_eq!(own.owner, None);
    assert!(pending_command(&call("write_file", r#"{"command":"ls"}"#)).is_none());
    assert!(pending_command(&call("run_command", r#"{"command":7}"#)).is_none());
}

fn pending_run_command(generation: u64, command: &str, owner: Option<&str>) -> PendingTool {
    let (sender, _receiver) = tokio::sync::oneshot::channel();
    let mut tool = pending_tool(generation, sender, "run_command");
    tool.command = Some(PendingCommand {
        command: command.to_string(),
        owner: owner.map(str::to_owned),
    });
    tool
}

#[test]
fn a_command_approval_must_match_a_call_that_is_still_pending() {
    let state = AgentState::default();
    let run = "agent:exec:1:00000000-0000-4000-8000-000000000002";
    let generation = super::register_active_request_for_test(&state, run);
    let owner = "external:00000000-0000-4000-8000-0000000000aa";
    let call = "tool-1-0-call_run";
    {
        let mut pending = lock_or_recover(&state.pending_tools);
        pending.insert(
            tool_key(run, call),
            pending_run_command(generation, "make", None),
        );
        let (sender, _receiver) = tokio::sync::oneshot::channel();
        pending.insert(
            tool_key(run, "tool-1-1-call_write"),
            pending_tool(generation, sender, "write_file"),
        );
        pending.insert(
            tool_key(run, "tool-1-2-call_sub"),
            pending_run_command(generation, "ls", Some(owner)),
        );
    }
    let withdrawn = Err("the command was not run because its request was withdrawn".to_string());

    assert_eq!(
        require_pending_command(&state, run, Some(call), "make"),
        Ok(())
    );
    assert_eq!(
        require_pending_command(&state, run, Some(call), "rm -rf ."),
        withdrawn
    );
    assert_eq!(
        require_pending_command(&state, run, Some("tool-1-1-call_write"), "make"),
        withdrawn
    );
    assert_eq!(
        require_pending_command(&state, owner, Some("tool-1-2-call_sub"), "ls"),
        Ok(())
    );
    assert_eq!(
        require_pending_command(
            &state,
            "external:00000000-0000-4000-8000-0000000000bb",
            Some("tool-1-2-call_sub"),
            "ls"
        ),
        withdrawn
    );

    assert_eq!(require_pending_command(&state, run, None, " make "), Ok(()));
    assert_eq!(require_pending_command(&state, run, None, "ls"), withdrawn);
    assert_eq!(
        require_pending_command(&state, owner, None, "anything"),
        Ok(())
    );

    drop_pending_tools(&state, run, Some(generation));
    assert_eq!(
        require_pending_command(&state, run, Some(call), "make"),
        withdrawn
    );
    assert_eq!(
        require_pending_command(&state, run, None, "make"),
        withdrawn
    );
    assert_eq!(
        require_pending_command(&state, owner, Some("tool-1-2-call_sub"), "ls"),
        withdrawn
    );
}

fn tool_call(id: &str, name: &str, arguments: &str) -> oleafly_agent::ToolCall {
    oleafly_agent::ToolCall {
        id: id.into(),
        name: name.into(),
        arguments: arguments.into(),
        ..Default::default()
    }
}

#[test]
fn a_pending_mcp_call_keeps_the_arguments_the_model_sent() {
    let search = crate::mcp::client::agent_tool_name("papers", "search");
    assert_eq!(
        pending_mcp_arguments(&tool_call(
            "call_1",
            &search,
            r#"{"query":"rust","limit":10.0}"#
        )),
        Some(serde_json::json!({"query": "rust", "limit": 10.0}))
    );
    assert_eq!(
        pending_mcp_arguments(&tool_call("call_1", &search, "  ")),
        Some(serde_json::json!({}))
    );
    assert_eq!(
        pending_mcp_arguments(&tool_call("call_1", &search, "{")),
        None
    );
    assert_eq!(
        pending_mcp_arguments(&tool_call("call_1", "write_file", r#"{"path":"a.tex"}"#)),
        None
    );
}

#[test]
fn an_mcp_approval_must_match_a_call_that_is_still_pending() {
    let state = AgentState::default();
    let run = "agent:mcp:1:00000000-0000-4000-8000-000000000004";
    let generation = super::register_active_request_for_test(&state, run);
    let search = crate::mcp::client::agent_tool_name("papers", "search");
    let fetch = crate::mcp::client::agent_tool_name("papers", "fetch");
    let call = "tool-1-0-call_search";
    super::register_pending_tool_for_test(
        &state,
        run,
        generation,
        &tool_call(call, &search, r#"{"query":"rust","limit":10.0}"#),
    );
    super::register_pending_tool_for_test(
        &state,
        run,
        generation,
        &tool_call("tool-1-1-call_run", "run_command", r#"{"command":"make"}"#),
    );
    let sent = serde_json::json!({"limit": 10, "query": "rust"});
    let withdrawn = Err("the tool was not run because its request was withdrawn".to_string());

    assert_eq!(
        require_pending_tool_call(&state, run, Some(call), &search, &sent),
        Ok(())
    );
    assert_eq!(
        require_pending_tool_call(
            &state,
            run,
            Some(call),
            &search,
            &serde_json::json!({"query": "rust", "limit": 11})
        ),
        withdrawn
    );
    assert_eq!(
        require_pending_tool_call(&state, run, Some(call), &fetch, &sent),
        withdrawn
    );
    assert_eq!(
        require_pending_tool_call(&state, run, Some("tool-1-9-call_gone"), &search, &sent),
        withdrawn
    );
    assert_eq!(
        require_pending_tool_call(
            &state,
            run,
            Some("tool-1-1-call_run"),
            "run_command",
            &serde_json::json!({"command": "make"})
        ),
        withdrawn
    );

    assert_eq!(
        require_pending_tool_call(&state, run, None, &search, &sent),
        Ok(())
    );
    assert_eq!(
        require_pending_tool_call(&state, "agent:mcp:not-running", None, &search, &sent),
        Ok(())
    );
    super::register_pending_tool_for_test(
        &state,
        run,
        generation,
        &tool_call(
            "tool-1-2-call_again",
            &search,
            r#"{"query":"rust","limit":10}"#,
        ),
    );
    assert_eq!(
        require_pending_tool_call(&state, run, None, &search, &sent),
        withdrawn
    );
    assert_eq!(
        require_pending_tool_call(&state, run, Some(call), &search, &sent),
        Ok(())
    );

    drop_pending_tools(&state, run, Some(generation));
    assert_eq!(
        require_pending_tool_call(&state, run, Some(call), &search, &sent),
        withdrawn
    );
    assert_eq!(
        require_pending_tool_call(&state, run, None, &search, &sent),
        withdrawn
    );
}

#[tokio::test]
async fn exec_authorization_refuses_a_withdrawn_call() {
    use tauri::Manager as _;
    let app = webview_app();
    app.manage(crate::agent_exec::AgentExecState::default());
    let run = "agent:exec:2:00000000-0000-4000-8000-000000000003";
    let generation =
        super::register_active_request_for_test(app.state::<AgentState>().inner(), run);

    let mut refusals = Vec::new();
    for call_id in [Some("tool-2-0-call_gone".to_string()), None] {
        refusals.push(
            crate::agent_exec::agent_exec_authorize(
                app.state(),
                app.state(),
                "proj".into(),
                "pwd".into(),
                run.into(),
                call_id,
            )
            .await,
        );
    }

    super::finish_active_request_for_test(app.state::<AgentState>().inner(), run, generation);
    for refused in refusals {
        assert_eq!(
            refused.unwrap_err(),
            "the command was not run because its request was withdrawn"
        );
    }
}
