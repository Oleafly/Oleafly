use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use futures_util::future::AbortHandle;
#[cfg(test)]
use futures_util::future::Abortable;
use oleafly_agent::{
    AgentEvent, CompletionRequest, CompletionResponse, ProviderConfig, RunConfig, ToolOutput,
};
use tauri::{Manager, State};

use crate::config::{AppConfig, ModelProbe, ProbeVerdict};

mod acp_usage;
mod child_acp;
pub mod limits;
mod registry;
mod subagents;
pub mod task_runtime;
pub mod usage;
pub mod web;
use registry::{acquire_request_slot, cancel_request, run_registered};
#[cfg(test)]
use registry::{begin_request, finish_request};
pub use subagents::SubagentManager;

const MAX_EARLY_CANCELLATIONS: usize = 256;
const MAX_RETIRED_SESSIONS: usize = 64;
const MAX_RUN_STEPS: u32 = 50;
const MAX_RUN_RETRIES: u32 = 4;
const MIN_RETRY_BASE_MS: u64 = 100;
const MAX_RETRY_BASE_MS: u64 = 10_000;
const MAX_CONCURRENT_AGENT_REQUESTS: usize = 8;

fn lock_or_recover<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

struct ActiveRequest {
    generation: u64,
    handle: AbortHandle,
}

struct PendingTool {
    generation: u64,
    sender: tokio::sync::oneshot::Sender<ToolOutput>,
    tool_name: String,
    project_id: Option<String>,
    command: Option<PendingCommand>,
    mcp_arguments: Option<serde_json::Value>,
    deadline: oleafly_agent::ToolDeadline,
}

struct PendingCommand {
    command: String,
    owner: Option<String>,
}

struct RunResource<T> {
    generation: u64,
    value: T,
}

#[derive(Clone)]
pub(crate) struct RunSteer {
    pub handle: oleafly_agent::SteerHandle,
    pub media: Option<std::sync::Arc<crate::attachments::resolve::RunMediaContext>>,
    pub web: Option<std::sync::Arc<oleafly_agent::tools::web::WebToolContext>>,
}

#[derive(Default)]
struct RequestRegistry {
    active: HashMap<String, ActiveRequest>,
    early_cancellations: VecDeque<String>,
    next_generation: u64,
    window_sessions: HashMap<String, String>,
    retired_sessions: VecDeque<String>,
    paused_for_update: bool,
}

pub struct AgentState {
    client: Mutex<Option<reqwest::Client>>,
    requests: Mutex<RequestRegistry>,
    pending_tools: Mutex<HashMap<String, PendingTool>>,
    request_slots: std::sync::Arc<tokio::sync::Semaphore>,
    steer_senders: Mutex<HashMap<String, RunResource<RunSteer>>>,
    run_tokens: Mutex<HashMap<String, RunResource<oleafly_agent::CancellationToken>>>,
    run_projects: Mutex<HashMap<String, RunResource<Option<String>>>>,
    run_tools: Mutex<HashMap<String, RunResource<HashSet<String>>>>,
    subagent_managers: Mutex<HashMap<String, RunResource<std::sync::Arc<SubagentManager>>>>,
}

impl Default for AgentState {
    fn default() -> Self {
        Self {
            client: Mutex::new(None),
            requests: Mutex::new(RequestRegistry::default()),
            pending_tools: Mutex::new(HashMap::new()),
            request_slots: std::sync::Arc::new(tokio::sync::Semaphore::new(
                MAX_CONCURRENT_AGENT_REQUESTS,
            )),
            steer_senders: Mutex::new(HashMap::new()),
            run_tokens: Mutex::new(HashMap::new()),
            run_projects: Mutex::new(HashMap::new()),
            run_tools: Mutex::new(HashMap::new()),
            subagent_managers: Mutex::new(HashMap::new()),
        }
    }
}

impl AgentState {
    pub(crate) fn client(&self) -> Result<reqwest::Client, String> {
        let mut slot = lock_or_recover(&self.client);
        if let Some(client) = slot.as_ref() {
            return Ok(client.clone());
        }
        let client = oleafly_agent::build_client().map_err(tagged)?;
        *slot = Some(client.clone());
        Ok(client)
    }
}

fn active_generation(state: &AgentState, request_id: &str) -> Option<u64> {
    lock_or_recover(&state.requests)
        .active
        .get(request_id)
        .map(|request| request.generation)
}

pub(crate) fn request_is_active(state: &AgentState, request_id: &str) -> bool {
    active_generation(state, request_id).is_some()
}

pub(crate) fn request_owns_project(state: &AgentState, request_id: &str, project_id: &str) -> bool {
    let generation = active_generation(state, request_id);
    let projects = lock_or_recover(&state.run_projects);
    generation.is_some_and(|generation| {
        projects.get(request_id).is_some_and(|project| {
            project.generation == generation && project.value.as_deref() == Some(project_id)
        })
    })
}

#[cfg(test)]
pub(crate) fn request_allows_tool(
    state: &AgentState,
    request_id: &str,
    project_id: &str,
    tool_name: &str,
) -> bool {
    request_tool_generation(state, request_id, project_id, tool_name).is_some()
}

pub(crate) fn request_tool_generation(
    state: &AgentState,
    request_id: &str,
    project_id: &str,
    tool_name: &str,
) -> Option<u64> {
    active_generation(state, request_id).filter(|generation| {
        let owns_project = lock_or_recover(&state.run_projects)
            .get(request_id)
            .is_some_and(|project| {
                project.generation == *generation && project.value.as_deref() == Some(project_id)
            });
        owns_project
            && lock_or_recover(&state.run_tools)
                .get(request_id)
                .is_some_and(|tools| {
                    tools.generation == *generation && tools.value.contains(tool_name)
                })
    })
}

#[cfg(test)]
pub(crate) fn register_active_request_for_test(state: &AgentState, request_id: &str) -> u64 {
    begin_request(state, request_id)
        .expect("test request must register")
        .0
}

#[cfg(test)]
pub(crate) fn register_run_project_for_test(
    state: &AgentState,
    request_id: &str,
    generation: u64,
    project_id: &str,
) {
    lock_or_recover(&state.run_projects).insert(
        request_id.to_string(),
        RunResource {
            generation,
            value: Some(project_id.to_string()),
        },
    );
}

#[cfg(test)]
pub(crate) fn register_run_tools_for_test(
    state: &AgentState,
    request_id: &str,
    generation: u64,
    tools: impl IntoIterator<Item = String>,
) {
    lock_or_recover(&state.run_tools).insert(
        request_id.to_string(),
        RunResource {
            generation,
            value: tools.into_iter().collect(),
        },
    );
}

#[cfg(test)]
pub(crate) fn finish_active_request_for_test(
    state: &AgentState,
    request_id: &str,
    generation: u64,
) {
    remove_run_resource(&state.run_projects, request_id, generation);
    remove_run_resource(&state.run_tools, request_id, generation);
    finish_request(state, request_id, generation);
}

#[cfg(test)]
pub(crate) fn register_pending_tool_for_test(
    state: &AgentState,
    request_id: &str,
    generation: u64,
    call: &oleafly_agent::ToolCall,
) {
    let (sender, _receiver) = tokio::sync::oneshot::channel();
    lock_or_recover(&state.pending_tools).insert(
        tool_key(request_id, &call.id),
        PendingTool {
            generation,
            sender,
            tool_name: call.name.clone(),
            project_id: None,
            command: pending_command(call),
            mcp_arguments: pending_mcp_arguments(call),
            deadline: oleafly_agent::ToolDeadline::new(Duration::from_secs(60)),
        },
    );
}

#[cfg(test)]
pub(crate) fn withdraw_pending_tool_for_test(state: &AgentState, request_id: &str, call_id: &str) {
    lock_or_recover(&state.pending_tools).remove(&tool_key(request_id, call_id));
}

pub fn provider_config(cfg: &AppConfig) -> ProviderConfig {
    ProviderConfig {
        provider: cfg.ai_provider.clone(),
        model: cfg.ai_model.clone(),
        legacy_key: cfg.ai_api_key.clone(),
        keys: cfg
            .ai_keys
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect(),
        enabled_models: cfg
            .ai_provider_models
            .iter()
            .map(|(provider, models)| {
                (
                    provider.clone(),
                    models
                        .iter()
                        .filter(|model| model.enabled && !model.id.trim().is_empty())
                        .map(|model| model.id.clone())
                        .collect(),
                )
            })
            .collect(),
        custom: cfg
            .ai_custom_providers
            .iter()
            .map(|c| oleafly_agent::CustomProvider {
                id: c.id.clone(),
                base_url: c.base_url.clone(),
                key_optional: c.key_optional,
                reasoning_effort: c.reasoning_effort,
            })
            .collect(),
    }
}

#[derive(serde::Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct ProviderOverride {
    pub provider_id: String,
    #[serde(default)]
    pub model_id: String,
}

fn tagged(error: oleafly_agent::AgentError) -> String {
    format!("[{}] {error}", error.kind())
}

async fn resolve_off_thread(
    provider_override: Option<ProviderOverride>,
) -> Result<oleafly_agent::Resolved, String> {
    tauri::async_runtime::spawn_blocking(move || resolve_for(provider_override))
        .await
        .map_err(|e| e.to_string())?
}

/// The provider id the Tools use for a CLI agent: `acp:claude`.
const ACP_PROVIDER_PREFIX: &str = "acp:";

fn acp_route(provider_override: Option<&ProviderOverride>) -> Option<(&str, &str)> {
    let route = provider_override?;
    let agent = route.provider_id.strip_prefix(ACP_PROVIDER_PREFIX)?;
    Some((agent, route.model_id.as_str()))
}

#[tauri::command]
pub async fn agent_complete(
    state: State<'_, AgentState>,
    acp: State<'_, std::sync::Arc<crate::acp::AcpRuntime>>,
    request_id: String,
    request: CompletionRequest,
    provider_override: Option<ProviderOverride>,
) -> Result<CompletionResponse, String> {
    let agent_state = state.inner();
    let usage_id = request_id.clone();
    run_registered(agent_state, &request_id, |_| async move {
        oleafly_agent::validate_completion_request(&request).map_err(tagged)?;
        if let Some((agent, model)) = acp_route(provider_override.as_ref()) {
            return acp
                .one_shot(crate::acp::OneShot::new(agent, model, &request)?)
                .await;
        }
        let resolved = resolve_off_thread(provider_override).await?;
        let client = agent_state.client()?;
        let usage = standalone_usage(&usage_id, &resolved)?;
        let result = oleafly_agent::complete(&client, &resolved, &request).await;
        if let Ok(response) = &result {
            usage.observe(&AgentEvent::usage(response.usage));
        }
        usage.finish(if result.is_ok() {
            "completed"
        } else {
            "failed"
        });
        result.map_err(tagged)
    })
    .await
}

const WARM_TIMEOUT: Duration = Duration::from_secs(10);

#[tauri::command]
pub async fn agent_warm(
    state: State<'_, AgentState>,
    provider_override: Option<ProviderOverride>,
) -> Result<(), String> {
    if acp_route(provider_override.as_ref()).is_some() {
        return Ok(());
    }
    let resolved = resolve_off_thread(provider_override).await?;
    let client = state.inner().client()?;
    let _ = client
        .head(resolved.wire.base_url())
        .timeout(WARM_TIMEOUT)
        .send()
        .await;
    Ok(())
}

#[tauri::command]
pub async fn agent_cancel_all(
    webview: tauri::Webview,
    state: State<'_, AgentState>,
    exec_state: State<'_, crate::agent_exec::AgentExecState>,
    app_state: State<'_, crate::state::AppState>,
    session_id: String,
) -> Result<(), String> {
    if renew_window_session(
        state.inner(),
        exec_state.inner(),
        webview.label(),
        &session_id,
    )
    .await
    {
        crate::commands::stop_figure_compile(app_state.inner()).await;
    }
    Ok(())
}

pub(crate) async fn renew_window_session(
    state: &AgentState,
    exec_state: &crate::agent_exec::AgentExecState,
    window: &str,
    session_id: &str,
) -> bool {
    let Some(previous) = registry::renew_window_session(state, window, session_id) else {
        return false;
    };
    let in_session =
        |request_id: &String| registry::request_session_id(request_id) == Some(previous.as_str());
    let mut runs: Vec<String> = lock_or_recover(&state.run_tokens)
        .keys()
        .filter(|request_id| in_session(request_id))
        .cloned()
        .collect();
    runs.extend(
        registry::active_request_ids(state)
            .into_iter()
            .filter(in_session),
    );
    runs.sort();
    runs.dedup();
    if !runs.is_empty() {
        crate::logsafe::warning(
            "agent runs cancelled because the window that started them reloaded",
            serde_json::json!({ "runs": runs.len() }),
            serde_json::json!({ "window": window }),
        );
    }
    for request_id in &runs {
        cancel_request_work(state, exec_state, request_id).await;
    }
    true
}

pub(crate) fn pause_for_update(state: &AgentState) {
    lock_or_recover(&state.requests).paused_for_update = true;
}

#[cfg(test)]
pub(crate) fn paused_for_update(state: &AgentState) -> bool {
    lock_or_recover(&state.requests).paused_for_update
}

pub(crate) fn resume_after_failed_update(state: &AgentState) {
    lock_or_recover(&state.requests).paused_for_update = false;
}

pub(crate) async fn stop_all_agent_work(
    state: &AgentState,
    exec_state: &crate::agent_exec::AgentExecState,
) {
    pause_for_update(state);
    cancel_all_work(state, exec_state).await;
}

async fn cancel_all_work(state: &AgentState, exec_state: &crate::agent_exec::AgentExecState) {
    crate::agent_exec::cancel_all(exec_state);
    let tokens: Vec<_> = {
        let mut tokens = lock_or_recover(&state.run_tokens);
        tokens.drain().map(|(_, token)| token.value).collect()
    };
    for token in tokens {
        token.cancel();
    }
    lock_or_recover(&state.steer_senders).clear();
    lock_or_recover(&state.run_projects).clear();
    lock_or_recover(&state.run_tools).clear();
    let managers: Vec<_> = lock_or_recover(&state.subagent_managers)
        .drain()
        .map(|(_, manager)| manager.value)
        .collect();
    for manager in &managers {
        manager.interrupt_all();
    }
    registry::cancel_requests(state);
    lock_or_recover(&state.pending_tools).clear();
    for manager in managers {
        manager.cancel_descendants("/root").await;
    }
    crate::agent_exec::cancel_all_and_wait(exec_state).await;
}

#[tauri::command]
pub async fn agent_cancel(
    state: State<'_, AgentState>,
    exec_state: State<'_, crate::agent_exec::AgentExecState>,
    app_state: State<'_, crate::state::AppState>,
    request_id: String,
    stop_figure: bool,
) -> Result<(), String> {
    if stop_figure {
        crate::commands::stop_figure_compile(app_state.inner()).await;
    }
    cancel_request_work(state.inner(), exec_state.inner(), &request_id).await;
    Ok(())
}

async fn cancel_request_work(
    state: &AgentState,
    exec_state: &crate::agent_exec::AgentExecState,
    request_id: &str,
) {
    let manager = lock_or_recover(&state.subagent_managers)
        .get(request_id)
        .map(|resource| resource.value.clone());
    crate::agent_exec::cancel_run(exec_state, request_id);
    cancel_run(state, request_id);
    if let Some(manager) = manager {
        manager.cancel_descendants("/root").await;
    }
    crate::agent_exec::cancel_run_and_wait(exec_state, request_id).await;
}

fn cancel_run(state: &AgentState, request_id: &str) {
    let token = {
        let mut tokens = lock_or_recover(&state.run_tokens);
        tokens.remove(request_id).map(|token| token.value)
    };
    if let Some(token) = &token {
        token.cancel();
    }
    lock_or_recover(&state.steer_senders).remove(request_id);
    if let Some(generation) = active_generation(state, request_id) {
        remove_run_resource(&state.run_projects, request_id, generation);
        remove_run_resource(&state.run_tools, request_id, generation);
    }
    if let Some(manager) = lock_or_recover(&state.subagent_managers).remove(request_id) {
        manager.value.interrupt_all();
    }
    if let Some(generation) = cancel_request(state, request_id) {
        drop_pending_tools(state, request_id, Some(generation));
    }
}

fn remove_run_resource<T>(
    resources: &Mutex<HashMap<String, RunResource<T>>>,
    request_id: &str,
    generation: u64,
) -> Option<T> {
    let mut resources = lock_or_recover(resources);
    if resources
        .get(request_id)
        .is_some_and(|resource| resource.generation == generation)
    {
        resources.remove(request_id).map(|resource| resource.value)
    } else {
        None
    }
}

#[allow(clippy::too_many_arguments)]
fn register_run_resources(
    state: &AgentState,
    request_id: &str,
    generation: u64,
    steer: RunSteer,
    token: oleafly_agent::CancellationToken,
    manager: std::sync::Arc<SubagentManager>,
    project: Option<String>,
    tools: HashSet<String>,
) {
    lock_or_recover(&state.steer_senders).insert(
        request_id.to_string(),
        RunResource {
            generation,
            value: steer,
        },
    );
    if let Some(previous) = lock_or_recover(&state.run_tokens).insert(
        request_id.to_string(),
        RunResource {
            generation,
            value: token,
        },
    ) {
        previous.value.cancel();
    }
    if let Some(previous) = lock_or_recover(&state.subagent_managers).insert(
        request_id.to_string(),
        RunResource {
            generation,
            value: manager,
        },
    ) {
        previous.value.interrupt_all();
    }
    lock_or_recover(&state.run_projects).insert(
        request_id.to_string(),
        RunResource {
            generation,
            value: project,
        },
    );
    lock_or_recover(&state.run_tools).insert(
        request_id.to_string(),
        RunResource {
            generation,
            value: tools,
        },
    );
}

struct RunResourcesGuard<'a> {
    state: &'a AgentState,
    request_id: &'a str,
    generation: u64,
}

impl<'a> RunResourcesGuard<'a> {
    fn new(state: &'a AgentState, request_id: &'a str, generation: u64) -> Self {
        Self {
            state,
            request_id,
            generation,
        }
    }
}

impl Drop for RunResourcesGuard<'_> {
    fn drop(&mut self) {
        if let Some(token) =
            remove_run_resource(&self.state.run_tokens, self.request_id, self.generation)
        {
            token.cancel();
        }
        remove_run_resource(&self.state.steer_senders, self.request_id, self.generation);
        remove_run_resource(&self.state.run_projects, self.request_id, self.generation);
        remove_run_resource(&self.state.run_tools, self.request_id, self.generation);
        if let Some(manager) = remove_run_resource(
            &self.state.subagent_managers,
            self.request_id,
            self.generation,
        ) {
            manager.interrupt_all();
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SteerStatus {
    Delivered,
    RunFinished,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub struct SteerResult {
    pub status: SteerStatus,
}

#[tauri::command]
pub async fn agent_steer(
    state: State<'_, AgentState>,
    request_id: String,
    message: oleafly_agent::Message,
) -> Result<SteerResult, String> {
    steer_run(state.inner(), &request_id, message).await
}

#[tauri::command]
pub async fn agent_subagents_stop(
    state: State<'_, AgentState>,
    request_id: String,
) -> Result<u32, String> {
    let manager = lock_or_recover(&state.subagent_managers)
        .get(&request_id)
        .map(|resource| resource.value.clone())
        .ok_or_else(|| format!("no active run {request_id}"))?;
    Ok(u32::try_from(manager.interrupt_all_and_wait().await).unwrap_or(u32::MAX))
}

#[cfg(test)]
fn subagents_stop(state: &AgentState, request_id: &str) -> Result<u32, String> {
    let manager = {
        let managers = lock_or_recover(&state.subagent_managers);
        managers
            .get(request_id)
            .map(|manager| manager.value.clone())
    };
    match manager {
        Some(manager) => Ok(u32::try_from(manager.interrupt_all()).unwrap_or(u32::MAX)),
        None => Err(format!("no active run {request_id}")),
    }
}

async fn steer_run(
    state: &AgentState,
    request_id: &str,
    message: oleafly_agent::Message,
) -> Result<SteerResult, String> {
    use oleafly_agent::ContentPart;
    if message.role != oleafly_agent::Role::User {
        return Err("a steer must be a user message".into());
    }
    let has_content = message.content.iter().any(|part| match part {
        ContentPart::Text { text } => !text.trim().is_empty(),
        ContentPart::Image { image } => !image.trim().is_empty(),
        ContentPart::Attachment { .. } | ContentPart::Document { .. } => true,
        _ => false,
    });
    if !has_content {
        return Err("a steer must contain text or an image".into());
    }
    let steer = {
        let senders = lock_or_recover(&state.steer_senders);
        senders.get(request_id).map(|sender| sender.value.clone())
    };
    let Some(steer) = steer else {
        return Err(format!("no active run {request_id} to steer"));
    };
    let message = prepare_steer(&steer, message).await?;
    if steer.handle.steer(message).await {
        Ok(SteerResult {
            status: SteerStatus::Delivered,
        })
    } else {
        Ok(SteerResult {
            status: SteerStatus::RunFinished,
        })
    }
}

async fn prepare_steer(
    steer: &RunSteer,
    mut message: oleafly_agent::Message,
) -> Result<oleafly_agent::Message, String> {
    use oleafly_agent::ContentPart;
    if message
        .content
        .iter()
        .any(|part| matches!(part, ContentPart::Attachment { .. }))
    {
        let Some(media) = steer.media.clone() else {
            return Err("This run cannot take attachments.".into());
        };
        message = tauri::async_runtime::spawn_blocking(move || {
            media.resolve_message(&mut message).map(|_| message)
        })
        .await
        .map_err(|error| error.to_string())??;
    }
    if let Some(web) = &steer.web {
        for part in &message.content {
            if let ContentPart::Text { text } = part {
                web.observe_text(text);
            }
        }
    }
    Ok(message)
}

fn initiating_user_text(request: &CompletionRequest) -> String {
    request
        .messages
        .iter()
        .rev()
        .find(|message| message.role == oleafly_agent::Role::User)
        .map(|message| {
            message
                .content
                .iter()
                .filter_map(|part| match part {
                    oleafly_agent::ContentPart::Text { text } => Some(text.as_str()),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
}

fn turn_recorder_for_request(
    turn_id: String,
    client_turn_id: Option<String>,
    seed_text: String,
) -> oleafly_agent::items::TurnRecorder {
    let mut recorder = oleafly_agent::items::TurnRecorder::new(turn_id);
    recorder.seed_user_message(seed_text);
    if let Some(client_turn_id) = client_turn_id {
        recorder.bind_client_turn_id(client_turn_id);
    }
    recorder
}

#[tauri::command]
pub async fn agent_stream(
    state: State<'_, AgentState>,
    acp: State<'_, std::sync::Arc<crate::acp::AcpRuntime>>,
    request_id: String,
    request: CompletionRequest,
    provider_override: Option<ProviderOverride>,
    on_event: tauri::ipc::Channel<oleafly_agent::AgentEvent>,
) -> Result<(), String> {
    let agent_state = state.inner();
    let usage_id = request_id.clone();
    run_registered(agent_state, &request_id, |_| async move {
        oleafly_agent::validate_completion_request(&request).map_err(tagged)?;
        if let Some((agent, model)) = acp_route(provider_override.as_ref()) {
            let events = on_event.clone();
            let sink: crate::acp::TextSink = std::sync::Arc::new(move |text: &str| {
                let _ = events.send(AgentEvent::TextDelta {
                    text: text.to_owned(),
                });
            });
            let shot = crate::acp::OneShot::new(agent, model, &request)?.streaming(sink);
            let result = acp.one_shot(shot).await;
            let _ = on_event.send(AgentEvent::RunEnd);
            return result.map(|_| ());
        }
        let resolved = resolve_off_thread(provider_override).await?;
        let client = agent_state.client()?;
        let usage = standalone_usage(&usage_id, &resolved)?;
        let result = oleafly_agent::stream_completion(&client, &resolved, &request, |event| {
            usage.observe(&event);
            let _ = on_event.send(event);
        })
        .await;
        usage.finish(if result.is_ok() {
            "completed"
        } else {
            "failed"
        });
        let _ = on_event.send(AgentEvent::RunEnd);
        result.map(|_| ()).map_err(tagged)
    })
    .await
}

fn standalone_usage(
    request_id: &str,
    resolved: &oleafly_agent::Resolved,
) -> Result<usage::NativeUsageGuard, String> {
    Ok(usage::NativeUsageGuard::new(
        crate::paths::oleafly_root()?,
        usage::UsageScope {
            session_id: request_id.into(),
            turn_id: request_id.into(),
            project_id: None,
            task_id: None,
            parent_session_id: None,
        },
        resolved,
    ))
}

fn run_status<E>(cancelled: bool, outcome: &Result<oleafly_agent::RunOutcome, E>) -> &'static str {
    if cancelled {
        "cancelled"
    } else if matches!(outcome, Ok(outcome) if outcome.error.is_none()) {
        "completed"
    } else {
        "failed"
    }
}

async fn persist_recorded_turn(
    recorder: &Mutex<oleafly_agent::items::TurnRecorder>,
    thread_id: &str,
    project: String,
    stopped_at_cap: bool,
) {
    let snapshot = recorder.lock().ok().map(|mut recorder| {
        recorder.finish(stopped_at_cap);
        recorder.snapshot().clone()
    });
    let Some(snapshot) = snapshot else {
        return;
    };
    let thread_id = thread_id.to_string();
    let persist = tauri::async_runtime::spawn_blocking(move || {
        let Ok(root) = crate::paths::oleafly_root() else {
            return;
        };
        if crate::rollout::append_turn(&root, &thread_id, &snapshot).is_ok() {
            if let Ok(turns) = crate::rollout::read_turns(&root, &thread_id) {
                let _ = crate::library_db::resync_thread(&root, &thread_id, &project, &turns);
            }
        }
    });
    let _ = persist.await;
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn agent_run(
    state: State<'_, AgentState>,
    app: tauri::AppHandle,
    request_id: String,
    request: CompletionRequest,
    config: Option<RunConfig>,
    provider_override: Option<ProviderOverride>,
    project_id: Option<String>,
    thread_id: Option<String>,
    client_turn_id: Option<String>,
    network_needs_approval: Option<bool>,
    on_event: tauri::ipc::Channel<AgentEvent>,
) -> Result<oleafly_agent::RunOutcome, String> {
    let agent_state = state.inner();
    let config = sanitized_run_config(config);
    let fetch_gate_requested = network_needs_approval.unwrap_or(false);
    let run_id = request_id.clone();
    let pinned_project = project_id.filter(|id| crate::paths::validate_project_id(id).is_ok());
    let record_scope = thread_id
        .as_deref()
        .map(|id| (id.to_string(), request_id.clone(), client_turn_id.clone()));
    let run_registration_id = request_id.clone();
    run_registered(agent_state, &request_id, |generation| async move {
        let mut request = request;
        request.session_id = thread_id.clone();
        let seed_text = initiating_user_text(&request);
        let wants_tools = !request.tools.is_empty() || request.web.is_some_and(|web| web.any());
        let resolved = resolve_for_run_off_thread(provider_override, wants_tools).await?;
        crate::app_usage::ai_turn(&resolved.provider_id, wants_tools);
        let data_root = crate::paths::oleafly_root()?;
        let media = std::sync::Arc::new(crate::attachments::resolve::RunMediaContext::new(
            data_root.clone(),
            pinned_project.clone(),
            &resolved,
        ));
        let resolving = media.clone();
        let (resolved_request, mut notices) = tauri::async_runtime::spawn_blocking(move || {
            let events = resolving.resolve_request(&mut request)?;
            Ok::<_, String>((request, events))
        })
        .await
        .map_err(|error| error.to_string())??;
        let mut request = resolved_request;
        let trust_project = pinned_project.clone();
        let (search_key, reasoning_summaries, limits, hosted_web, fetch_gate) =
            tauri::async_runtime::spawn_blocking(move || {
                let settings = crate::config::read_config().unwrap_or_default();
                let summaries = settings.ai_reasoning_summaries;
                let limits = limits::AgentLimits::stored(&settings);
                let hosted_web = run_trusted(trust_project.as_deref());
                let fetch_policy = |project: &str| {
                    crate::approvals::policy_for(
                        &crate::paths::oleafly_root()?,
                        project,
                        oleafly_agent::tools::web::WEB_FETCH_TOOL,
                    )
                };
                let related = trust_project
                    .as_deref()
                    .and_then(crate::project::note_related_project);
                let fetch_gate =
                    fetch_needs_approval(
                        fetch_requested(fetch_gate_requested, trust_project.as_deref()),
                        hosted_web,
                        trust_project.as_deref(),
                        fetch_policy,
                    ) || related_fetch_denied(hosted_web, related.as_deref(), fetch_policy);
                (
                    web::configured_search_key(),
                    summaries,
                    limits,
                    hosted_web,
                    fetch_gate,
                )
            })
            .await
            .map_err(|error| error.to_string())?;
        if request.reasoning_summary.is_none() && reasoning_summaries {
            request.reasoning_summary = Some(true);
        }
        let web::RunWeb {
            ctx: web_ctx,
            notices: web_notices,
        } = web::prepare_run_web_with(
            &mut request,
            &resolved,
            search_key,
            hosted_web_for(hosted_web, fetch_gate),
        )?;
        notices.extend(web_notices);
        oleafly_agent::validate_completion_request(&request).map_err(tagged)?;
        let client = agent_state.client()?;
        let sink = on_event.clone();
        let allowed_tools: std::collections::HashSet<_> =
            request.tools.iter().map(|tool| tool.name.clone()).collect();
        let mut shared_tools = allowed_tools.clone();
        if let Some(ctx) = &web_ctx {
            shared_tools.extend(web::web_tool_names(ctx));
        }
        let app_for_exec_cancel = app.clone();
        let cua_run =
            crate::cua_driver::RunScope::for_chat(thread_id.as_deref(), &run_registration_id);
        let inner_tool = composite_tool_runner(
            app.clone(),
            run_id,
            generation,
            on_event.clone(),
            pinned_project.clone(),
            cua_run,
        );
        let inner_tool = match &web_ctx {
            Some(ctx) => oleafly_agent::tools::web::web_tool_runner(ctx.clone(), inner_tool),
            None => inner_tool,
        };
        let base_tool = restricted_tool_runner(
            pinned_project.clone(),
            native_restricted_confirm(app.clone()),
            inner_tool,
        );
        let base_tool =
            fetch_approval_runner(fetch_gate, native_fetch_confirm(app.clone()), base_tool);
        let classified_tool = oleafly_agent::ToolOrchestrator::wrap(
            base_tool.clone(),
            approval_classifier(pinned_project.clone()),
        );
        let classified_tool = allowlisted_tool_runner(shared_tools, classified_tool);
        let mut pipeline = tool_pipeline();
        pipeline.token_budget = limits.token_budget();
        let multi_agent = crate::agent_config::MultiAgentConfig::load(&data_root);
        for notice in notices {
            let _ = on_event.send(notice);
        }
        let cost_tally = std::sync::Arc::new(usage::CostTally::default());
        let record_sink = record_scope.map(|(thread_id, turn_id, client_turn_id)| {
            let recorder = turn_recorder_for_request(turn_id, client_turn_id, seed_text);
            (thread_id, std::sync::Arc::new(Mutex::new(recorder)))
        });
        let subagent_manager = std::sync::Arc::new(SubagentManager::with_exec_canceller(
            std::sync::Arc::new(move |owner: &str| {
                let exec_state = app_for_exec_cancel.state::<crate::agent_exec::AgentExecState>();
                crate::agent_exec::cancel_run(exec_state.inner(), owner);
            }),
        ));
        let run_context = subagents::RunContext {
            app: Some(app),
            data_root: data_root.clone(),
            session_id: thread_id
                .clone()
                .unwrap_or_else(|| run_registration_id.clone()),
            parent_session_id: None,
            client: client.clone(),
            resolved: resolved.clone(),
            request_template: request.clone(),
            config: config.clone(),
            registry: pipeline.registry.clone(),
            gate: pipeline.gate.clone(),
            parent_token: pipeline.token.clone(),
            tool_runner: classified_tool.clone(),
            parent_sink: subagents::ActivitySink::new(
                sink.clone(),
                record_sink.as_ref().map(|(_, recorder)| recorder.clone()),
            ),
            project_id: pinned_project.clone().unwrap_or_default(),
            depth: 0,
            task_path: subagents::RunContext::root_task_path(),
            multi_agent,
            cost_tally: cost_tally.clone(),
            token_budget: pipeline.token_budget.clone(),
            web: web_ctx.clone(),
        };
        let config = limits.turn_config(config);
        if let Some(cap) = limits.max_output_tokens {
            oleafly_agent::cap_output_tokens(&resolved, &mut request, cap);
        }
        let subagent_manager_for_registry = subagent_manager.clone();
        let event_web = web_ctx.clone();
        let run_tool = subagents::multi_agent_tool_runner(
            run_context,
            subagent_manager,
            classified_tool.clone(),
        );
        let run_tool = allowlisted_tool_runner(allowed_tools.clone(), run_tool);
        let (steer_handle, steer_rx) = oleafly_agent::SteerHandle::channel();
        register_run_resources(
            agent_state,
            &run_registration_id,
            generation,
            RunSteer {
                handle: steer_handle,
                media: Some(media),
                web: web_ctx,
            },
            pipeline.token.clone(),
            subagent_manager_for_registry.clone(),
            pinned_project.clone(),
            allowed_tools,
        );
        let _run_resources = RunResourcesGuard::new(agent_state, &run_registration_id, generation);
        let _cua_turn = crate::cua_driver::TurnEndGuard::new(run_registration_id.clone());

        let mut persist_guard = InterruptedRunPersist {
            thread_id: record_sink.as_ref().map(|(id, _)| id.clone()),
            recorder: record_sink.as_ref().map(|(_, shared)| shared.clone()),
            root: crate::paths::oleafly_root().unwrap_or_else(|_| std::path::PathBuf::from(".")),
            project: thread_project(pinned_project.as_deref()),
            settled: false,
        };
        let usage = usage::NativeUsageGuard::new(
            data_root.clone(),
            usage::UsageScope {
                session_id: thread_id
                    .clone()
                    .unwrap_or_else(|| run_registration_id.clone()),
                turn_id: client_turn_id
                    .clone()
                    .unwrap_or_else(|| run_registration_id.clone()),
                project_id: pinned_project.clone(),
                task_id: None,
                parent_session_id: None,
            },
            &resolved,
        )
        .with_tally(cost_tally.clone());
        let run_token = pipeline.token.clone();
        let outcome = oleafly_agent::run_agent_with_pipeline(
            &client,
            &resolved,
            request,
            &config,
            pipeline,
            Some(steer_rx),
            run_tool,
            |event| {
                usage.observe(&event);
                if let Some(web) = &event_web {
                    web.observe_event(&event);
                }
                if let Some((_, shared)) = &record_sink {
                    if let Ok(mut recorder) = shared.lock() {
                        recorder.record(&event);
                    }
                }
                let _ = sink.send(event);
            },
        )
        .await;
        subagent_manager_for_registry
            .cancel_descendants("/root")
            .await;
        usage.finish(run_status(run_token.is_cancelled(), &outcome));
        let mut outcome = outcome;
        if let Ok(outcome) = &mut outcome {
            outcome.cost_usd = cost_tally.total();
        }
        persist_guard.settled = true;
        if let Some((thread_id, shared)) = &record_sink {
            let stopped_at_cap = matches!(&outcome, Ok(outcome) if outcome.stopped_at_cap);
            persist_recorded_turn(
                shared,
                thread_id,
                thread_project(pinned_project.as_deref()),
                stopped_at_cap,
            )
            .await;
        }
        let _ = on_event.send(AgentEvent::RunEnd);
        outcome.map_err(tagged)
    })
    .await
}

pub const SUBAGENT_TOOL: &str = "spawn_subagents";

const READ_RISK_TOOLS: [&str; 41] = [
    "read_file",
    "read_skill_file",
    "load_skill",
    "show_location",
    "list_files",
    "project_map",
    "search_project",
    "project_library_search",
    "list_research_roots",
    "list_research_root_files",
    "read_research_root_file",
    "get_pdf_text",
    "get_log",
    "get_todos",
    "update_todos",
    "list_notes",
    "remember_note",
    "forget_note",
    "load_image",
    "preview_figure",
    "verify_pdf_pages",
    "toggle_theme",
    "compile",
    "spawn_agent",
    "send_message",
    "followup_task",
    "wait_agent",
    "interrupt_agent",
    "list_agents",
    "close_agent",
    "web_search",
    "web_fetch",
    "research_task_status",
    "read_note",
    "propose_note_edits",
    "search_notes",
    "list_knowledge_notes",
    "read_note_by_id",
    "related_project_files",
    "read_related_project_file",
    "search_related_project",
];

const SERIAL_READ_TOOLS: [&str; 1] = ["show_location"];

const NETWORK_TOOLS: [&str; 3] = [
    "literature_search",
    "verify_citation",
    "list_overleaf_projects",
];

fn tool_risk(name: &str) -> oleafly_agent::ToolRisk {
    if name == "run_command" {
        return oleafly_agent::ToolRisk::Shell;
    }
    if READ_RISK_TOOLS.contains(&name) {
        return oleafly_agent::ToolRisk::Read;
    }
    if NETWORK_TOOLS.contains(&name) {
        return oleafly_agent::ToolRisk::Network;
    }
    oleafly_agent::ToolRisk::Write
}

const ORCHESTRATION_TOOLS: [&str; 8] = [
    "spawn_agent",
    "spawn_subagents",
    "wait_agent",
    "send_message",
    "followup_task",
    "interrupt_agent",
    "list_agents",
    "close_agent",
];

fn tool_pipeline() -> oleafly_agent::ToolPipeline {
    let mut registry = oleafly_agent::ToolRegistry::default();
    for name in READ_RISK_TOOLS {
        let tool = if SERIAL_READ_TOOLS.contains(&name) {
            oleafly_agent::RegisteredTool::exclusive()
        } else {
            oleafly_agent::RegisteredTool::parallel()
        };
        registry.register_trusted(name, tool);
    }
    for name in ORCHESTRATION_TOOLS {
        registry.register_trusted(name, oleafly_agent::RegisteredTool::unguarded());
    }
    oleafly_agent::ToolPipeline::from_registry(registry)
}

fn related_project_tool(name: &str) -> Option<&'static str> {
    match name {
        "related_project_files" => Some("list_files"),
        "read_related_project_file" => Some("read_file"),
        "search_related_project" => Some("search_project"),
        "research_task_create" => Some("research_task_create"),
        "research_task_status" => Some("research_task_status"),
        _ => None,
    }
}

fn run_trusted_with(
    project: Option<&str>,
    related_project: impl FnOnce(&str) -> Option<String>,
    trusted: impl Fn(&str) -> bool,
) -> bool {
    project.is_none_or(|project| {
        trusted(project) && related_project(project).is_none_or(|related| trusted(&related))
    })
}

fn run_trusted(project: Option<&str>) -> bool {
    run_trusted_with(
        project,
        crate::project::note_related_project,
        crate::trust::is_trusted,
    )
}

fn tool_decision(
    project: &str,
    tool: &str,
    related_project: impl FnOnce(&str) -> Option<String>,
    decision_for: impl Fn(&str, &str) -> Option<crate::approvals::ToolDecision>,
) -> Option<crate::approvals::ToolDecision> {
    let own = decision_for(project, tool);
    let related = related_project_tool(tool).and_then(|mapped| {
        let target = related_project(project).unwrap_or_else(|| project.to_string());
        decision_for(&target, mapped)
    });
    match related {
        Some(crate::approvals::ToolDecision::Deny) => Some(crate::approvals::ToolDecision::Deny),
        _ => own,
    }
}

fn approval_classifier(
    project_id: Option<String>,
) -> oleafly_agent::tools::orchestrator::Classifier {
    std::sync::Arc::new(move |call| {
        let risk = tool_risk(&call.name);
        let decision = project_id.as_deref().and_then(|project| {
            let root = crate::paths::oleafly_root().ok()?;
            tool_decision(
                project,
                &call.name,
                crate::project::note_related_project,
                |project, tool| crate::approvals::effective_decision_for(&root, project, tool),
            )
            .map(|decision| match decision {
                crate::approvals::ToolDecision::Allow => oleafly_agent::PolicyDecision::Allow,
                crate::approvals::ToolDecision::Deny => oleafly_agent::PolicyDecision::Deny,
            })
        });
        oleafly_agent::classification_from_policy(risk, decision)
    })
}
async fn native_agent_tool(
    project_id: &str,
    name: &str,
    arguments_json: &str,
    pdf: Option<&dyn oleafly_research::literature::paper::PdfTextExtractor>,
) -> Option<oleafly_agent::ToolOutput> {
    if !crate::mcp::native::handles_for_agent(name) {
        return None;
    }
    let arguments: serde_json::Value = match serde_json::from_str(arguments_json) {
        Ok(value) => value,
        Err(_) => return Some(tool_error("the tool arguments were not valid JSON")),
    };
    match crate::mcp::native::call(project_id, name, &arguments, pdf).await {
        Ok(outcome) => Some(oleafly_agent::ToolOutput::text(unwrap_mcp_text(
            &outcome.result,
        ))),
        Err(error) => Some(tool_error(&error)),
    }
}

fn unwrap_mcp_text(result: &serde_json::Value) -> String {
    let texts: Vec<&str> = result
        .get("content")
        .and_then(|content| content.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("text").and_then(|text| text.as_str()))
                .collect()
        })
        .unwrap_or_default();
    if texts.is_empty() {
        result.to_string()
    } else {
        texts.join("\n")
    }
}

fn native_dispatch_allowed(
    pinned: &str,
    active_project: Option<&str>,
    pinned_is_note: impl FnOnce(&str) -> bool,
) -> bool {
    active_project.is_some_and(|active| active == crate::paths::base_project_id(pinned))
        || pinned_is_note(pinned)
}

fn thread_project(pinned: Option<&str>) -> String {
    pinned
        .map(crate::paths::base_project_id)
        .unwrap_or_default()
        .to_owned()
}

fn fetch_requested(flag: bool, pinned: Option<&str>) -> bool {
    flag || pinned.is_some_and(project_is_note)
}

fn project_is_note(project_id: &str) -> bool {
    crate::project::read_meta(project_id)
        .map(|meta| crate::project::is_note(project_id, &meta))
        .unwrap_or(false)
}

fn composite_tool_runner(
    app: tauri::AppHandle,
    request_id: String,
    generation: u64,
    tool_sink: tauri::ipc::Channel<AgentEvent>,
    project_id: Option<String>,
    cua: crate::cua_driver::RunScope,
) -> oleafly_agent::ToolRunner {
    let handle = app.clone();
    let webview = webview_tool_runner(app, request_id, generation, tool_sink, project_id.clone());
    std::sync::Arc::new(move |call| {
        let webview = webview.clone();
        let project = project_id.clone();
        let handle = handle.clone();
        let cua = cua.clone();
        Box::pin(async move {
            if call.name == crate::cua_driver::DESKTOP_APPS_TOOL {
                return crate::cua_driver::agent_tool(&cua, project.as_deref(), &call.arguments)
                    .await;
            }
            if let Some(project) = project.as_deref() {
                if crate::mcp::native::handles_for_agent(&call.name) {
                    let active = {
                        let state = handle.state::<crate::mcp::server::McpState>();
                        let guard = state.active_project.lock().await;
                        guard.clone()
                    };
                    let pinned_is_note =
                        if active.as_deref() == Some(crate::paths::base_project_id(project)) {
                            false
                        } else {
                            let pinned = project.to_string();
                            tokio::task::spawn_blocking(move || project_is_note(&pinned))
                                .await
                                .unwrap_or(false)
                        };
                    if !native_dispatch_allowed(project, active.as_deref(), |_| pinned_is_note) {
                        return tool_error(
                            "the open project changed while this run was active; \
                             the tool was not executed",
                        );
                    }
                }
                let pdf = crate::research_tasks::pdf_text::AppPdfText {
                    app: handle.clone(),
                };
                if let Some(output) =
                    native_agent_tool(project, &call.name, &call.arguments, Some(&pdf)).await
                {
                    return output;
                }
            }
            webview(call).await
        })
    })
}

fn webview_tool_runner<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request_id: String,
    generation: u64,
    tool_sink: tauri::ipc::Channel<AgentEvent>,
    project_id: Option<String>,
) -> oleafly_agent::ToolRunner {
    let sequence = std::sync::Arc::new(AtomicU64::new(0));
    std::sync::Arc::new(move |call| {
        let tool_sink = tool_sink.clone();
        let handle = app.clone();
        let run_id = request_id.clone();
        let project_id = project_id.clone();
        let reply_id = tool_reply_id(
            generation,
            sequence.fetch_add(1, Ordering::Relaxed),
            &call.id,
        );
        Box::pin(async move {
            let deadline = oleafly_agent::ToolDeadline::current().unwrap_or_else(|| {
                oleafly_agent::ToolDeadline::new(oleafly_agent::MAX_TOOL_EXECUTION_DURATION)
            });
            let key = tool_key(&run_id, &reply_id);
            let (tx, rx) = tokio::sync::oneshot::channel();
            lock_or_recover(&handle.state::<AgentState>().pending_tools).insert(
                key.clone(),
                PendingTool {
                    generation,
                    sender: tx,
                    tool_name: call.name.clone(),
                    project_id,
                    command: pending_command(&call),
                    mcp_arguments: pending_mcp_arguments(&call),
                    deadline: deadline.clone(),
                },
            );
            let mut guard = PendingToolGuard {
                handle,
                key,
                generation,
                sink: tool_sink.clone(),
                reply_id: reply_id.clone(),
                deadline: deadline.clone(),
                settled: false,
            };
            if tool_sink
                .send(AgentEvent::ToolRequest {
                    id: reply_id,
                    name: call.name,
                    arguments: call.arguments,
                })
                .is_err()
            {
                guard.settled = true;
                return tool_error("the tool request could not be delivered");
            }
            let result = await_tool_result(rx, &deadline).await;
            guard.settled = result.is_ok();
            result.unwrap_or_else(tool_error)
        })
    })
}

fn pending_command(call: &oleafly_agent::ToolCall) -> Option<PendingCommand> {
    if call.name != "run_command" {
        return None;
    }
    let arguments = serde_json::from_str::<serde_json::Value>(&call.arguments).ok()?;
    Some(PendingCommand {
        command: arguments.get("command")?.as_str()?.trim().to_owned(),
        owner: arguments
            .get("__execOwner")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned),
    })
}

fn pending_mcp_arguments(call: &oleafly_agent::ToolCall) -> Option<serde_json::Value> {
    if !crate::mcp::client::is_agent_tool_name(&call.name) {
        return None;
    }
    let arguments = call.arguments.trim();
    if arguments.is_empty() {
        return Some(serde_json::Value::Object(serde_json::Map::new()));
    }
    serde_json::from_str(arguments).ok()
}

async fn await_tool_result(
    receiver: tokio::sync::oneshot::Receiver<ToolOutput>,
    deadline: &oleafly_agent::ToolDeadline,
) -> Result<ToolOutput, &'static str> {
    tokio::select! {
        biased;
        result = receiver => result.map_err(|_| "the tool was not executed"),
        () = deadline.expired() => Err(oleafly_agent::TOOL_TIMED_OUT),
    }
}

fn tool_error(message: &str) -> ToolOutput {
    let message = crate::app_error::english_error(message);
    ToolOutput::text(serde_json::json!({ "error": message }).to_string())
}

type RestrictedConfirm = std::sync::Arc<
    dyn Fn(
            crate::trust::AiConfirm,
        )
            -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<bool, String>> + Send>>
        + Send
        + Sync,
>;

const RESTRICTED_DECLINED: &str =
    "The user declined this step. Oleafly limits this folder until the user trusts it.";

fn native_restricted_confirm(app: tauri::AppHandle) -> RestrictedConfirm {
    std::sync::Arc::new(move |request| {
        let app = app.clone();
        Box::pin(async move { crate::trust::confirm_ai_tool(app, request).await })
    })
}

fn restricted_tool_runner(
    project_id: Option<String>,
    confirm: RestrictedConfirm,
    inner: oleafly_agent::ToolRunner,
) -> oleafly_agent::ToolRunner {
    std::sync::Arc::new(move |call| {
        let inner = inner.clone();
        let confirm = confirm.clone();
        let project_id = project_id.clone();
        Box::pin(async move {
            let Some(project_id) = project_id else {
                return inner(call).await;
            };
            let trusted = tokio::task::spawn_blocking(move || run_trusted(Some(&project_id)))
                .await
                .unwrap_or(false);
            if trusted {
                return inner(call).await;
            }
            let arguments =
                serde_json::from_str(&call.arguments).unwrap_or(serde_json::Value::Null);
            match crate::trust::ai_tool_gate(&call.name, &arguments) {
                crate::trust::AiToolGate::Allow => inner(call).await,
                crate::trust::AiToolGate::Forbid(message) => tool_error(message),
                crate::trust::AiToolGate::Confirm(request) => {
                    match oleafly_agent::awaiting_approval(confirm(request)).await {
                        Ok(true) => inner(call).await,
                        Ok(false) => tool_error(RESTRICTED_DECLINED),
                        Err(error) => tool_error(&error),
                    }
                }
            }
        })
    })
}

const FETCH_DECLINED: &str = "The user declined this request, so the page was not opened.";

fn fetch_needs_approval(
    requested: bool,
    trusted: bool,
    project: Option<&str>,
    policy: impl FnOnce(
        &str,
    ) -> Result<
        (
            crate::approvals::ApprovalMode,
            Option<crate::approvals::ToolDecision>,
        ),
        String,
    >,
) -> bool {
    use crate::approvals::{ApprovalMode, ToolDecision};
    if !trusted {
        return false;
    }
    let Some(project) = project else {
        return requested;
    };
    match policy(project) {
        Ok((_, Some(ToolDecision::Deny))) | Err(_) => true,
        Ok((ApprovalMode::FullAccess, _)) | Ok((_, Some(ToolDecision::Allow))) => false,
        Ok(_) => requested,
    }
}

fn related_fetch_denied(
    trusted: bool,
    related: Option<&str>,
    policy: impl FnOnce(
        &str,
    ) -> Result<
        (
            crate::approvals::ApprovalMode,
            Option<crate::approvals::ToolDecision>,
        ),
        String,
    >,
) -> bool {
    let Some(related) = related.filter(|_| trusted) else {
        return false;
    };
    matches!(
        policy(related),
        Ok((_, Some(crate::approvals::ToolDecision::Deny))) | Err(_)
    )
}

fn hosted_web_for(trusted: bool, fetch_gate: bool) -> web::HostedWeb {
    match (trusted, fetch_gate) {
        (false, _) => web::HostedWeb::Off,
        (true, true) => web::HostedWeb::SearchOnly,
        (true, false) => web::HostedWeb::All,
    }
}

fn assistant_network_message(request: &crate::trust::AiConfirm) -> String {
    let (tool, target) = match request {
        crate::trust::AiConfirm::Network { tool, target } => (tool.as_str(), target.as_deref()),
        crate::trust::AiConfirm::Write(path) => ("write_file", Some(path.as_str())),
    };
    let mut message = crate::i18n::t_with("dialog.assistantNetwork.message", &[("tool", tool)]);
    if let Some(target) = target {
        message.push_str("\n\n");
        message.push_str(target);
    }
    message
}

fn native_fetch_confirm(app: tauri::AppHandle) -> RestrictedConfirm {
    std::sync::Arc::new(move |request| {
        let app = app.clone();
        Box::pin(async move {
            crate::trust::native_confirm(
                &app,
                "dialog.restrictedNetwork.title",
                assistant_network_message(&request),
                "dialog.restrictedNetwork.confirm",
            )
            .await
        })
    })
}

fn fetch_approval_runner(
    gated: bool,
    confirm: RestrictedConfirm,
    inner: oleafly_agent::ToolRunner,
) -> oleafly_agent::ToolRunner {
    if !gated {
        return inner;
    }
    let asking = std::sync::Arc::new(tokio::sync::Mutex::new(()));
    std::sync::Arc::new(move |call| {
        let inner = inner.clone();
        let confirm = confirm.clone();
        let asking = asking.clone();
        Box::pin(async move {
            if call.name != oleafly_agent::tools::web::WEB_FETCH_TOOL {
                return inner(call).await;
            }
            let arguments =
                serde_json::from_str(&call.arguments).unwrap_or(serde_json::Value::Null);
            let request = match crate::trust::ai_tool_gate(&call.name, &arguments) {
                crate::trust::AiToolGate::Confirm(request) => request,
                _ => crate::trust::AiConfirm::Network {
                    tool: call.name.clone(),
                    target: None,
                },
            };
            let answer = oleafly_agent::awaiting_approval(async {
                let _turn = asking.lock().await;
                confirm(request).await
            })
            .await;
            match answer {
                Ok(true) => inner(call).await,
                Ok(false) => tool_error(FETCH_DECLINED),
                Err(error) => tool_error(&error),
            }
        })
    })
}

fn allowlisted_tool_runner(
    allowed: std::collections::HashSet<String>,
    inner: oleafly_agent::ToolRunner,
) -> oleafly_agent::ToolRunner {
    let allowed = std::sync::Arc::new(allowed);
    std::sync::Arc::new(move |call| {
        let allowed = allowed.clone();
        let inner = inner.clone();
        Box::pin(async move {
            if !allowed.contains(&call.name) {
                return tool_error(&format!("Unknown tool: {}", call.name));
            }
            inner(call).await
        })
    })
}

struct InterruptedRunPersist {
    thread_id: Option<String>,
    recorder: Option<std::sync::Arc<Mutex<oleafly_agent::items::TurnRecorder>>>,
    root: std::path::PathBuf,
    project: String,
    settled: bool,
}

impl Drop for InterruptedRunPersist {
    fn drop(&mut self) {
        if self.settled {
            return;
        }
        let (Some(thread_id), Some(shared)) = (&self.thread_id, &self.recorder) else {
            return;
        };
        if let Ok(mut recorder) = shared.lock() {
            recorder.mark_interrupted();
            let record = recorder.snapshot().clone();
            if crate::rollout::append_turn(&self.root, thread_id, &record).is_ok() {
                if let Ok(turns) = crate::rollout::read_turns(&self.root, thread_id) {
                    let _ = crate::library_db::resync_thread(
                        &self.root,
                        thread_id,
                        &self.project,
                        &turns,
                    );
                }
            }
        }
    }
}

struct PendingToolGuard<R: tauri::Runtime> {
    handle: tauri::AppHandle<R>,
    key: String,
    generation: u64,
    sink: tauri::ipc::Channel<AgentEvent>,
    reply_id: String,
    deadline: oleafly_agent::ToolDeadline,
    settled: bool,
}

impl<R: tauri::Runtime> Drop for PendingToolGuard<R> {
    fn drop(&mut self) {
        let state = self.handle.state::<AgentState>();
        remove_pending_tool(state.inner(), &self.key, self.generation);
        if self.settled {
            return;
        }
        let reason = if self.deadline.has_expired() {
            oleafly_agent::ToolWithdrawal::TimedOut
        } else {
            oleafly_agent::ToolWithdrawal::Cancelled
        };
        let _ = self.sink.send(AgentEvent::ToolRequestWithdrawn {
            id: std::mem::take(&mut self.reply_id),
            reason,
        });
    }
}

fn with_pending_deadline(
    state: &AgentState,
    request_id: &str,
    call_id: &str,
    apply: impl FnOnce(&oleafly_agent::ToolDeadline),
) {
    if let Some(pending) = lock_or_recover(&state.pending_tools).get(&tool_key(request_id, call_id))
    {
        apply(&pending.deadline);
    }
}

#[tauri::command]
pub fn agent_tool_waiting(state: State<'_, AgentState>, request_id: String, call_id: String) {
    with_pending_deadline(
        &state,
        &request_id,
        &call_id,
        oleafly_agent::ToolDeadline::pause,
    );
}

#[tauri::command]
pub fn agent_tool_started(state: State<'_, AgentState>, request_id: String, call_id: String) {
    with_pending_deadline(
        &state,
        &request_id,
        &call_id,
        oleafly_agent::ToolDeadline::start,
    );
}

#[tauri::command]
pub fn agent_tool_result(
    state: State<'_, AgentState>,
    request_id: String,
    call_id: String,
    mut output: ToolOutput,
) {
    if let Some(english) = crate::app_error::english_tool_output(&output.output) {
        output.output = english;
    }
    let key = tool_key(&request_id, &call_id);
    let pending = { lock_or_recover(&state.pending_tools).remove(&key) };
    let Some(pending) = pending else {
        if cfg!(debug_assertions) {
            eprintln!("agent: dropped the result of withdrawn tool call {call_id}");
        }
        return;
    };
    let denied = pending.project_id.as_deref().is_some_and(|project| {
        crate::paths::oleafly_root().is_ok_and(|root| {
            crate::approvals::effective_decision_for(&root, project, &pending.tool_name)
                == Some(crate::approvals::ToolDecision::Deny)
        })
    });
    let output = if denied {
        tool_error("this tool is denied for this project in approval settings")
    } else {
        output
    };
    let _ = pending
        .sender
        .send(oleafly_agent::bound_tool_output(output));
}

const COMMAND_WITHDRAWN: &str = "the command was not run because its request was withdrawn";
const TOOL_CALL_WITHDRAWN: &str = "the tool was not run because its request was withdrawn";

pub(crate) fn require_pending_command(
    state: &AgentState,
    owner: &str,
    call_id: Option<&str>,
    command: &str,
) -> Result<(), String> {
    let command = command.trim();
    let pending = is_pending_call(state, owner, call_id, |tool| {
        let asked = tool
            .command
            .as_ref()
            .filter(|asked| asked.command == command)?;
        Some(asked.owner.as_deref())
    });
    if pending {
        Ok(())
    } else {
        Err(COMMAND_WITHDRAWN.to_string())
    }
}

pub(crate) fn require_pending_tool_call(
    state: &AgentState,
    owner: &str,
    call_id: Option<&str>,
    tool_name: &str,
    arguments: &serde_json::Value,
) -> Result<(), String> {
    let pending = is_pending_call(state, owner, call_id, |tool| {
        let asked = tool.mcp_arguments.as_ref()?;
        (tool.tool_name == tool_name && same_arguments(asked, arguments)).then_some(None)
    });
    if pending {
        Ok(())
    } else {
        Err(TOOL_CALL_WITHDRAWN.to_string())
    }
}

fn is_pending_call(
    state: &AgentState,
    owner: &str,
    call_id: Option<&str>,
    asked_by: impl Fn(&PendingTool) -> Option<Option<&str>>,
) -> bool {
    let generation = active_generation(state, owner);
    if call_id.is_none() && generation.is_none() {
        return true;
    }
    let run_prefix = tool_key(owner, "");
    let own_key = call_id.map(|id| tool_key(owner, id));
    let call_suffix = call_id.map(|id| tool_key("", id));
    let pending = lock_or_recover(&state.pending_tools);
    let mut matching = pending.iter().filter(|(key, tool)| {
        let Some(asker) = asked_by(tool) else {
            return false;
        };
        let in_run = Some(tool.generation) == generation && key.starts_with(&run_prefix);
        match (&own_key, &call_suffix) {
            (Some(own_key), Some(suffix)) => {
                (in_run && *key == own_key)
                    || (asker == Some(owner) && key.ends_with(suffix.as_str()))
            }
            _ => in_run && asker.is_none(),
        }
    });
    matches!((matching.next(), matching.next()), (Some(_), None))
}

fn same_arguments(asked: &serde_json::Value, sent: &serde_json::Value) -> bool {
    use serde_json::Value;
    match (asked, sent) {
        (Value::Number(asked), Value::Number(sent)) => asked.as_f64() == sent.as_f64(),
        (Value::Array(asked), Value::Array(sent)) => {
            asked.len() == sent.len()
                && asked
                    .iter()
                    .zip(sent)
                    .all(|(asked, sent)| same_arguments(asked, sent))
        }
        (Value::Object(asked), Value::Object(sent)) => {
            asked.len() == sent.len()
                && asked.iter().all(|(key, asked)| {
                    sent.get(key)
                        .is_some_and(|sent| same_arguments(asked, sent))
                })
        }
        _ => asked == sent,
    }
}

fn tool_key(request_id: &str, call_id: &str) -> String {
    format!("{request_id}\u{1f}{call_id}")
}

fn tool_reply_id(generation: u64, sequence: u64, provider_call_id: &str) -> String {
    format!("tool-{generation}-{sequence}-{provider_call_id}")
}

fn remove_pending_tool(state: &AgentState, key: &str, generation: u64) {
    let mut pending = lock_or_recover(&state.pending_tools);
    let owned = pending
        .get(key)
        .map(|tool| tool.generation == generation)
        .unwrap_or(false);
    if owned {
        pending.remove(key);
    }
}

fn drop_pending_tools(state: &AgentState, request_id: &str, generation: Option<u64>) {
    let prefix = format!("{request_id}\u{1f}");
    lock_or_recover(&state.pending_tools).retain(|key, tool| {
        let matching_generation = generation
            .map(|generation| generation == tool.generation)
            .unwrap_or(true);
        !(key.starts_with(&prefix) && matching_generation)
    });
}

fn sanitized_run_config(config: Option<RunConfig>) -> RunConfig {
    let mut config = config.unwrap_or_default();
    config.max_steps = config.max_steps.clamp(1, MAX_RUN_STEPS);
    config.max_retries = config.max_retries.min(MAX_RUN_RETRIES);
    config.retry_base_ms = config
        .retry_base_ms
        .clamp(MIN_RETRY_BASE_MS, MAX_RETRY_BASE_MS);
    config.allow_long_runs = false;
    config.max_duration_ms = None;
    config
}

fn endpoint_override_allowed(
    projected: &ProviderConfig,
    provider_id: &str,
    key_supplied: bool,
    base_url: &Option<String>,
) -> bool {
    if base_url.is_none() || key_supplied {
        return true;
    }
    let stored = projected
        .keys
        .get(provider_id)
        .map(|k| !k.trim().is_empty())
        .unwrap_or(false);
    !stored
}

#[tauri::command]
pub async fn agent_list_models(
    state: State<'_, AgentState>,
    provider_id: String,
    key: Option<String>,
    base_url: Option<String>,
) -> Result<Vec<crate::ai_model_registry::ProviderModel>, String> {
    let _request_slot = acquire_request_slot(state.inner())?;
    let (projected, probes) = projected_provider_config(&provider_id, key, base_url).await?;
    let resolved = oleafly_agent::provider::resolve_for_model_listing(&projected, &provider_id)
        .map_err(|e| e.to_string())?;
    let client = state.client()?;
    let available = oleafly_agent::list_models(&client, &resolved)
        .await
        .map_err(tagged)?;
    let thinking = crate::ai_model_registry::labelled_thinking(&resolved.provider_id, &available);
    let registry = crate::ai_model_registry::load_registry(&client).await;
    let snapshot = tauri::async_runtime::spawn_blocking(crate::ai_model_metadata::snapshot)
        .await
        .map_err(|e| e.to_string())?;
    crate::ai_model_metadata::schedule_background_refresh(client);
    let mut models = crate::ai_model_registry::classify(
        &registry,
        &resolved.provider_id,
        available,
        &probes,
        &snapshot,
    );
    crate::ai_model_registry::mark_switchable_thinking(&mut models, &thinking);
    Ok(models)
}

async fn projected_provider_config(
    provider_id: &str,
    key: Option<String>,
    base_url: Option<String>,
) -> Result<(ProviderConfig, BTreeMap<String, ModelProbe>), String> {
    let cfg = tauri::async_runtime::spawn_blocking(crate::config::read_config)
        .await
        .map_err(|e| e.to_string())??;
    let mut projected = provider_config(&cfg);
    let supplied_key = key.filter(|k| !k.trim().is_empty());
    let base_url = base_url.filter(|b| !b.trim().is_empty());

    if !endpoint_override_allowed(&projected, provider_id, supplied_key.is_some(), &base_url) {
        return Err(format!(
            "Re-enter the API key to change the endpoint for {provider_id}."
        ));
    }

    if let Some(key) = supplied_key {
        projected.keys.insert(provider_id.to_string(), key);
    }
    if let Some(base_url) = base_url {
        match projected.custom.iter_mut().find(|c| c.id == provider_id) {
            Some(existing) => existing.base_url = base_url,
            None => projected.custom.push(oleafly_agent::CustomProvider {
                id: provider_id.to_string(),
                base_url,
                key_optional: true,
                reasoning_effort: false,
            }),
        }
    }
    Ok((projected, cfg.ai_model_probes))
}

const PROBE_TOOL: &str = "ping";
const PROBE_MAX_OUTPUT_TOKENS: u32 = 2_048;
const PROBE_TIMEOUT: Duration = Duration::from_secs(30);
const SELF_HOSTED_PROBE_TIMEOUT: Duration = Duration::from_secs(120);
const PROBE_TIMEOUT_REASON: &str = "The model did not answer before the probe timed out.";
const PROBE_UNREACHABLE_REASON: &str = "The provider could not be reached.";
const PROBE_UNREADABLE_REASON: &str = "The provider sent a response the assistant could not read.";
const PROBE_UNCONFIGURED_REASON: &str = "The provider is not configured for this model.";
const PROBE_CANCELLED_REASON: &str = "The probe was cancelled before the model answered.";
const PROBE_REJECTED_PREFIX: &str = "The provider rejected the credential with HTTP ";
const PROBE_STATUS_PREFIX: &str = "The provider answered the probe with HTTP ";
const PROBE_VERIFIED_REASON: &str = "The model called the ping tool.";
const PROBE_OUTPUT_LIMIT_REASON: &str = "The model ran out of output before calling the tool.";
const PROBE_REPLAY_REASON: &str = "The model could not reuse its own reasoning on the next step.";
const PROBE_EFFORT_REASON: &str = "The server rejected the reasoning_effort field. Turn off Send reasoning effort for this provider and test again.";

#[tauri::command]
pub async fn agent_probe_model(
    state: State<'_, AgentState>,
    provider_id: String,
    model_id: String,
    key: Option<String>,
    base_url: Option<String>,
) -> Result<ModelProbe, String> {
    let _request_slot = acquire_request_slot(state.inner())?;
    let model_id = model_id.trim().to_string();
    if model_id.is_empty() {
        return Err("Choose a model to probe.".into());
    }
    let (projected, _) = projected_provider_config(&provider_id, key, base_url).await?;
    let mut resolved =
        oleafly_agent::provider::resolve_for_probe(&projected, &provider_id, &model_id)
            .map_err(|e| e.to_string())?;
    oleafly_agent::apply_custom_effort(&mut resolved, &projected.custom);
    let client = state.client()?;
    probe_and_record(&client, &resolved, probe_timeout(&resolved)).await
}

async fn probe_and_record(
    client: &reqwest::Client,
    resolved: &oleafly_agent::Resolved,
    timeout: Duration,
) -> Result<ModelProbe, String> {
    let probe = probe_model(client, resolved, timeout)
        .await
        .map_err(|error| probe_failure_message(&error))?;
    let stored = probe.clone();
    let probe_key = crate::config::model_probe_key(&resolved.provider_id, &resolved.model_id);
    tauri::async_runtime::spawn_blocking(move || {
        crate::config::update_config(|cfg| {
            cfg.ai_model_probes.insert(probe_key, stored);
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(probe)
}

fn probe_timeout(resolved: &oleafly_agent::Resolved) -> Duration {
    if resolved.is_self_hosted() {
        SELF_HOSTED_PROBE_TIMEOUT
    } else {
        PROBE_TIMEOUT
    }
}

#[tauri::command]
pub async fn agent_web_search_ready(
    provider_id: String,
    model_id: String,
    project_id: Option<String>,
) -> Result<bool, String> {
    let model_id = model_id.trim().to_string();
    let (projected, _) = projected_provider_config(&provider_id, None, None).await?;
    let native = oleafly_agent::provider::resolve_for_probe(&projected, &provider_id, &model_id)
        .map(|resolved| {
            oleafly_agent::native_web(
                &resolved.provider_id,
                &resolved.wire,
                &resolved.model_id,
                Some(oleafly_agent::WebTools {
                    search: true,
                    fetch: false,
                }),
            )
            .search
        })
        .unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        let hosted = run_trusted(
            project_id
                .as_deref()
                .filter(|id| crate::paths::validate_project_id(id).is_ok()),
        );
        (native && hosted) || web::configured_search_key().is_some()
    })
    .await
    .map_err(|e| e.to_string())
}

fn probe_request(timeout: Duration) -> CompletionRequest {
    let timeout_ms = u64::try_from(timeout.as_millis()).unwrap_or(u64::MAX);
    CompletionRequest {
        system: Some(
            "You are checking whether tool calls work. Call the ping tool once and write nothing else."
                .into(),
        ),
        messages: vec![oleafly_agent::Message::user("Call the ping tool now.")],
        max_tokens: Some(PROBE_MAX_OUTPUT_TOKENS),
        effort: Some(oleafly_agent::Effort::Low),
        timeout_ms: Some(timeout_ms),
        idle_timeout_ms: Some(timeout_ms),
        tools: vec![oleafly_agent::ToolSchema {
            name: PROBE_TOOL.into(),
            description: "Confirms that tool calls reach the assistant. Takes no arguments.".into(),
            input_schema: serde_json::json!({
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }),
        }],
        session_id: Some(oleafly_agent::complete::new_session_id()),
        ..CompletionRequest::default()
    }
}

pub(crate) async fn probe_model(
    client: &reqwest::Client,
    resolved: &oleafly_agent::Resolved,
    timeout: Duration,
) -> Result<ModelProbe, oleafly_agent::AgentError> {
    let request = probe_request(timeout);
    let outcome = probe_stream(client, resolved, &request, timeout).await?;
    let (verdict, reason) = match outcome {
        Err(error) if turned_down_custom_effort(resolved, &request, &error) => {
            let plain = CompletionRequest {
                effort: None,
                ..request.clone()
            };
            match probe_stream(client, resolved, &plain, timeout).await? {
                Ok(_) => (ProbeVerdict::Blocked, PROBE_EFFORT_REASON.to_string()),
                Err(error) => (
                    ProbeVerdict::Blocked,
                    model_verdict_reason(resolved, error)?,
                ),
            }
        }
        Err(error) => (
            ProbeVerdict::Blocked,
            model_verdict_reason(resolved, error)?,
        ),
        Ok(outcome) => {
            let judged = judge_probe_outcome(&outcome.tool_calls, outcome.stop_reason.as_deref());
            if judged.0 == ProbeVerdict::Verified && replays_reasoning(resolved, &outcome) {
                match probe_follow_up(client, resolved, &request, &outcome, timeout).await? {
                    None => judged,
                    Some(reason) => (ProbeVerdict::Blocked, reason),
                }
            } else {
                judged
            }
        }
    };
    Ok(ModelProbe {
        verdict,
        reason,
        probed_at: unix_time_ms(),
    })
}

async fn probe_stream(
    client: &reqwest::Client,
    resolved: &oleafly_agent::Resolved,
    request: &CompletionRequest,
    timeout: Duration,
) -> Result<
    Result<oleafly_agent::StreamOutcome, oleafly_agent::AgentError>,
    oleafly_agent::AgentError,
> {
    tokio::time::timeout(
        timeout,
        oleafly_agent::stream_completion(client, resolved, request, |_| {}),
    )
    .await
    .map_err(|_| oleafly_agent::AgentError::Timeout)
}

fn turned_down_custom_effort(
    resolved: &oleafly_agent::Resolved,
    request: &CompletionRequest,
    error: &oleafly_agent::AgentError,
) -> bool {
    matches!(
        error,
        oleafly_agent::AgentError::Provider {
            status: 400 | 422,
            ..
        }
    ) && oleafly_agent::sends_custom_effort(resolved, request.effort)
}

/// Whether the next step would send the model's thinking back to it: the
/// Anthropic wire replays its thinking blocks, and chat wires replay the
/// reasoning text for the providers that expect it.
fn replays_reasoning(
    resolved: &oleafly_agent::Resolved,
    outcome: &oleafly_agent::StreamOutcome,
) -> bool {
    use oleafly_agent::{ContentPart, Wire};
    let content = oleafly_agent::assistant_message(outcome).content;
    match resolved.wire {
        Wire::Anthropic { .. } => content.iter().any(|part| {
            matches!(
                part,
                ContentPart::Thinking { .. } | ContentPart::RedactedThinking { .. }
            )
        }),
        Wire::OpenAiChat { .. } => {
            oleafly_agent::replays_reasoning(resolved)
                && content
                    .iter()
                    .any(|part| matches!(part, ContentPart::Reasoning { .. }))
        }
        _ => false,
    }
}

async fn probe_follow_up(
    client: &reqwest::Client,
    resolved: &oleafly_agent::Resolved,
    first: &CompletionRequest,
    outcome: &oleafly_agent::StreamOutcome,
    timeout: Duration,
) -> Result<Option<String>, oleafly_agent::AgentError> {
    let Some(call) = outcome.tool_calls.first() else {
        return Ok(Some(PROBE_REPLAY_REASON.into()));
    };
    let mut request = first.clone();
    request
        .messages
        .push(oleafly_agent::assistant_message(outcome));
    request.messages.push(oleafly_agent::Message {
        role: oleafly_agent::Role::User,
        content: vec![oleafly_agent::ContentPart::tool_result(
            call.id.clone(),
            call.name.clone(),
            "pong",
        )],
    });
    let next = tokio::time::timeout(
        timeout,
        oleafly_agent::stream_completion(client, resolved, &request, |_| {}),
    )
    .await;
    match next {
        Err(_) => Err(oleafly_agent::AgentError::Timeout),
        Ok(Err(error)) => model_verdict_reason(resolved, error).map(Some),
        Ok(Ok(next)) => {
            let dropped = next.input_transformations.iter().any(|entry| {
                entry.get("reason").and_then(serde_json::Value::as_str)
                    == Some("prefix_binding_mismatch")
            });
            Ok(dropped.then(|| PROBE_REPLAY_REASON.to_string()))
        }
    }
}

fn probe_error_reason(error: &oleafly_agent::AgentError) -> String {
    use oleafly_agent::AgentError;
    match error {
        AgentError::Timeout => PROBE_TIMEOUT_REASON.into(),
        AgentError::Provider { status, .. } if error.kind() == "auth" => {
            format!("{PROBE_REJECTED_PREFIX}{status}.")
        }
        AgentError::Provider { status, .. } => format!("{PROBE_STATUS_PREFIX}{status}."),
        AgentError::Transport(_) => PROBE_UNREACHABLE_REASON.into(),
        AgentError::Decode(_) => PROBE_UNREADABLE_REASON.into(),
        AgentError::NotConfigured(_) => PROBE_UNCONFIGURED_REASON.into(),
        AgentError::Cancelled => PROBE_CANCELLED_REASON.into(),
    }
}

/// The error a failed probe returns to the webview, tagged like the other
/// agent commands. It carries the plain reason, never the provider's own
/// message, which can echo the credential.
fn probe_failure_message(error: &oleafly_agent::AgentError) -> String {
    format!("[{}] {}", error.kind(), probe_error_reason(error))
}

fn probe_status_is_transient(status: u16) -> bool {
    matches!(status, 401 | 403 | 404 | 408 | 429) || status >= 500
}

fn probe_error_is_transient(error: &oleafly_agent::AgentError) -> bool {
    use oleafly_agent::AgentError;
    match error {
        AgentError::Provider { status, .. } => probe_status_is_transient(*status),
        AgentError::Timeout
        | AgentError::Transport(_)
        | AgentError::Decode(_)
        | AgentError::NotConfigured(_)
        | AgentError::Cancelled => true,
    }
}

fn blocking_probe_reason(
    error: oleafly_agent::AgentError,
) -> Result<String, oleafly_agent::AgentError> {
    if probe_error_is_transient(&error) {
        Err(error)
    } else {
        Ok(probe_error_reason(&error))
    }
}

/// OpenCode answers HTTP 400 when its gateway turns a request away, as it did
/// every request without a session id, so a 400 from it says nothing about
/// whether the model can use tools.
fn gateway_refused(resolved: &oleafly_agent::Resolved, error: &oleafly_agent::AgentError) -> bool {
    error.status() == Some(400)
        && oleafly_agent::wire::is_opencode_endpoint(resolved.wire.base_url())
}

fn model_verdict_reason(
    resolved: &oleafly_agent::Resolved,
    error: oleafly_agent::AgentError,
) -> Result<String, oleafly_agent::AgentError> {
    if gateway_refused(resolved, &error) {
        Err(error)
    } else {
        blocking_probe_reason(error)
    }
}

/// The reason a check recorded when the provider answered HTTP 400.
pub(crate) fn is_bad_request_probe_reason(reason: &str) -> bool {
    reason
        .strip_prefix(PROBE_STATUS_PREFIX)
        .is_some_and(|rest| rest == "400.")
}

pub(crate) fn is_transient_probe_reason(reason: &str) -> bool {
    if [
        PROBE_TIMEOUT_REASON,
        PROBE_UNREACHABLE_REASON,
        PROBE_UNREADABLE_REASON,
        PROBE_UNCONFIGURED_REASON,
        PROBE_CANCELLED_REASON,
    ]
    .contains(&reason)
    {
        return true;
    }
    if reason.starts_with(PROBE_REJECTED_PREFIX) {
        return true;
    }
    reason
        .strip_prefix(PROBE_STATUS_PREFIX)
        .and_then(|rest| rest.strip_suffix('.'))
        .and_then(|status| status.parse::<u16>().ok())
        .is_some_and(probe_status_is_transient)
}

fn probe_arguments_are_valid(arguments: &str) -> bool {
    arguments.trim().is_empty()
        || matches!(
            serde_json::from_str::<serde_json::Value>(arguments),
            Ok(serde_json::Value::Object(_))
        )
}

fn judge_probe_outcome(
    calls: &[oleafly_agent::ToolCall],
    stop_reason: Option<&str>,
) -> (ProbeVerdict, String) {
    if calls.is_empty() && oleafly_agent::stream::is_output_limit_stop(stop_reason) {
        return (ProbeVerdict::Blocked, PROBE_OUTPUT_LIMIT_REASON.into());
    }
    judge_probe_calls(calls)
}

fn judge_probe_calls(calls: &[oleafly_agent::ToolCall]) -> (ProbeVerdict, String) {
    match calls {
        [] => (
            ProbeVerdict::Blocked,
            "The model answered without calling the tool.".into(),
        ),
        [call] if call.name != PROBE_TOOL => (
            ProbeVerdict::Blocked,
            "The model called a tool that was not offered.".into(),
        ),
        [call] if !probe_arguments_are_valid(&call.arguments) => (
            ProbeVerdict::Blocked,
            "The model sent a malformed tool call.".into(),
        ),
        [_] => (ProbeVerdict::Verified, PROBE_VERIFIED_REASON.into()),
        _ => (
            ProbeVerdict::Blocked,
            "The model made more than one tool call for a single request.".into(),
        ),
    }
}

fn unix_time_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

fn resolve_with(
    cfg: &AppConfig,
    provider_override: Option<ProviderOverride>,
) -> Result<oleafly_agent::Resolved, String> {
    let projected = provider_config(cfg);
    let mut resolved = match provider_override {
        Some(o) => {
            oleafly_agent::provider::resolve_specific(&projected, &o.provider_id, &o.model_id)
        }
        None => oleafly_agent::resolve(&projected),
    }
    .map_err(|e| e.to_string())?;
    let stored = cfg
        .ai_provider_models
        .get(&resolved.provider_id)
        .and_then(|models| models.iter().find(|model| model.id == resolved.model_id))
        .and_then(|model| model.metadata.as_ref());
    resolved.caps = crate::ai_model_metadata::model_caps(
        &crate::ai_model_metadata::snapshot(),
        stored,
        &resolved.provider_id,
        &resolved.model_id,
    );
    oleafly_agent::apply_custom_effort(&mut resolved, &projected.custom);
    Ok(resolved)
}

const RESOLVED_TTL: Duration = Duration::from_secs(30);
const RESOLVED_ENTRIES: usize = 4;

type ResolveStamp = Vec<(std::path::PathBuf, Option<(std::time::SystemTime, u64)>)>;

struct CachedResolve {
    stamp: ResolveStamp,
    provider_override: Option<ProviderOverride>,
    at: std::time::Instant,
    resolved: oleafly_agent::Resolved,
}

struct ResolvedCache {
    entries: Vec<CachedResolve>,
}

impl ResolvedCache {
    const fn new() -> Self {
        Self {
            entries: Vec::new(),
        }
    }

    fn get(
        &mut self,
        stamp: &ResolveStamp,
        provider_override: Option<&ProviderOverride>,
    ) -> Option<oleafly_agent::Resolved> {
        self.entries
            .retain(|entry| entry.at.elapsed() < RESOLVED_TTL && &entry.stamp == stamp);
        self.entries
            .iter()
            .find(|entry| entry.provider_override.as_ref() == provider_override)
            .map(|entry| entry.resolved.clone())
    }

    fn put(
        &mut self,
        stamp: ResolveStamp,
        provider_override: Option<ProviderOverride>,
        resolved: oleafly_agent::Resolved,
    ) {
        self.entries
            .retain(|entry| entry.provider_override != provider_override);
        if self.entries.len() == RESOLVED_ENTRIES {
            self.entries.remove(0);
        }
        self.entries.push(CachedResolve {
            stamp,
            provider_override,
            at: std::time::Instant::now(),
            resolved,
        });
    }
}

static RESOLVED: Mutex<ResolvedCache> = Mutex::new(ResolvedCache::new());

pub(crate) fn forget_resolved_providers() {
    lock_or_recover(&RESOLVED).entries.clear();
}

fn resolve_stamp() -> Result<ResolveStamp, String> {
    let paths = [
        crate::config::config_path()?,
        crate::secrets::store()?.path_of(oleafly_secrets::SecretFile::Ai),
    ];
    Ok(paths
        .into_iter()
        .map(|path| {
            let seen = std::fs::metadata(&path)
                .ok()
                .and_then(|meta| Some((meta.modified().ok()?, meta.len())));
            (path, seen)
        })
        .collect())
}

fn resolve_for(
    provider_override: Option<ProviderOverride>,
) -> Result<oleafly_agent::Resolved, String> {
    let stamp = resolve_stamp()?;
    if let Some(resolved) = lock_or_recover(&RESOLVED).get(&stamp, provider_override.as_ref()) {
        return Ok(resolved);
    }
    let cfg = crate::config::read_config()?;
    let resolved = resolve_with(&cfg, provider_override.clone())?;
    lock_or_recover(&RESOLVED).put(stamp, provider_override, resolved.clone());
    Ok(resolved)
}

fn resolve_for_run(
    provider_override: Option<ProviderOverride>,
    has_tools: bool,
) -> Result<oleafly_agent::Resolved, String> {
    let cfg = crate::config::read_config()?;
    let resolved = resolve_with(&cfg, provider_override)?;
    let registry = crate::ai_model_registry::current_registry();
    let snapshot = crate::ai_model_metadata::snapshot();
    match crate::ai_model_registry::run_refusal(
        &registry,
        &resolved.provider_id,
        &resolved.model_id,
        &cfg.ai_model_probes,
        &snapshot,
        has_tools,
    ) {
        Some(refusal) => Err(refusal),
        None => Ok(resolved),
    }
}

async fn resolve_for_run_off_thread(
    provider_override: Option<ProviderOverride>,
    has_tools: bool,
) -> Result<oleafly_agent::Resolved, String> {
    tauri::async_runtime::spawn_blocking(move || resolve_for_run(provider_override, has_tools))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
pub(crate) fn register_steer_for_test(
    state: &AgentState,
    request_id: &str,
    handle: oleafly_agent::SteerHandle,
) {
    register_run_steer_for_test(
        state,
        request_id,
        RunSteer {
            handle,
            media: None,
            web: None,
        },
    );
}

#[cfg(test)]
pub(crate) fn register_run_steer_for_test(state: &AgentState, request_id: &str, steer: RunSteer) {
    lock_or_recover(&state.steer_senders).insert(
        request_id.to_string(),
        RunResource {
            generation: 0,
            value: steer,
        },
    );
}

#[cfg(test)]
pub(crate) fn register_manager_for_test(
    state: &AgentState,
    request_id: &str,
    manager: std::sync::Arc<SubagentManager>,
) {
    lock_or_recover(&state.subagent_managers).insert(
        request_id.to_string(),
        RunResource {
            generation: 0,
            value: manager,
        },
    );
}

#[cfg(test)]
pub(crate) fn register_token_for_test(
    state: &AgentState,
    request_id: &str,
    token: oleafly_agent::CancellationToken,
) {
    lock_or_recover(&state.run_tokens).insert(
        request_id.to_string(),
        RunResource {
            generation: 0,
            value: token,
        },
    );
}

#[cfg(test)]
#[path = "agent_tests.rs"]
mod tests;

#[cfg(test)]
mod probe_tests {
    use super::*;
    use axum::http::{header, StatusCode};
    use axum::routing::post;
    use axum::{Json, Router};
    use std::sync::Arc;

    const SECRET: &str = "sk-probe-secret-value";
    const SSE: &str = "text/event-stream";
    const JSON: &str = "application/json";

    type SeenRequests = Arc<Mutex<Vec<serde_json::Value>>>;

    async fn serve(
        status: StatusCode,
        content_type: &'static str,
        body: &str,
        delay: Duration,
    ) -> (
        oleafly_agent::Resolved,
        SeenRequests,
        tokio::task::JoinHandle<()>,
    ) {
        let seen: SeenRequests = Arc::new(Mutex::new(Vec::new()));
        let recorder = seen.clone();
        let body = body.to_string();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let app = Router::new().route(
            "/v1/chat/completions",
            post(move |Json(request): Json<serde_json::Value>| {
                recorder.lock().unwrap().push(request);
                let body = body.clone();
                async move {
                    tokio::time::sleep(delay).await;
                    (status, [(header::CONTENT_TYPE, content_type)], body)
                }
            }),
        );
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let resolved = oleafly_agent::Resolved {
            provider_id: "gateway".into(),
            model_id: "probe-model".into(),
            credential: SECRET.into(),
            auth: Some(SECRET.into()),
            wire: oleafly_agent::Wire::OpenAiChat {
                base_url: format!("http://{address}/v1"),
                reasoning_content: false,
            },
            caps: oleafly_agent::ModelCaps::default(),
        };
        (resolved, seen, task)
    }

    fn tool_call_stream(name: &str, arguments: &str) -> String {
        let first = serde_json::json!({
            "choices": [{ "delta": { "tool_calls": [{
                "index": 0,
                "id": "call_1",
                "type": "function",
                "function": { "name": name, "arguments": arguments }
            }] } }]
        });
        format!(
            "data: {first}\n\ndata: {{\"choices\":[{{\"delta\":{{}},\"finish_reason\":\"tool_calls\"}}]}}\n\ndata: [DONE]\n\n"
        )
    }

    async fn try_probe_against(
        status: StatusCode,
        content_type: &'static str,
        body: &str,
        delay: Duration,
        timeout: Duration,
    ) -> (
        Result<ModelProbe, oleafly_agent::AgentError>,
        Vec<serde_json::Value>,
    ) {
        let (resolved, seen, server) = serve(status, content_type, body, delay).await;
        let client = oleafly_agent::build_client().unwrap();
        let probe = probe_model(&client, &resolved, timeout).await;
        server.abort();
        let requests = seen.lock().unwrap().clone();
        (probe, requests)
    }

    async fn probe_against(
        status: StatusCode,
        content_type: &'static str,
        body: &str,
        delay: Duration,
        timeout: Duration,
    ) -> (ModelProbe, Vec<serde_json::Value>) {
        let (probe, requests) = try_probe_against(status, content_type, body, delay, timeout).await;
        (probe.expect("the probe reached a verdict"), requests)
    }

    type SeenHeaders = Arc<Mutex<Vec<axum::http::HeaderMap>>>;

    async fn anthropic_probe_against(
        bodies: [String; 2],
    ) -> (
        ModelProbe,
        Vec<serde_json::Value>,
        Vec<axum::http::HeaderMap>,
    ) {
        let seen: SeenRequests = Arc::default();
        let seen_headers: SeenHeaders = Arc::default();
        let queue = Arc::new(Mutex::new(std::collections::VecDeque::from(bodies)));
        let (recorder, header_recorder) = (seen.clone(), seen_headers.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let app = Router::new().route(
            "/v1/messages",
            post(
                move |headers: axum::http::HeaderMap, Json(request): Json<serde_json::Value>| {
                    recorder.lock().unwrap().push(request);
                    header_recorder.lock().unwrap().push(headers);
                    let body = queue.lock().unwrap().pop_front().unwrap_or_default();
                    async move { (StatusCode::OK, [(header::CONTENT_TYPE, SSE)], body) }
                },
            ),
        );
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let resolved = oleafly_agent::Resolved {
            provider_id: "anthropic".into(),
            model_id: "claude-opus-5-5".into(),
            credential: SECRET.into(),
            auth: Some(SECRET.into()),
            wire: oleafly_agent::Wire::Anthropic {
                base_url: format!("http://{address}/v1"),
            },
            caps: oleafly_agent::ModelCaps::default(),
        };
        let client = oleafly_agent::build_client().unwrap();
        let probe = probe_model(&client, &resolved, Duration::from_secs(5))
            .await
            .expect("the probe reached a verdict");
        task.abort();
        let requests = seen.lock().unwrap().clone();
        let headers = seen_headers.lock().unwrap().clone();
        (probe, requests, headers)
    }

    fn sse(events: &[serde_json::Value]) -> String {
        events
            .iter()
            .map(|event| {
                format!(
                    "event: {}\ndata: {event}\n\n",
                    event["type"].as_str().unwrap()
                )
            })
            .collect()
    }

    fn thinking_ping_sse() -> String {
        sse(&[
            serde_json::json!({"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"usage":{"input_tokens":12,"output_tokens":0}}}),
            serde_json::json!({"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":""}}),
            serde_json::json!({"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig"}}),
            serde_json::json!({"type":"content_block_stop","index":0}),
            serde_json::json!({"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"ping","input":{}}}),
            serde_json::json!({"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{}"}}),
            serde_json::json!({"type":"content_block_stop","index":1}),
            serde_json::json!({"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":9}}),
            serde_json::json!({"type":"message_stop"}),
        ])
    }

    fn text_sse(transformations: serde_json::Value) -> String {
        sse(&[
            serde_json::json!({"type":"message_start","message":{"id":"msg_2","type":"message","role":"assistant","content":[],"usage":{"input_tokens":30,"output_tokens":0},"input_transformations":transformations}}),
            serde_json::json!({"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}),
            serde_json::json!({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"pong received"}}),
            serde_json::json!({"type":"content_block_stop","index":0}),
            serde_json::json!({"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}),
            serde_json::json!({"type":"message_stop"}),
        ])
    }

    #[tokio::test]
    async fn anthropic_probes_replay_their_own_thinking_on_a_follow_up() {
        let (probe, requests, headers) =
            anthropic_probe_against([thinking_ping_sse(), text_sse(serde_json::json!([]))]).await;
        assert_eq!(probe.verdict, ProbeVerdict::Verified, "{}", probe.reason);
        assert_eq!(requests.len(), 2);
        assert_eq!(
            requests[1]["messages"][1]["content"][0],
            serde_json::json!({"type":"thinking","thinking":"","signature":"sig"})
        );
        assert_eq!(
            requests[1]["thinking"]["block_binding"]["prefix_mismatch_behavior"],
            "drop_block"
        );
        assert_eq!(
            headers[1].get("anthropic-beta").unwrap(),
            "thinking-binding-controls-2026-08-01"
        );
        assert!(headers[0].get("anthropic-beta").is_none());
    }

    #[tokio::test]
    async fn a_dropped_thinking_block_blocks_the_model() {
        let (probe, _, _) = anthropic_probe_against([
            thinking_ping_sse(),
            text_sse(serde_json::json!([{
                "type": "thinking_dropped",
                "path": "messages.1.content.0",
                "reason": "prefix_binding_mismatch"
            }])),
        ])
        .await;
        assert_eq!(
            (probe.verdict, probe.reason.as_str()),
            (ProbeVerdict::Blocked, PROBE_REPLAY_REASON)
        );
    }

    async fn deepseek_probe_against(
        replies: [(StatusCode, &'static str, String); 2],
    ) -> (ModelProbe, Vec<serde_json::Value>) {
        let seen: SeenRequests = Arc::default();
        let recorder = seen.clone();
        let queue = Arc::new(Mutex::new(std::collections::VecDeque::from(replies)));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let app = Router::new().route(
            "/chat/completions",
            post(move |Json(request): Json<serde_json::Value>| {
                recorder.lock().unwrap().push(request);
                let (status, content_type, body) = queue.lock().unwrap().pop_front().unwrap_or((
                    StatusCode::INTERNAL_SERVER_ERROR,
                    JSON,
                    String::new(),
                ));
                async move { (status, [(header::CONTENT_TYPE, content_type)], body) }
            }),
        );
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let resolved = oleafly_agent::Resolved {
            provider_id: "deepseek".into(),
            model_id: "deepseek-flash".into(),
            credential: SECRET.into(),
            auth: Some(SECRET.into()),
            wire: oleafly_agent::Wire::OpenAiChat {
                base_url: format!("http://{address}"),
                reasoning_content: true,
            },
            caps: oleafly_agent::ModelCaps::from_metadata_json(&serde_json::json!({
                "reasoning": true,
                "reasoningOptions": [{"type":"toggle"},{"type":"effort","values":["low","high","max"]}]
            })),
        };
        let client = oleafly_agent::build_client().unwrap();
        let probe = probe_model(&client, &resolved, Duration::from_secs(5))
            .await
            .expect("the probe reached a verdict");
        task.abort();
        let requests = seen.lock().unwrap().clone();
        (probe, requests)
    }

    fn reasoned_ping_stream() -> String {
        let reasoning = serde_json::json!({
            "choices": [{ "delta": { "reasoning_content": "The user wants a ping." } }]
        });
        format!("data: {reasoning}\n\n{}", tool_call_stream("ping", "{}"))
    }

    #[tokio::test]
    async fn a_reasoning_chat_model_that_rejects_its_replayed_reasoning_is_blocked() {
        let rejected = serde_json::json!({"error":{"message":"The reasoning_content in the thinking mode must be passed back to the API."}});
        let (probe, requests) = deepseek_probe_against([
            (StatusCode::OK, SSE, reasoned_ping_stream()),
            (StatusCode::BAD_REQUEST, JSON, rejected.to_string()),
        ])
        .await;
        assert_eq!(probe.verdict, ProbeVerdict::Blocked, "{}", probe.reason);
        assert_eq!(requests.len(), 2);
        assert_eq!(
            requests[1]["thinking"],
            serde_json::json!({"type":"enabled"})
        );
        assert_eq!(
            requests[1]["messages"][2]["reasoning_content"],
            "The user wants a ping."
        );
    }

    #[tokio::test]
    async fn a_reasoning_chat_model_that_accepts_its_replayed_reasoning_is_verified() {
        let answer = "data: {\"choices\":[{\"delta\":{\"content\":\"pong received\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
        let (probe, requests) = deepseek_probe_against([
            (StatusCode::OK, SSE, reasoned_ping_stream()),
            (StatusCode::OK, SSE, answer.to_string()),
        ])
        .await;
        assert_eq!(probe.verdict, ProbeVerdict::Verified, "{}", probe.reason);
        assert_eq!(requests.len(), 2);
    }

    #[test]
    fn the_probe_request_asks_for_low_effort() {
        assert_eq!(
            probe_request(PROBE_TIMEOUT).effort,
            Some(oleafly_agent::Effort::Low)
        );
    }

    #[test]
    fn the_probe_request_declares_one_tiny_tool_within_the_limits() {
        let request = probe_request(PROBE_TIMEOUT);
        assert_eq!(request.tools.len(), 1);
        assert_eq!(request.tools[0].name, "ping");
        assert_eq!(
            request.tools[0].input_schema["properties"],
            serde_json::json!({})
        );
        assert_eq!(request.max_tokens, Some(PROBE_MAX_OUTPUT_TOKENS));
        assert_eq!(request.timeout_ms, Some(30_000));
        assert_eq!(request.idle_timeout_ms, Some(30_000));
        assert_eq!(request.messages.len(), 1);
        oleafly_agent::validate_completion_request(&request).unwrap();
    }

    #[tokio::test]
    async fn a_single_ping_call_verifies_the_model() {
        let (probe, requests) = probe_against(
            StatusCode::OK,
            SSE,
            &tool_call_stream("ping", "{}"),
            Duration::ZERO,
            Duration::from_secs(5),
        )
        .await;

        assert_eq!(probe.verdict, ProbeVerdict::Verified);
        assert_eq!(probe.reason, PROBE_VERIFIED_REASON);
        assert!(probe.probed_at > 0);
        assert_eq!(requests.len(), 1);
        let sent = &requests[0];
        assert_eq!(sent["model"], "probe-model");
        assert_eq!(sent["max_tokens"], PROBE_MAX_OUTPUT_TOKENS);
        assert_eq!(sent["stream"], true);
        assert_eq!(sent["tools"].as_array().unwrap().len(), 1);
        assert_eq!(sent["tools"][0]["function"]["name"], "ping");
        assert!(sent["messages"]
            .as_array()
            .unwrap()
            .iter()
            .any(|message| message["role"] == "user"
                && message["content"].to_string().contains("ping")));
    }

    #[tokio::test]
    async fn an_empty_argument_string_still_counts_as_a_valid_ping() {
        let (probe, _) = probe_against(
            StatusCode::OK,
            SSE,
            &tool_call_stream("ping", ""),
            Duration::ZERO,
            Duration::from_secs(5),
        )
        .await;

        assert_eq!(probe.verdict, ProbeVerdict::Verified);
    }

    #[tokio::test]
    async fn a_text_answer_without_a_tool_call_blocks_the_model() {
        let body = "data: {\"choices\":[{\"delta\":{\"content\":\"pong\"}}]}\n\ndata: [DONE]\n\n";
        let (probe, _) = probe_against(
            StatusCode::OK,
            SSE,
            body,
            Duration::ZERO,
            Duration::from_secs(5),
        )
        .await;

        assert_eq!(probe.verdict, ProbeVerdict::Blocked);
        assert_eq!(probe.reason, "The model answered without calling the tool.");
    }

    #[tokio::test]
    async fn a_ping_written_as_reply_text_verifies_like_a_structured_one() {
        // Bonsai-4B through Lemonade's llama.cpp writes its call as text.
        let text_call = |text: &str| {
            let chunk = serde_json::json!({ "choices": [{ "delta": { "content": text } }] });
            format!(
                "data: {chunk}\n\ndata: {{\"choices\":[{{\"delta\":{{}},\"finish_reason\":\"stop\"}}]}}\n\ndata: [DONE]\n\n"
            )
        };
        for body in [
            text_call(r#"{"name": "ping", "arguments": {}} </tool_call>"#),
            text_call("<tool_call>\n{\"name\": \"ping\", \"arguments\": {}}\n</tool_call>"),
        ] {
            let (probe, _) = probe_against(
                StatusCode::OK,
                SSE,
                &body,
                Duration::ZERO,
                Duration::from_secs(5),
            )
            .await;
            assert_eq!(probe.verdict, ProbeVerdict::Verified, "{}", probe.reason);
        }

        let (probe, _) = probe_against(
            StatusCode::OK,
            SSE,
            &text_call(r#"{"name": "pong", "arguments": {}} </tool_call>"#),
            Duration::ZERO,
            Duration::from_secs(5),
        )
        .await;
        assert_eq!(probe.verdict, ProbeVerdict::Blocked);
        assert_eq!(probe.reason, "The model answered without calling the tool.");
    }

    #[tokio::test]
    async fn running_out_of_output_before_the_call_is_reported_as_such() {
        let body = "data: {\"choices\":[{\"delta\":{\"content\":\"Let me think about\"},\"finish_reason\":\"length\"}]}\n\ndata: [DONE]\n\n";
        let (probe, _) = probe_against(
            StatusCode::OK,
            SSE,
            body,
            Duration::ZERO,
            Duration::from_secs(5),
        )
        .await;

        assert_eq!(probe.verdict, ProbeVerdict::Blocked);
        assert_eq!(probe.reason, PROBE_OUTPUT_LIMIT_REASON);
    }

    #[test]
    fn every_wire_output_limit_stop_is_recognised_and_a_completed_call_still_counts() {
        for reason in ["length", "max_tokens", "max_output_tokens", "MAX_TOKENS"] {
            assert!(
                oleafly_agent::stream::is_output_limit_stop(Some(reason)),
                "{reason}"
            );
        }
        for reason in [
            "stop",
            "tool_calls",
            "end_turn",
            "tool_use",
            "completed",
            "STOP",
        ] {
            assert!(
                !oleafly_agent::stream::is_output_limit_stop(Some(reason)),
                "{reason}"
            );
        }
        assert!(!oleafly_agent::stream::is_output_limit_stop(None));

        let call = oleafly_agent::ToolCall {
            id: "call_1".into(),
            name: PROBE_TOOL.into(),
            arguments: "{}".into(),
            thought_signature: None,
        };
        assert_eq!(
            judge_probe_outcome(&[call], Some("length")),
            (ProbeVerdict::Verified, PROBE_VERIFIED_REASON.into())
        );
        assert_eq!(
            judge_probe_outcome(&[], Some("stop")),
            (
                ProbeVerdict::Blocked,
                "The model answered without calling the tool.".into()
            )
        );
        assert_eq!(
            judge_probe_outcome(&[], Some("MAX_TOKENS")),
            (ProbeVerdict::Blocked, PROBE_OUTPUT_LIMIT_REASON.into())
        );
    }

    #[tokio::test]
    async fn a_malformed_or_undeclared_tool_call_blocks_the_model() {
        let (malformed, _) = probe_against(
            StatusCode::OK,
            SSE,
            &tool_call_stream("ping", "{oops"),
            Duration::ZERO,
            Duration::from_secs(5),
        )
        .await;
        assert_eq!(malformed.verdict, ProbeVerdict::Blocked);
        assert_eq!(malformed.reason, "The model sent a malformed tool call.");

        let (undeclared, _) = probe_against(
            StatusCode::OK,
            SSE,
            &tool_call_stream("read_file", "{}"),
            Duration::ZERO,
            Duration::from_secs(5),
        )
        .await;
        assert_eq!(undeclared.verdict, ProbeVerdict::Blocked);
        assert_eq!(
            undeclared.reason,
            "The model called a tool that was not offered."
        );
    }

    #[test]
    fn more_than_one_tool_call_is_not_a_verified_probe() {
        let call = |id: &str| oleafly_agent::ToolCall {
            id: id.into(),
            name: PROBE_TOOL.into(),
            arguments: "{}".into(),
            thought_signature: None,
        };
        let (verdict, reason) = judge_probe_calls(&[call("a"), call("b")]);
        assert_eq!(verdict, ProbeVerdict::Blocked);
        assert!(reason.contains("more than one"));
    }

    #[tokio::test]
    async fn a_provider_that_refuses_the_request_blocks_without_echoing_the_credential() {
        let body =
            format!("{{\"error\":{{\"message\":\"Incorrect API key provided: {SECRET}\"}}}}");
        let (probe, _) = probe_against(
            StatusCode::BAD_REQUEST,
            JSON,
            &body,
            Duration::ZERO,
            Duration::from_secs(5),
        )
        .await;

        assert_eq!(probe.verdict, ProbeVerdict::Blocked);
        assert_eq!(
            probe.reason,
            "The provider answered the probe with HTTP 400."
        );
        assert!(!probe.reason.contains(SECRET));
    }

    #[tokio::test]
    async fn a_failing_or_unwelcoming_provider_is_an_error_without_the_credential() {
        let body =
            format!("{{\"error\":{{\"message\":\"Incorrect API key provided: {SECRET}\"}}}}");
        for (status, expected) in [
            (
                StatusCode::UNAUTHORIZED,
                "[auth] The provider rejected the credential with HTTP 401.",
            ),
            (
                StatusCode::FORBIDDEN,
                "[auth] The provider rejected the credential with HTTP 403.",
            ),
            (
                StatusCode::NOT_FOUND,
                "[provider] The provider answered the probe with HTTP 404.",
            ),
            (
                StatusCode::TOO_MANY_REQUESTS,
                "[provider] The provider answered the probe with HTTP 429.",
            ),
            (
                StatusCode::BAD_GATEWAY,
                "[provider] The provider answered the probe with HTTP 502.",
            ),
        ] {
            let (probe, _) =
                try_probe_against(status, JSON, &body, Duration::ZERO, Duration::from_secs(5))
                    .await;
            let message = probe_failure_message(&probe.expect_err("no verdict"));
            assert_eq!(message, expected);
            assert!(!message.contains(SECRET));
        }
    }

    #[tokio::test]
    async fn a_silent_provider_times_out_without_a_verdict() {
        let silence = crate::test_wait::CHILD_PATIENCE;
        let started = std::time::Instant::now();
        let (probe, _) = try_probe_against(
            StatusCode::OK,
            SSE,
            &tool_call_stream("ping", "{}"),
            silence,
            Duration::from_millis(300),
        )
        .await;

        assert_eq!(probe.unwrap_err(), oleafly_agent::AgentError::Timeout);
        assert!(started.elapsed() < silence);
    }

    #[test]
    fn an_unreachable_provider_gets_a_plain_reason() {
        let reason = probe_error_reason(&oleafly_agent::AgentError::Transport(format!(
            "connection refused for {SECRET}"
        )));
        assert_eq!(reason, "The provider could not be reached.");
        assert_eq!(
            probe_error_reason(&oleafly_agent::AgentError::Decode("bad".into())),
            "The provider sent a response the assistant could not read."
        );
    }

    #[test]
    fn opencode_turning_a_request_away_is_a_failed_check_not_a_verdict() {
        use oleafly_agent::AgentError;
        let resolved = |base_url: &str| oleafly_agent::Resolved {
            provider_id: "opencode".into(),
            model_id: "deepseek-v4.1-flash".into(),
            credential: SECRET.into(),
            auth: Some(SECRET.into()),
            wire: oleafly_agent::Wire::OpenAiChat {
                base_url: base_url.into(),
                reasoning_content: true,
            },
            caps: oleafly_agent::ModelCaps::default(),
        };
        let go = resolved("https://opencode.ai/zen/go/v1");
        let missing_session = AgentError::provider(400, "Request is missing x-opencode-session");
        assert_eq!(
            model_verdict_reason(&go, missing_session.clone()),
            Err(missing_session.clone())
        );

        let other = resolved("https://llm.example.com/v1");
        let reason = model_verdict_reason(&other, missing_session).unwrap();
        assert_eq!(reason, "The provider answered the probe with HTTP 400.");
        assert!(is_bad_request_probe_reason(&reason));

        let reason = model_verdict_reason(&go, AgentError::provider(422, "no tools")).unwrap();
        assert_eq!(reason, "The provider answered the probe with HTTP 422.");
        assert!(!is_bad_request_probe_reason(&reason));
    }

    #[test]
    fn only_answers_that_say_something_about_the_model_become_verdicts() {
        use oleafly_agent::AgentError;
        let unresolved = [
            AgentError::Timeout,
            AgentError::Transport("refused".into()),
            AgentError::Decode("<html>".into()),
            AgentError::NotConfigured("no key".into()),
            AgentError::Cancelled,
            AgentError::provider(401, "no"),
            AgentError::provider(403, "no"),
            AgentError::provider(404, "no"),
            AgentError::provider(408, "no"),
            AgentError::provider(429, "slow down"),
            AgentError::provider(500, "boom"),
            AgentError::provider(503, "loading"),
            AgentError::provider(529, "overloaded"),
        ];
        for error in unresolved {
            assert!(probe_error_is_transient(&error), "{error:?}");
            assert_eq!(blocking_probe_reason(error.clone()), Err(error.clone()));
            assert!(
                is_transient_probe_reason(&probe_error_reason(&error)),
                "{error:?}"
            );
        }
        for status in [400, 405, 409, 413, 422] {
            let error = AgentError::provider(status, "no tools");
            assert!(!probe_error_is_transient(&error), "{status}");
            let reason = blocking_probe_reason(error).unwrap();
            assert_eq!(
                reason,
                format!("The provider answered the probe with HTTP {status}.")
            );
            assert!(!is_transient_probe_reason(&reason), "{status}");
        }
    }

    #[test]
    fn a_stored_verdict_about_the_model_is_never_taken_for_a_failed_attempt() {
        let call = |name: &str, arguments: &str| oleafly_agent::ToolCall {
            id: "call_1".into(),
            name: name.into(),
            arguments: arguments.into(),
            thought_signature: None,
        };
        let mut reasons = vec![
            PROBE_VERIFIED_REASON.to_string(),
            PROBE_OUTPUT_LIMIT_REASON.to_string(),
            PROBE_REPLAY_REASON.to_string(),
            judge_probe_calls(&[]).1,
            judge_probe_calls(&[call("read_file", "{}")]).1,
            judge_probe_calls(&[call(PROBE_TOOL, "{oops")]).1,
            judge_probe_calls(&[call(PROBE_TOOL, "{}"), call(PROBE_TOOL, "{}")]).1,
        ];
        reasons.push("The provider answered the probe with HTTP 400.".into());
        reasons.push("The provider answered the probe with HTTP nonsense.".into());
        for reason in reasons {
            assert!(!is_transient_probe_reason(&reason), "{reason}");
        }
        for reason in [
            "The provider rejected the credential with HTTP 401.",
            "The provider answered the probe with HTTP 404.",
            "The provider answered the probe with HTTP 429.",
            "The provider answered the probe with HTTP 503.",
        ] {
            assert!(is_transient_probe_reason(reason), "{reason}");
        }
    }

    fn resolved_for(provider_id: &str, base_url: &str) -> oleafly_agent::Resolved {
        oleafly_agent::Resolved {
            provider_id: provider_id.into(),
            model_id: "probe-model".into(),
            credential: SECRET.into(),
            auth: Some(SECRET.into()),
            wire: oleafly_agent::Wire::OpenAiChat {
                base_url: base_url.into(),
                reasoning_content: false,
            },
            caps: oleafly_agent::ModelCaps::default(),
        }
    }

    #[test]
    fn local_and_custom_servers_get_a_longer_probe_window_than_hosted_catalog_ones() {
        assert_eq!(
            probe_timeout(&resolved_for("openai", "https://api.openai.com/v1")),
            Duration::from_secs(30)
        );
        for (provider, base_url) in [
            ("lemonade", "http://localhost:13305/v1"),
            ("lab", "https://gateway.example.com/v1"),
            ("groq", "http://127.0.0.1:9000/v1"),
        ] {
            assert_eq!(
                probe_timeout(&resolved_for(provider, base_url)),
                Duration::from_secs(120),
                "{provider}"
            );
        }
        let request = probe_request(SELF_HOSTED_PROBE_TIMEOUT);
        assert_eq!(request.timeout_ms, Some(120_000));
        assert_eq!(request.idle_timeout_ms, Some(120_000));
    }

    #[tokio::test]
    async fn a_custom_provider_does_not_pay_for_a_reasoning_replay_it_never_gets() {
        let (mut resolved, seen, server) =
            serve(StatusCode::OK, SSE, &reasoned_ping_stream(), Duration::ZERO).await;
        let oleafly_agent::Wire::OpenAiChat { base_url, .. } = resolved.wire.clone() else {
            unreachable!("the fixture serves a chat wire");
        };
        resolved.wire = oleafly_agent::Wire::OpenAiChat {
            base_url,
            reasoning_content: true,
        };
        assert!(!oleafly_agent::replays_reasoning(&resolved));
        let client = oleafly_agent::build_client().unwrap();

        let probe = probe_model(&client, &resolved, Duration::from_secs(5))
            .await
            .unwrap();
        server.abort();

        assert_eq!(probe.verdict, ProbeVerdict::Verified, "{}", probe.reason);
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    fn sends_effort(resolved: &mut oleafly_agent::Resolved, on: bool) {
        oleafly_agent::apply_custom_effort(
            resolved,
            &[oleafly_agent::CustomProvider {
                id: resolved.provider_id.clone(),
                reasoning_effort: on,
                ..Default::default()
            }],
        );
    }

    #[tokio::test]
    async fn a_custom_provider_that_sends_effort_is_probed_with_it() {
        let (mut resolved, seen, server) = serve(
            StatusCode::OK,
            SSE,
            &tool_call_stream(PROBE_TOOL, "{}"),
            Duration::ZERO,
        )
        .await;
        sends_effort(&mut resolved, true);
        let client = oleafly_agent::build_client().unwrap();

        let probe = probe_model(&client, &resolved, Duration::from_secs(5))
            .await
            .unwrap();
        server.abort();

        assert_eq!(probe.verdict, ProbeVerdict::Verified, "{}", probe.reason);
        let requests = seen.lock().unwrap().clone();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0]["reasoning_effort"], "low");
    }

    #[tokio::test]
    async fn a_server_that_turns_down_reasoning_effort_is_named_as_the_cause() {
        let seen: SeenRequests = Arc::default();
        let recorder = seen.clone();
        let accepted = tool_call_stream(PROBE_TOOL, "{}");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let app = Router::new().route(
            "/v1/chat/completions",
            post(move |Json(request): Json<serde_json::Value>| {
                let turned_down = request.get("reasoning_effort").is_some();
                recorder.lock().unwrap().push(request);
                let reply = if turned_down {
                    (
                        StatusCode::BAD_REQUEST,
                        [(header::CONTENT_TYPE, "application/json")],
                        r#"{"error":{"message":"Unsupported parameter: reasoning_effort"}}"#
                            .to_string(),
                    )
                } else {
                    (
                        StatusCode::OK,
                        [(header::CONTENT_TYPE, SSE)],
                        accepted.clone(),
                    )
                };
                async move { reply }
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let mut resolved = oleafly_agent::Resolved {
            provider_id: "gateway".into(),
            model_id: "probe-model".into(),
            credential: SECRET.into(),
            auth: Some(SECRET.into()),
            wire: oleafly_agent::Wire::OpenAiChat {
                base_url: format!("http://{address}/v1"),
                reasoning_content: false,
            },
            caps: oleafly_agent::ModelCaps::default(),
        };
        let client = oleafly_agent::build_client().unwrap();

        sends_effort(&mut resolved, true);
        let probe = probe_model(&client, &resolved, Duration::from_secs(5))
            .await
            .unwrap();
        assert_eq!(
            (probe.verdict, probe.reason.as_str()),
            (ProbeVerdict::Blocked, PROBE_EFFORT_REASON)
        );
        {
            let requests = seen.lock().unwrap();
            assert_eq!(requests.len(), 2);
            assert_eq!(requests[0]["reasoning_effort"], "low");
            assert!(requests[1].get("reasoning_effort").is_none());
        }

        sends_effort(&mut resolved, false);
        let probe = probe_model(&client, &resolved, Duration::from_secs(5))
            .await
            .unwrap();
        server.abort();
        assert_eq!(probe.verdict, ProbeVerdict::Verified, "{}", probe.reason);
        assert_eq!(seen.lock().unwrap().len(), 3);
    }

    fn with_data_dir<T>(body: impl std::future::Future<Output = T>) -> T {
        let _env_guard = crate::paths::data_dir_env_lock();
        let dir = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", dir.path());
        let _guard = DataDirGuard;
        crate::config::write_config(&AppConfig::default()).unwrap();
        tauri::async_runtime::block_on(body)
    }

    fn stored_probes() -> BTreeMap<String, ModelProbe> {
        crate::config::read_config().unwrap().ai_model_probes
    }

    #[test]
    fn a_refused_connection_is_an_error_and_stores_no_verdict() {
        let (result, stored) = with_data_dir(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = listener.local_addr().unwrap();
            drop(listener);
            let resolved = resolved_for("lemonade", &format!("http://{address}/v1"));
            let client = oleafly_agent::build_client().unwrap();
            let result = probe_and_record(&client, &resolved, Duration::from_secs(5)).await;
            (result, stored_probes())
        });

        assert_eq!(
            result.unwrap_err(),
            "[transport] The provider could not be reached."
        );
        assert!(stored.is_empty());
    }

    #[test]
    fn a_timed_out_probe_is_an_error_and_stores_no_verdict() {
        let (result, stored) = with_data_dir(async {
            let (resolved, _, server) = serve(
                StatusCode::OK,
                SSE,
                &tool_call_stream("ping", "{}"),
                crate::test_wait::CHILD_PATIENCE,
            )
            .await;
            let client = oleafly_agent::build_client().unwrap();
            let result = probe_and_record(&client, &resolved, Duration::from_millis(300)).await;
            server.abort();
            (result, stored_probes())
        });

        assert_eq!(
            result.unwrap_err(),
            "[timeout] The model did not answer before the probe timed out."
        );
        assert!(stored.is_empty());
    }

    #[test]
    fn a_model_that_answers_without_the_tool_is_blocked_and_the_verdict_is_stored() {
        let body = "data: {\"choices\":[{\"delta\":{\"content\":\"pong\"}}]}\n\ndata: [DONE]\n\n";
        let (result, stored) = with_data_dir(async {
            let (resolved, _, server) = serve(StatusCode::OK, SSE, body, Duration::ZERO).await;
            let client = oleafly_agent::build_client().unwrap();
            let result = probe_and_record(&client, &resolved, Duration::from_secs(5)).await;
            server.abort();
            (result, stored_probes())
        });

        let probe = result.unwrap();
        assert_eq!(probe.verdict, ProbeVerdict::Blocked);
        assert_eq!(probe.reason, "The model answered without calling the tool.");
        assert_eq!(stored.len(), 1);
        assert_eq!(
            stored[&crate::config::model_probe_key("gateway", "probe-model")],
            probe
        );
    }

    struct DataDirGuard;

    impl Drop for DataDirGuard {
        fn drop(&mut self) {
            std::env::remove_var("OLEAFLY_DATA_DIR");
        }
    }

    #[test]
    fn the_run_path_refuses_a_catalog_blocked_model_before_any_request() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let dir = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", dir.path());
        let _guard = DataDirGuard;
        crate::config::write_config(&AppConfig {
            ai_provider: "google".into(),
            ai_model: "gemini-3-flash-preview".into(),
            ai_keys: HashMap::from([
                ("google".to_string(), "AIza-test".to_string()),
                ("openai".to_string(), "sk-test".to_string()),
            ]),
            ..AppConfig::default()
        })
        .unwrap();

        let refusal = resolve_for_run(None, true).unwrap_err();
        assert_eq!(
            refusal,
            "This model is blocked for the assistant: This preview model's thinking output breaks the assistant loop."
        );
        assert_eq!(resolve_for_run(None, false).unwrap_err(), refusal);
        assert!(resolve_for(None).is_ok());

        let allowed = resolve_for_run(
            Some(ProviderOverride {
                provider_id: "openai".into(),
                model_id: "gpt-4o".into(),
            }),
            true,
        )
        .unwrap();
        assert_eq!(allowed.model_id, "gpt-4o");
    }

    #[test]
    fn a_chat_only_model_runs_without_tools_and_is_refused_with_them() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let dir = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", dir.path());
        let _guard = DataDirGuard;
        crate::config::write_config(&AppConfig {
            ai_provider: "openai".into(),
            ai_model: "gpt-image-2".into(),
            ai_keys: HashMap::from([("openai".to_string(), "sk-test".to_string())]),
            ..AppConfig::default()
        })
        .unwrap();
        let chat_only = || {
            Some(ProviderOverride {
                provider_id: "openai".into(),
                model_id: "gpt-image-2".into(),
            })
        };

        let resolved = resolve_for_run(chat_only(), false).unwrap();
        assert_eq!(resolved.model_id, "gpt-image-2");
        assert_eq!(
            resolve_for_run(None, false).unwrap().model_id,
            "gpt-image-2"
        );
        assert_eq!(
            resolve_for_run(chat_only(), true).unwrap_err(),
            crate::ai_model_registry::NO_TOOLS_RUN_REFUSAL
        );
    }
}
