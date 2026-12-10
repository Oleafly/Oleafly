use serde::{Deserialize, Serialize};
use std::time::Duration;

use oleafly_acp::{
    capabilities::AuthMethod,
    controls::{ConfigOptionView, ModelOption, SessionControls},
    Negotiated, ProtocolVersion,
};

pub const PREFERENCES_KEY: &str = "acp";
pub const MIN_INACTIVITY_MINUTES: u32 = 5;
pub const MAX_INACTIVITY_MINUTES: u32 = 240;
const MAX_CHOICE_NAME: usize = 120;
const MAX_CHOICE_VALUE: usize = 256;
const MAX_REMEMBERED_MODELS: usize = 256;
const MAX_AGENT_ID: usize = 64;
const MAX_LISTED_AGENTS: usize = 64;

fn agent_id_valid(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_AGENT_ID
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_-.:".contains(c))
}

fn agent_ids(ids: Vec<String>) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for id in ids {
        if kept.len() == MAX_LISTED_AGENTS {
            break;
        }
        if agent_id_valid(&id) && !kept.contains(&id) {
            kept.push(id);
        }
    }
    kept
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AcpPreferences {
    pub experimental_v2: bool,
    pub experimental_providers: bool,
    pub inactivity_minutes: u32,
    pub lower_agent_priority: bool,
    pub hidden_agents: Vec<String>,
    pub agent_order: Vec<String>,
    pub check_agent_updates: bool,
}

impl Default for AcpPreferences {
    fn default() -> Self {
        Self {
            experimental_v2: false,
            experimental_providers: false,
            inactivity_minutes: 20,
            lower_agent_priority: true,
            hidden_agents: Vec::new(),
            agent_order: Vec::new(),
            check_agent_updates: true,
        }
    }
}

impl AcpPreferences {
    pub fn normalized(mut self) -> Self {
        self.inactivity_minutes = self
            .inactivity_minutes
            .clamp(MIN_INACTIVITY_MINUTES, MAX_INACTIVITY_MINUTES);
        self.hidden_agents = agent_ids(self.hidden_agents);
        self.agent_order = agent_ids(self.agent_order);
        self
    }

    pub fn agent_priority(&self) -> oleafly_acp::process::ProcessPriority {
        if self.lower_agent_priority {
            oleafly_acp::process::ProcessPriority::Lower
        } else {
            oleafly_acp::process::ProcessPriority::Normal
        }
    }

    pub fn inactivity(&self) -> Duration {
        let minutes = self
            .inactivity_minutes
            .clamp(MIN_INACTIVITY_MINUTES, MAX_INACTIVITY_MINUTES);
        Duration::from_secs(u64::from(minutes) * 60)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentPreferences {
    pub effort: Option<RememberedChoice>,
    pub mode: Option<RememberedChoice>,
    pub model: Option<RememberedChoice>,
    pub provider: Option<String>,
    pub load_user_mcp_servers: bool,
}

impl Default for AgentPreferences {
    fn default() -> Self {
        Self {
            effort: None,
            mode: None,
            model: None,
            provider: None,
            load_user_mcp_servers: true,
        }
    }
}

impl AgentPreferences {
    pub fn normalized(mut self) -> Self {
        for choice in [&mut self.effort, &mut self.mode, &mut self.model] {
            if let Some(value) = choice {
                if value.value.is_empty() || value.value.len() > MAX_CHOICE_VALUE {
                    *choice = None;
                } else {
                    value.name = value.name.chars().take(MAX_CHOICE_NAME).collect();
                }
            }
        }
        self.provider = self.provider.filter(|id| agent_id_valid(id));
        self
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RememberedChoice {
    pub value: String,
    pub name: String,
}

impl RememberedChoice {
    pub fn new(value: &str, name: &str, redactor: &oleafly_acp::redact::Redactor) -> Self {
        Self {
            value: value.to_owned(),
            name: redactor
                .text(name)
                .chars()
                .filter(|c| !c.is_control())
                .take(MAX_CHOICE_NAME)
                .collect(),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectAgentSettings {
    pub hermes: Option<super::hermes::HermesSettings>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentRuntimeInfo {
    pub protocol: u16,
    pub protocol_label: String,
    pub providers: bool,
    pub providers_supported: Vec<String>,
    pub steering: bool,
    pub session_list: bool,
    pub session_fork: bool,
    pub session_delete: bool,
    pub logout: bool,
    pub auth_methods: Vec<AuthMethod>,
    pub checked_at: u64,
    /// `None` until the agent has been asked, in records older than this field too.
    pub image: Option<bool>,
    /// The models the agent offered when it last opened a session.
    pub models: Option<Vec<ModelOption>>,
    /// Whether the Tools can hold the agent to reading, known once a session opened.
    pub read_only: Option<bool>,
    pub model_options: Option<Vec<ConfigOptionView>>,
    pub models_checked_at: Option<u64>,
}

pub fn protocol_label(protocol: ProtocolVersion) -> String {
    match protocol {
        ProtocolVersion::V1 => "ACP v1".into(),
        ProtocolVersion::V2 => format!("ACP v2 (draft {})", oleafly_acp::v2::DRAFT_VERSION),
    }
}

impl AgentRuntimeInfo {
    pub fn from_negotiated(
        negotiated: &Negotiated,
        auth_methods: Vec<AuthMethod>,
        checked_at: u64,
    ) -> Self {
        let caps = &negotiated.capabilities;
        Self {
            protocol: negotiated.protocol.number(),
            protocol_label: protocol_label(negotiated.protocol),
            providers: caps.providers,
            providers_supported: Vec::new(),
            steering: caps.steering,
            session_list: caps.list,
            session_fork: caps.fork,
            session_delete: caps.delete,
            logout: caps.logout,
            auth_methods,
            checked_at,
            image: Some(caps.image),
            models: None,
            read_only: None,
            model_options: None,
            models_checked_at: None,
        }
    }

    pub fn remember_session(&mut self, controls: &SessionControls, read_only: bool) {
        self.read_only = Some(read_only);
        self.remember_models(controls, super::types::now_ms());
    }

    pub fn remember_models(&mut self, controls: &SessionControls, now: u64) {
        self.models = Some(
            controls
                .models
                .iter()
                .take(MAX_REMEMBERED_MODELS)
                .cloned()
                .collect(),
        );
        self.model_options = Some(controls.options.clone());
        self.models_checked_at = Some(now);
    }

    /// A session that didn't open leaves what the last one learned.
    pub fn keep_session_facts(&mut self, saved: Option<Self>) {
        if let (None, Some(saved)) = (&self.models, saved) {
            self.models = saved.models;
            self.read_only = saved.read_only;
            self.model_options = saved.model_options;
            self.models_checked_at = saved.models_checked_at;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inactivity_is_clamped() {
        let low = AcpPreferences {
            inactivity_minutes: 0,
            ..Default::default()
        }
        .normalized();
        assert_eq!(low.inactivity_minutes, 5);
        let high = AcpPreferences {
            inactivity_minutes: 999,
            ..Default::default()
        }
        .normalized();
        assert_eq!(high.inactivity_minutes, 240);
        assert_eq!(
            AcpPreferences::default().inactivity(),
            Duration::from_secs(20 * 60)
        );
    }

    #[test]
    fn agent_preferences_drop_oversized_values_and_bad_provider_ids() {
        let prefs = AgentPreferences {
            effort: Some(RememberedChoice {
                value: "x".repeat(300),
                name: "Huge".into(),
            }),
            mode: Some(RememberedChoice {
                value: "plan".into(),
                name: "P".repeat(200),
            }),
            model: Some(RememberedChoice {
                value: String::new(),
                name: "Empty".into(),
            }),
            provider: Some("bad id".into()),
            load_user_mcp_servers: false,
        }
        .normalized();
        assert!(!prefs.load_user_mcp_servers);
        assert!(prefs.effort.is_none());
        assert!(prefs.model.is_none());
        assert_eq!(prefs.mode.unwrap().name.chars().count(), 120);
        assert!(prefs.provider.is_none());
    }

    #[test]
    fn files_written_before_the_new_fields_load_with_their_defaults() {
        let prefs: AcpPreferences =
            serde_json::from_str(r#"{"experimentalV2":true,"inactivityMinutes":30}"#).unwrap();
        assert!(prefs.experimental_v2);
        assert!(prefs.lower_agent_priority);
        assert!(prefs.check_agent_updates);
        assert!(prefs.hidden_agents.is_empty() && prefs.agent_order.is_empty());
        assert_eq!(
            prefs.agent_priority(),
            oleafly_acp::process::ProcessPriority::Lower
        );
        let agent: AgentPreferences = serde_json::from_str(r#"{"provider":"main"}"#).unwrap();
        assert!(agent.load_user_mcp_servers);
        assert!(AgentPreferences::default().load_user_mcp_servers);
    }

    #[test]
    fn hidden_and_ordered_agents_keep_valid_ids_once_and_at_most_64() {
        let mut ids: Vec<String> = vec![
            "claude".into(),
            "bad id".into(),
            "codex".into(),
            "claude".into(),
            String::new(),
            "x".repeat(65),
        ];
        ids.extend((0..100).map(|index| format!("agent-{index}")));
        let prefs = AcpPreferences {
            lower_agent_priority: false,
            hidden_agents: ids.clone(),
            agent_order: ids,
            ..Default::default()
        }
        .normalized();
        assert_eq!(prefs.hidden_agents[..3], ["claude", "codex", "agent-0"]);
        assert_eq!(prefs.hidden_agents.len(), 64);
        assert_eq!(prefs.agent_order, prefs.hidden_agents);
        assert_eq!(
            prefs.agent_priority(),
            oleafly_acp::process::ProcessPriority::Normal
        );
        let saved = serde_json::to_value(&prefs).unwrap();
        for key in [
            "lowerAgentPriority",
            "hiddenAgents",
            "agentOrder",
            "checkAgentUpdates",
        ] {
            assert!(saved.get(key).is_some(), "{key}");
        }
    }
}
