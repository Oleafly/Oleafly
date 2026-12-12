use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use oleafly_agent::{AgentEvent, AwaitingApproval, CancellationToken, RunClock};
use tauri::Manager;

use super::subagents::RunContext;

pub(super) struct AcpChild {
    runtime: Arc<crate::acp::AcpRuntime>,
    app: tauri::AppHandle,
    project_id: String,
    project_path: std::path::PathBuf,
    parent_session_id: String,
    owner: String,
    pub agent_id: String,
    pub model_id: Option<String>,
    session_id: Mutex<Option<String>>,
    bridge: Mutex<Option<crate::research_mcp::ScopedResearchMcp>>,
    parent_clock: Option<RunClock>,
}

impl AcpChild {
    pub fn new(
        ctx: &RunContext,
        agent_id: String,
        model_id: Option<String>,
        owner: String,
    ) -> Result<Self, String> {
        let app = ctx
            .app
            .as_ref()
            .ok_or("The native agent runtime is unavailable.")?
            .clone();
        let runtime = app
            .try_state::<Arc<crate::acp::AcpRuntime>>()
            .ok_or("The ACP runtime is unavailable.")?
            .inner()
            .clone();
        let project_path = crate::paths::project_dir(&ctx.project_id)?
            .canonicalize()
            .map_err(|_| "The research project is no longer available.")?;
        Ok(Self {
            runtime,
            app,
            project_id: ctx.project_id.clone(),
            project_path,
            parent_session_id: ctx.session_id.clone(),
            owner,
            agent_id,
            model_id,
            session_id: Mutex::new(None),
            bridge: Mutex::new(None),
            parent_clock: RunClock::current(),
        })
    }

    pub fn session_id(&self) -> Option<String> {
        super::lock_or_recover(&self.session_id).clone()
    }

    pub fn selected_model(&self) -> Option<String> {
        self.session_id()
            .and_then(|id| self.runtime.record(&id).ok())
            .and_then(|record| record.controls.model_id)
            .or_else(|| self.model_id.clone())
    }

    async fn connect(&self) -> Result<String, String> {
        let bridge = crate::acp::admit_agent_bridge(
            &self.project_id,
            crate::research_mcp::start(
                self.app.clone(),
                self.project_id.clone(),
                Some(self.project_path.clone()),
            ),
        )
        .await?;
        let servers = vec![bridge.mcp_server()];
        *super::lock_or_recover(&self.bridge) = Some(bridge);
        let existing = self.session_id();
        let snapshot = if let Some(id) = existing {
            self.runtime
                .reconnect_with_mcp(&id, Some(self.owner.clone()), servers)
                .await?
        } else {
            self.runtime
                .start_with_mcp(
                    crate::acp::StartSession {
                        project_id: self.project_id.clone(),
                        project_path: self.project_path.clone(),
                        agent_id: self.agent_id.clone(),
                        parent_session_id: Some(self.parent_session_id.clone()),
                        task_id: None,
                        owner: Some(self.owner.clone()),
                        allowed_paths: None,
                        task_commands: None,
                        surface: None,
                        slot: None,
                    },
                    servers,
                )
                .await?
        };
        *super::lock_or_recover(&self.session_id) = Some(snapshot.session.id.clone());
        self.runtime
            .set_permission_delegate(
                &snapshot.session.id,
                crate::acp::PermissionDelegate::ParentChat,
            )
            .await?;
        if let Some(model) = &self.model_id {
            let choice = self
                .runtime
                .select_model_if_offered(&snapshot.session.id, model)
                .await?;
            asked_model_offered(choice, &self.agent_id, model)?;
        }
        Ok(snapshot.session.id)
    }

    async fn ready_session(&self) -> Result<String, String> {
        if super::lock_or_recover(&self.bridge).is_some() {
            if let Some(id) = self.session_id() {
                return Ok(id);
            }
        }
        self.connect().await
    }

    pub async fn run(
        &self,
        prompt: String,
        token: &CancellationToken,
        sink: &super::subagents::ActivitySink,
        id: &str,
        label: &str,
    ) -> Result<String, String> {
        let result = tokio::select! {
            biased;
            _ = token.cancelled() => Err("The agent was interrupted.".into()),
            result = self.run_connected(prompt, sink, id, label) => result,
        };
        if result.is_err() || token.is_cancelled() {
            self.close().await;
        }
        result.map_err(|error| crate::app_error::english_error(&error))
    }

    async fn run_connected(
        &self,
        prompt: String,
        sink: &super::subagents::ActivitySink,
        id: &str,
        label: &str,
    ) -> Result<String, String> {
        let session_id = self.ready_session().await?;
        let _ = sink.send(self.activity(id, label, "started", None));
        let before = self
            .runtime
            .snapshot(&session_id)
            .await?
            .session
            .last_sequence;
        let rules = crate::paths::oleafly_root().ok();
        relay_turn(
            &self.runtime,
            &session_id,
            self.runtime.prompt(&session_id, prompt, Vec::new()),
            rules.as_deref(),
            &self.project_id,
            self.parent_clock.clone(),
            |state, detail| {
                let _ = sink.send(self.activity(id, label, state, detail));
            },
        )
        .await?;
        completed_turn_output(&self.runtime, &session_id, before)
    }

    fn activity(&self, id: &str, label: &str, state: &str, detail: Option<String>) -> AgentEvent {
        AgentEvent::SubagentUpdate {
            id: id.into(),
            label: label.into(),
            state: state.into(),
            detail,
            runtime: Some("acp".into()),
            session_id: self.session_id(),
            provider_id: None,
            model_id: self.selected_model(),
            agent_id: Some(self.agent_id.clone()),
        }
    }

    pub async fn close(&self) {
        self.runtime.close_owner(&self.owner).await;
        let bridge = super::lock_or_recover(&self.bridge).take();
        if let Some(bridge) = bridge {
            bridge.shutdown().await;
        }
    }
}

fn event_activity(event: &crate::acp::AcpEvent) -> Option<(&'static str, Option<String>)> {
    Some(match event.kind.as_str() {
        "agent_message_chunk" => (
            "thinking",
            event_text(&event.data).map(|text| super::subagents::bounded_output(text, 240)),
        ),
        "agent_thought_chunk" => ("thinking", None),
        "tool_call" | "tool_call_update" => {
            ("tool", event.data["title"].as_str().map(str::to_owned))
        }
        "permission" => ("permission", Some(permission_detail(&event.data))),
        "permission_resolved" => ("tool", Some(resolved_detail(&event.data))),
        _ => return None,
    })
}

fn asked_model_offered(
    choice: crate::acp::ModelChoice,
    agent_id: &str,
    model: &str,
) -> Result<(), String> {
    if choice == crate::acp::ModelChoice::NotOffered {
        return Err(format!(
            "The {agent_id} agent does not offer the model {}. Leave modelId out to use its own model, or choose one it offers.",
            model.trim()
        ));
    }
    Ok(())
}

fn refused_by_rule_detail(tool: &str) -> String {
    crate::i18n::t_with("approvals.helperRefused", &[("tool", tool)])
}

fn rules_answer(
    root: &std::path::Path,
    project_id: &str,
    request: &crate::acp::PermissionRequest,
) -> Option<(Option<String>, Option<&'static str>)> {
    let option = |kind: &str| {
        request
            .options
            .iter()
            .find(|option| option.kind == kind)
            .map(|option| option.option_id.clone())
    };
    if let Some(tool) =
        crate::approvals::acp_request_denied_by(root, project_id, request.kind.as_deref())
    {
        return Some((option("reject_once"), Some(tool)));
    }
    if crate::approvals::helper_request_auto_approved(root, project_id, request.kind.as_deref()) {
        return option("allow_once").map(|allow| (Some(allow), None));
    }
    None
}

async fn answer_pending_by_rules(
    runtime: &crate::acp::AcpRuntime,
    session_id: &str,
    root: Option<&std::path::Path>,
    project_id: &str,
) -> Vec<&'static str> {
    let (Some(root), Ok(snapshot)) = (root, runtime.snapshot(session_id).await) else {
        return Vec::new();
    };
    let mut refused = Vec::new();
    for request in snapshot.permissions {
        let Some((option, denied_by)) = rules_answer(root, project_id, &request) else {
            continue;
        };
        if runtime
            .resolve_delegated_permission(session_id, &request.id, option)
            .await
            .is_ok()
        {
            refused.extend(denied_by);
        }
    }
    refused
}

async fn relay_turn<T>(
    runtime: &crate::acp::AcpRuntime,
    session_id: &str,
    turn: impl std::future::Future<Output = Result<T, String>>,
    rules: Option<&std::path::Path>,
    project_id: &str,
    parent: Option<RunClock>,
    report: impl Fn(&'static str, Option<String>),
) -> Result<T, String> {
    let mut events = runtime.subscribe();
    tokio::pin!(turn);
    let mut waiting = WaitingPermissions::new(parent);
    loop {
        let event = tokio::select! {
            result = &mut turn => return result,
            event = events.recv() => match event {
                Ok(event) if event.session_id == session_id => Some(event),
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => None,
                _ => continue,
            },
        };
        let kind = event.as_ref().map(|event| event.kind.as_str());
        let refused = if matches!(kind, None | Some("permission")) {
            answer_pending_by_rules(runtime, session_id, rules, project_id).await
        } else {
            Vec::new()
        };
        if matches!(kind, None | Some("permission" | "permission_resolved")) {
            waiting.track(waiting_permissions(runtime, session_id).await);
        }
        if let Some((state, detail)) = event.as_ref().and_then(event_activity) {
            report(state, detail);
        }
        for tool in refused {
            report("tool", Some(refused_by_rule_detail(tool)));
        }
    }
}

async fn waiting_permissions(
    runtime: &crate::acp::AcpRuntime,
    session_id: &str,
) -> HashSet<String> {
    runtime
        .snapshot(session_id)
        .await
        .map(|snapshot| {
            snapshot
                .permissions
                .into_iter()
                .map(|request| request.id)
                .collect()
        })
        .unwrap_or_default()
}

struct WaitingPermissions {
    parent: Option<RunClock>,
    held: HashMap<String, AwaitingApproval>,
}

impl WaitingPermissions {
    fn new(parent: Option<RunClock>) -> Self {
        Self {
            parent,
            held: HashMap::new(),
        }
    }

    fn track(&mut self, waiting: HashSet<String>) {
        let Self { parent, held } = self;
        held.retain(|id, _| waiting.contains(id));
        for id in waiting {
            held.entry(id)
                .or_insert_with(|| AwaitingApproval::new(parent.clone()));
        }
    }
}

fn event_text(data: &serde_json::Value) -> Option<&str> {
    data["text"]
        .as_str()
        .or_else(|| data["content"]["text"].as_str())
}

fn permission_detail(data: &serde_json::Value) -> String {
    let title = data["title"]
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("Allow this agent action?");
    super::subagents::bounded_output(&format!("Waiting for permission: {title}"), 240)
}

fn resolved_detail(data: &serde_json::Value) -> String {
    match data["outcome"].as_str() {
        Some("selected") => "Permission granted".into(),
        _ => "Permission declined".into(),
    }
}

fn completed_turn_output(
    runtime: &crate::acp::AcpRuntime,
    session_id: &str,
    before: u64,
) -> Result<String, String> {
    let mut cursor = before;
    let mut output = String::new();
    let mut stop_reason = None;
    loop {
        let page = runtime.events(session_id, cursor, 500)?;
        for event in page.events {
            cursor = cursor.max(event.sequence);
            match event.kind.as_str() {
                "agent_message_chunk" => {
                    if let Some(text) = event_text(&event.data) {
                        output.push_str(text);
                    }
                }
                "turn_complete" => {
                    stop_reason = event.data["stopReason"].as_str().map(str::to_owned);
                }
                _ => {}
            }
        }
        if !page.has_more {
            break;
        }
    }
    if stop_reason.as_deref() != Some("end_turn") {
        let reason = super::subagents::bounded_output(
            stop_reason.as_deref().unwrap_or("no completion event"),
            80,
        );
        return Err(format!(
            "The agent stopped before completing this turn ({reason})."
        ));
    }
    Ok(output)
}

impl Drop for AcpChild {
    fn drop(&mut self) {
        let runtime = self.runtime.clone();
        let owner = self.owner.clone();
        let bridge = self
            .bridge
            .get_mut()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        tauri::async_runtime::spawn(async move {
            runtime.close_owner(&owner).await;
            if let Some(bridge) = bridge {
                bridge.shutdown().await;
            }
        });
    }
}

#[cfg(test)]
mod tests;
