use std::ffi::{OsStr, OsString};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::catalog;
use super::failures::coded;
use super::preferences::AgentPreferences;
use super::runtime::{AcpRuntime, LiveSession};
use super::types::{AgentDefinition, SessionRecord, SessionSnapshot, SessionStatus};
use crate::app_error::AppError;

const CODEX_CONFIG: &str = "CODEX_CONFIG";
const CODEX_AUTO_COMPACT: &str = "model_auto_compact_token_limit";
pub(super) const TOKENS_INVALID: &str = "acp.launch.tokens_invalid";
pub(super) const TOKENS_ABOVE_WINDOW: &str = "acp.launch.tokens_above_window";
pub(super) const UNSUPPORTED: &str = "acp.launch.unsupported";
const BUSY: &str = "This ACP agent is already working on a turn.";

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LaunchOptions {
    pub auto_compact_tokens: Option<u64>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchState {
    pub auto_compact_tokens: Option<u64>,
    pub auto_compact_supported: bool,
    pub pending: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum LaunchKind {
    Claude,
    Codex,
}

impl LaunchKind {
    pub(super) fn of(definition: &AgentDefinition) -> Option<Self> {
        if catalog::is_claude(definition) {
            Some(Self::Claude)
        } else if catalog::is_codex(definition) {
            Some(Self::Codex)
        } else {
            None
        }
    }
}

#[derive(Clone, Debug, Default)]
pub(super) struct Launched {
    pub(super) kind: Option<LaunchKind>,
    pub(super) options: LaunchOptions,
}

impl Launched {
    pub(super) fn for_record(definition: &AgentDefinition, record: &SessionRecord) -> Self {
        Self {
            kind: LaunchKind::of(definition),
            options: record.launch_options.clone().unwrap_or_default(),
        }
    }

    pub(super) fn claude_meta(&self, prefs: &AgentPreferences) -> Option<Value> {
        if self.kind != Some(LaunchKind::Claude) {
            return None;
        }
        let mut options = Map::new();
        if let Some(tokens) = self.options.auto_compact_tokens {
            options.insert("settings".into(), json!({"autoCompactWindow": tokens}));
        }
        if !prefs.load_user_mcp_servers {
            options.insert("strictMcpConfig".into(), json!(true));
        }
        (!options.is_empty()).then(|| json!({"claudeCode": {"options": options}}))
    }

    pub(super) fn codex_env(&self, env: &[(String, OsString)]) -> Option<(String, OsString)> {
        if self.kind != Some(LaunchKind::Codex) {
            return None;
        }
        let tokens = self.options.auto_compact_tokens?;
        let set = env
            .iter()
            .rev()
            .find(|(name, _)| same_name(name, CODEX_CONFIG))
            .map(|(_, value)| value.clone())
            .or_else(|| std::env::var_os(CODEX_CONFIG));
        codex_config(tokens, set.as_deref()).map(|merged| (CODEX_CONFIG.to_owned(), merged))
    }
}

fn same_name(name: &str, wanted: &str) -> bool {
    if cfg!(windows) {
        name.eq_ignore_ascii_case(wanted)
    } else {
        name == wanted
    }
}

pub(super) fn codex_config(tokens: u64, set: Option<&OsStr>) -> Option<OsString> {
    let mut config = match set.filter(|text| !text.is_empty()) {
        None => Map::new(),
        Some(text) => match serde_json::from_str::<Value>(text.to_str()?) {
            Ok(Value::Object(config)) => config,
            _ => return None,
        },
    };
    config.insert(CODEX_AUTO_COMPACT.into(), json!(tokens));
    Some(Value::Object(config).to_string().into())
}

pub(super) fn launch_state(
    record: &SessionRecord,
    kind: Option<LaunchKind>,
    launched: Option<&LaunchOptions>,
) -> LaunchState {
    let chosen = record.launch_options.clone().unwrap_or_default();
    LaunchState {
        auto_compact_tokens: chosen.auto_compact_tokens,
        auto_compact_supported: supported(record, kind),
        pending: launched.is_some_and(|launched| *launched != chosen),
    }
}

fn supported(record: &SessionRecord, kind: Option<LaunchKind>) -> bool {
    kind.is_some()
        && (record.capabilities.resume || record.capabilities.load_session)
        && record.task_id.is_none()
        && record.remote.is_none()
}

fn checked(
    record: &SessionRecord,
    options: LaunchOptions,
) -> Result<Option<LaunchOptions>, String> {
    match options.auto_compact_tokens {
        None => Ok(None),
        Some(0) => Err(coded(TOKENS_INVALID)),
        Some(tokens) => match record.usage.as_ref().and_then(|usage| usage.context_size) {
            Some(size) if tokens > size => Err(AppError::new(TOKENS_ABOVE_WINDOW)
                .param("size", size.to_string())
                .into()),
            _ => Ok(Some(options)),
        },
    }
}

impl AcpRuntime {
    pub async fn set_launch_options(
        self: &Arc<Self>,
        id: &str,
        owner: Option<&str>,
        options: LaunchOptions,
    ) -> Result<SessionSnapshot, String> {
        let Ok(session) = self.get_live(id).await else {
            return self.save_launch_options(id, options);
        };
        if owner.is_some() && session.owner.as_deref() != owner {
            return Err("This window does not own the ACP session.".into());
        }
        let ready = {
            let mut state = session
                .state
                .lock()
                .map_err(|_| "The ACP session is unavailable.")?;
            if !supported(&state.record, session.launched.kind) {
                return Err(coded(UNSUPPORTED));
            }
            state.record.launch_options = checked(&state.record, options)?;
            self.store.save(&state.record)?;
            state.saved = Some(state.record.clone());
            state.record.status == SessionStatus::Ready
        };
        if ready && self.launch_pending(&session) {
            if let Ok(_operation) = session.operation.try_lock() {
                return self.relaunch(&session).await;
            }
        }
        self.snapshot(id).await
    }

    fn save_launch_options(
        &self,
        id: &str,
        options: LaunchOptions,
    ) -> Result<SessionSnapshot, String> {
        let mut record = self.store.get(id)?;
        let kind = self
            .definition(&record.agent_id)
            .ok()
            .and_then(|definition| LaunchKind::of(&definition));
        if !supported(&record, kind) {
            return Err(coded(UNSUPPORTED));
        }
        record.launch_options = checked(&record, options)?;
        self.store.save(&record)?;
        record.launch = Some(launch_state(&record, kind, None));
        Ok(SessionSnapshot {
            session: record,
            permissions: Vec::new(),
            elicitations: Vec::new(),
        })
    }

    fn launch_pending(&self, session: &LiveSession) -> bool {
        self.copy_record(session).is_ok_and(|record| {
            record.launch_options.unwrap_or_default() != session.launched.options
        })
    }

    pub(super) async fn with_current_launch(
        self: &Arc<Self>,
        session: Arc<LiveSession>,
    ) -> Result<Arc<LiveSession>, String> {
        let ready = self
            .copy_record(&session)
            .is_ok_and(|record| record.status == SessionStatus::Ready);
        if !ready || !self.launch_pending(&session) {
            return Ok(session);
        }
        let id = {
            let _operation = session.operation.try_lock().map_err(|_| BUSY)?;
            self.relaunch(&session).await?.session.id
        };
        self.get_live(&id).await
    }

    async fn relaunch(
        self: &Arc<Self>,
        session: &Arc<LiveSession>,
    ) -> Result<SessionSnapshot, String> {
        let servers = session
            .mcp_servers
            .lock()
            .map_err(|_| "The ACP session is unavailable.")?
            .clone();
        let id = {
            let mut state = session
                .state
                .lock()
                .map_err(|_| "The ACP session is unavailable.")?;
            state.record.status = SessionStatus::Connecting;
            self.emit_locked(
                session,
                &mut state,
                "status",
                json!({"status": "connecting"}),
            )?;
            state.record.id.clone()
        };
        let resources = self
            .resources
            .lock()
            .ok()
            .and_then(|mut resources| resources.remove(&id));
        session.restarting.store(true, Ordering::Release);
        session.client.shutdown().await;
        self.release_live(session).await;
        let reopened = match self
            .reconnect_with_mcp(&id, session.owner.clone(), servers)
            .await
        {
            Ok(reopened) => reopened,
            Err(error) => {
                self.relaunch_failed(session, &id, &error);
                return Err(error);
            }
        };
        if let Some(resources) = resources {
            if let Ok(mut kept) = self.resources.lock() {
                kept.insert(id.clone(), resources);
            }
        }
        Ok(reopened)
    }

    fn relaunch_failed(&self, session: &LiveSession, id: &str, error: &str) {
        let connecting = self
            .store
            .get(id)
            .is_ok_and(|record| record.status == SessionStatus::Connecting);
        let Ok(mut state) = session.state.lock() else {
            return;
        };
        if !connecting {
            return;
        }
        let written = self.store.last_sequence(id).unwrap_or_default();
        state.record.last_sequence = state.record.last_sequence.max(written);
        state.record.status = SessionStatus::Disconnected;
        state.record.error = Some(session.redactor.text(error));
        let _ = self.emit_locked(
            session,
            &mut state,
            "status",
            json!({"status": "disconnected", "error": error}),
        );
    }
}

#[cfg(test)]
#[path = "tests/launch.rs"]
mod tests;
