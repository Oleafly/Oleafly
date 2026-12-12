use super::*;
use crate::acp::tests::check_runtime;
use std::path::Path;

const MINUTE: u64 = 60 * 1000;
const NOW: u64 = 100 * 24 * 60 * MINUTE;

#[test]
fn a_list_is_fresh_for_half_an_hour_and_served_stale_for_a_day() {
    assert_eq!(plan(Some(NOW - 29 * MINUTE), None, NOW, false), Plan::Serve);
    assert_eq!(
        plan(Some(NOW - 31 * MINUTE), None, NOW, false),
        Plan::ServeAndRefresh
    );
    assert_eq!(
        plan(Some(NOW - 23 * 60 * MINUTE), None, NOW, false),
        Plan::ServeAndRefresh
    );
    assert_eq!(
        plan(Some(NOW - 25 * 60 * MINUTE), None, NOW, false),
        Plan::Wait
    );
    assert_eq!(plan(None, None, NOW, false), Plan::Wait);
}

#[test]
fn a_failure_is_replayed_for_thirty_seconds_unless_the_user_retries() {
    let failed = Some(NOW - 10_000);
    assert_eq!(plan(None, failed, NOW, false), Plan::Serve);
    assert_eq!(
        plan(Some(NOW - 2 * MINUTE), failed, NOW, false),
        Plan::Serve
    );
    assert_eq!(plan(None, Some(NOW - 31_000), NOW, false), Plan::Wait);
    assert_eq!(plan(None, failed, NOW, true), Plan::Wait);
}

#[test]
fn a_retry_reuses_a_list_younger_than_a_minute() {
    assert_eq!(plan(Some(NOW - 59_000), None, NOW, true), Plan::Serve);
    assert_eq!(plan(Some(NOW - 61_000), None, NOW, true), Plan::Wait);
}

fn launches(root: &Path) -> usize {
    std::fs::read_to_string(root.join("launches.log"))
        .map(|text| text.lines().count())
        .unwrap_or(0)
}

fn methods(root: &Path) -> Vec<String> {
    std::fs::read_to_string(root.join("requests.jsonl"))
        .unwrap_or_default()
        .lines()
        .map(|line| serde_json::from_str::<serde_json::Value>(line).unwrap())
        .filter_map(|request| request["method"].as_str().map(str::to_owned))
        .collect()
}

#[tokio::test]
async fn the_list_comes_from_a_throwaway_session_and_is_kept_for_the_next_launch() {
    let (temp, runtime) = check_runtime(&[
        "--claude-options",
        "--record-requests",
        "--record-launch-count",
    ]);
    let (first, second) = tokio::join!(
        runtime.refresh_models("fixture-agent", false),
        runtime.refresh_models("fixture-agent", false)
    );
    let first = first.unwrap();
    assert_eq!(first, second.unwrap());
    assert_eq!(launches(temp.path()), 1);
    assert_eq!(first.agent_id, "fixture-agent");
    assert_eq!(first.error, None);
    let models: Vec<_> = first
        .models
        .iter()
        .map(|model| model.model_id.as_str())
        .collect();
    assert_eq!(models, ["opus", "sonnet"]);
    assert!(first.options.iter().any(|option| option.id == "effort"));
    assert!(first.checked_at.is_some());
    assert!(!methods(temp.path())
        .iter()
        .any(|method| method == "authenticate"));
    let forced = runtime.refresh_models("fixture-agent", true).await.unwrap();
    assert_eq!(forced, first);
    assert_eq!(launches(temp.path()), 1);
    let reopened = AcpRuntime::new(temp.path().join("acp")).unwrap();
    let kept = reopened
        .refresh_models("fixture-agent", false)
        .await
        .unwrap();
    assert_eq!(kept, first);
    assert_eq!(launches(temp.path()), 1);
    let runtime_info = reopened
        .store
        .agent_runtime("fixture-agent")
        .unwrap()
        .unwrap();
    assert_eq!(runtime_info.models.unwrap().len(), 2);
}

#[tokio::test]
async fn an_agent_that_needs_a_sign_in_is_reported_without_signing_in() {
    let (temp, runtime) = check_runtime(&[
        "--require-login",
        "--record-requests",
        "--record-launch-count",
    ]);
    let failed = runtime
        .refresh_models("fixture-agent", false)
        .await
        .unwrap();
    assert!(crate::acp::failures::is_code(
        failed.error.as_deref().unwrap(),
        SIGN_IN
    ));
    assert!(failed.models.is_empty() && failed.checked_at.is_none());
    assert!(!methods(temp.path())
        .iter()
        .any(|method| method == "authenticate"));
    let replayed = runtime
        .refresh_models("fixture-agent", false)
        .await
        .unwrap();
    assert_eq!(replayed, failed);
    assert_eq!(launches(temp.path()), 1);
    runtime.refresh_models("fixture-agent", true).await.unwrap();
    assert_eq!(launches(temp.path()), 2);
}

#[tokio::test]
async fn an_unknown_agent_is_an_error() {
    let (_temp, runtime) = check_runtime(&[]);
    assert!(runtime
        .refresh_models("no-such-agent", false)
        .await
        .is_err());
}
