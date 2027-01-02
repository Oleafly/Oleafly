use serde::Serialize;

use crate::caps::{ModelCaps, ReasoningCaps};
use crate::error::AgentError;
use crate::provider::{catalog_entry, CustomProvider, Resolved};

pub const TURNED_DOWN_EFFORT_HINT: &str = "This provider is set to send reasoning_effort. If its server doesn't take that field, set the effort to Auto or turn off Send reasoning effort in the provider's settings.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Effort {
    #[serde(rename = "none")]
    Off,
    Minimal,
    Low,
    Medium,
    High,
    Xhigh,
    Max,
}

impl Effort {
    pub const ALL: [Effort; 7] = [
        Effort::Off,
        Effort::Minimal,
        Effort::Low,
        Effort::Medium,
        Effort::High,
        Effort::Xhigh,
        Effort::Max,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Effort::Off => "none",
            Effort::Minimal => "minimal",
            Effort::Low => "low",
            Effort::Medium => "medium",
            Effort::High => "high",
            Effort::Xhigh => "xhigh",
            Effort::Max => "max",
        }
    }

    pub fn parse(value: &str) -> Option<Effort> {
        Effort::ALL
            .into_iter()
            .find(|effort| effort.as_str() == value)
    }

    fn rank(self) -> i32 {
        self as i32
    }
}

impl<'de> serde::Deserialize<'de> for Effort {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        Effort::parse(&value)
            .ok_or_else(|| serde::de::Error::custom(format!("unknown effort `{value}`")))
    }
}

pub(crate) fn lenient_effort<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Effort>, D::Error> {
    let value: Option<serde_json::Value> = serde::Deserialize::deserialize(deserializer)?;
    Ok(value
        .as_ref()
        .and_then(serde_json::Value::as_str)
        .and_then(Effort::parse))
}

use Effort::{High, Low, Max, Medium, Minimal, Off, Xhigh};

fn starts_with_any(id: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|prefix| id.starts_with(prefix))
}

fn openai_o_series(id: &str) -> bool {
    let bytes = id.as_bytes();
    bytes.len() >= 2 && bytes[0] == b'o' && matches!(bytes[1], b'1'..=b'9')
}

pub(crate) fn openai_reasoning_id(id: &str) -> bool {
    starts_with_any(id, &["gpt-5", "gpt-6", "gpt-7"]) || openai_o_series(id)
}

/// Gemini models that take a thinking budget (2.5) rather than a level.
pub(crate) fn google_budget_model(model_id: &str, caps: &ModelCaps) -> bool {
    let reasoning = &caps.reasoning;
    if reasoning.budget.is_some() && reasoning.efforts.is_none() {
        return true;
    }
    let no_metadata = reasoning.flag.is_none()
        && reasoning.efforts.is_none()
        && reasoning.budget.is_none()
        && !reasoning.toggle;
    no_metadata && model_id.to_ascii_lowercase().starts_with("gemini-2.5")
}

pub(crate) fn glm_version(model_id: &str) -> Option<(u32, u32)> {
    let id = model_id.to_ascii_lowercase();
    let rest = id.strip_prefix("glm-")?;
    let version: String = rest
        .chars()
        .take_while(|character| character.is_ascii_digit() || *character == '.')
        .collect();
    let mut parts = version.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts
        .next()
        .and_then(|part| part.parse::<u32>().ok())
        .unwrap_or(0);
    Some((major, minor))
}

pub(crate) fn zai_forces_thinking(model_id: &str) -> bool {
    glm_version(model_id).is_some_and(|version| version >= (5, 3))
}

fn zai_levels(id: &str, reasoning: &ReasoningCaps) -> (Vec<Effort>, Vec<Effort>) {
    match glm_version(id) {
        Some(version) if version >= (5, 3) => {
            let wire = vec![Low, High, Max];
            let base = reasoning.efforts.clone().unwrap_or_else(|| wire.clone());
            (wire, base)
        }
        Some(version) if version >= (4, 5) => (vec![Off], vec![Off]),
        _ => (Vec::new(), Vec::new()),
    }
}

fn anthropic_fallback(id: &str, caps: &ModelCaps) -> Vec<Effort> {
    if caps.reasoning.budget.is_some() {
        return Vec::new();
    }
    if starts_with_any(
        id,
        &[
            "claude-opus-5",
            "claude-sonnet-5",
            "claude-haiku-5",
            "claude-fable-",
            "claude-mythos-",
            "claude-opus-4-7",
            "claude-opus-4-8",
        ],
    ) {
        return vec![Low, Medium, High, Xhigh, Max];
    }
    if starts_with_any(id, &["claude-opus-4-6", "claude-sonnet-4-6"]) {
        return vec![Low, Medium, High, Max];
    }
    if id.starts_with("claude-opus-4-5") {
        return vec![Low, Medium, High];
    }
    Vec::new()
}

pub fn effort_choices(provider_id: &str, model_id: &str, caps: &ModelCaps) -> Vec<Effort> {
    let id = model_id.to_ascii_lowercase();
    let reasoning = &caps.reasoning;
    let all = Effort::ALL.to_vec();
    let (wire_set, base): (Vec<Effort>, Vec<Effort>) = match provider_id {
        "anthropic" => anthropic_levels(&id, caps),
        "openai" => (all, openai_base(&id, reasoning)),
        "google" => google_levels(&id, caps),
        "xai" => xai_levels(&id, reasoning),
        "mistral" => mistral_levels(&id, reasoning),
        "groq" => (all, groq_base(&id, reasoning)),
        "openrouter" => (all, reasoning.efforts.clone().unwrap_or_default()),
        "ollama" => (all, ollama_base(&id, reasoning)),
        "deepseek" => deepseek_levels(&id, reasoning),
        "zai" => zai_levels(&id, reasoning),
        custom if catalog_entry(custom).is_none() => {
            (vec![Off, Low, Medium, High], custom_base(reasoning))
        }
        _ => (Vec::new(), Vec::new()),
    };
    let mut choices: Vec<Effort> = base
        .into_iter()
        .filter(|effort| wire_set.contains(effort))
        .collect();
    choices.sort();
    choices.dedup();
    choices
}

fn anthropic_levels(id: &str, caps: &ModelCaps) -> (Vec<Effort>, Vec<Effort>) {
    let reasoning = &caps.reasoning;
    let mut wire = vec![Low, Medium, High, Xhigh, Max];
    if reasoning.toggle {
        wire.push(Off);
    }
    let base = match &reasoning.efforts {
        Some(efforts) => {
            let mut base = efforts.clone();
            if reasoning.toggle {
                base.push(Off);
            }
            base
        }
        None => anthropic_fallback(id, caps),
    };
    (wire, base)
}

fn openai_base(id: &str, reasoning: &ReasoningCaps) -> Vec<Effort> {
    match &reasoning.efforts {
        Some(efforts) => efforts.clone(),
        None if reasoning.flag == Some(false) => Vec::new(),
        None if openai_reasoning_id(id) => vec![Low, Medium, High],
        None => Vec::new(),
    }
}

fn budget_allows_off(reasoning: &ReasoningCaps) -> bool {
    reasoning.toggle || reasoning.budget.and_then(|budget| budget.min) == Some(0)
}

fn google_levels(id: &str, caps: &ModelCaps) -> (Vec<Effort>, Vec<Effort>) {
    let reasoning = &caps.reasoning;
    let budget_model = google_budget_model(id, caps);
    let mut wire = if budget_model {
        let mut wire = vec![Low, Medium, High];
        if budget_allows_off(reasoning) {
            wire.push(Off);
        }
        wire
    } else {
        vec![Minimal, Low, Medium, High]
    };
    let base = match &reasoning.efforts {
        Some(efforts) => efforts.clone(),
        None if budget_model && reasoning.budget.is_some() => {
            let mut base = vec![Low, Medium, High];
            if budget_allows_off(reasoning) {
                base.push(Off);
            }
            base
        }
        None if budget_model => {
            let mut base = vec![Low, Medium, High];
            if id.starts_with("gemini-2.5-flash") {
                base.push(Off);
            }
            base
        }
        None if starts_with_any(id, &["gemini-3", "gemini-4", "gemini-flash"]) => {
            vec![Low, Medium, High]
        }
        None => Vec::new(),
    };
    if budget_model && base.contains(&Off) && !wire.contains(&Off) {
        wire.push(Off);
    }
    (wire, base)
}

fn xai_levels(id: &str, reasoning: &ReasoningCaps) -> (Vec<Effort>, Vec<Effort>) {
    let wire = if id.starts_with("grok-4.3") {
        vec![Off, Low, Medium]
    } else if id.starts_with("grok-4.5") {
        vec![Low, Medium, High]
    } else {
        vec![Low, Medium, High, Xhigh]
    };
    let base = match &reasoning.efforts {
        Some(efforts) => efforts.clone(),
        None if starts_with_any(id, &["grok-4.3", "grok-4.5", "grok-4.6", "grok-4.7"]) => {
            wire.clone()
        }
        None => Vec::new(),
    };
    (wire, base)
}

fn mistral_levels(id: &str, reasoning: &ReasoningCaps) -> (Vec<Effort>, Vec<Effort>) {
    let base = match &reasoning.efforts {
        Some(efforts) => efforts.clone(),
        None if starts_with_any(id, &["mistral-large-4", "mistral-large-latest"]) => {
            vec![Low, Medium, High]
        }
        None => Vec::new(),
    };
    (vec![Off, Low, Medium, High, Max], base)
}

fn groq_base(id: &str, reasoning: &ReasoningCaps) -> Vec<Effort> {
    match &reasoning.efforts {
        Some(efforts) => efforts.clone(),
        None if id.starts_with("openai/gpt-oss-") => vec![Low, Medium, High],
        None => Vec::new(),
    }
}

fn deepseek_levels(id: &str, reasoning: &ReasoningCaps) -> (Vec<Effort>, Vec<Effort>) {
    let wire = vec![Off, Low, High, Max];
    let base = match &reasoning.efforts {
        Some(efforts) => {
            let mut base = efforts.clone();
            if reasoning.toggle {
                base.push(Off);
            }
            base
        }
        None if starts_with_any(id, &["deepseek-flash", "deepseek-v4"]) => wire.clone(),
        None => Vec::new(),
    };
    (wire, base)
}

fn ollama_base(id: &str, reasoning: &ReasoningCaps) -> Vec<Effort> {
    match &reasoning.efforts {
        Some(efforts) => efforts.clone(),
        None if id.contains("gpt-oss") => vec![Low, Medium, High],
        None if reasoning.flag == Some(true) => vec![Off],
        None => Vec::new(),
    }
}

fn custom_base(reasoning: &ReasoningCaps) -> Vec<Effort> {
    let mut base = reasoning.efforts.clone().unwrap_or_default();
    if reasoning.toggle {
        base.push(Off);
    }
    base
}

pub const CUSTOM_EFFORTS: [Effort; 3] = [Low, Medium, High];

pub fn apply_custom_effort(resolved: &mut Resolved, custom: &[CustomProvider]) {
    if catalog_entry(&resolved.provider_id).is_some() {
        return;
    }
    let sends_effort = custom
        .iter()
        .any(|provider| provider.id == resolved.provider_id && provider.reasoning_effort);
    resolved.caps.reasoning.efforts = sends_effort.then(|| CUSTOM_EFFORTS.to_vec());
}

pub fn sends_custom_effort(resolved: &Resolved, requested: Option<Effort>) -> bool {
    catalog_entry(&resolved.provider_id).is_none()
        && effective_effort(resolved, requested).is_some_and(|effort| effort != Effort::Off)
}

pub fn explain_turned_down_effort(
    resolved: &Resolved,
    requested: Option<Effort>,
    error: AgentError,
) -> AgentError {
    if error.is_context_overflow() || !sends_custom_effort(resolved, requested) {
        return error;
    }
    match error {
        AgentError::Provider {
            status: status @ (400 | 422),
            message,
            retry_after,
        } if names_the_effort_field(&message) => AgentError::Provider {
            status,
            message: {
                let said = message.trim_end();
                let stop = if said.ends_with(['.', '!', '?']) {
                    ""
                } else {
                    "."
                };
                format!("{said}{stop} {TURNED_DOWN_EFFORT_HINT}")
            },
            retry_after,
        },
        other => other,
    }
}

fn names_the_effort_field(message: &str) -> bool {
    message
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|character| character.to_ascii_lowercase())
        .collect::<String>()
        .contains("reasoningeffort")
}

pub fn clamp_effort(requested: Effort, choices: &[Effort]) -> Option<Effort> {
    if choices.contains(&requested) {
        return Some(requested);
    }
    choices.iter().copied().min_by_key(|choice| {
        let step = choice.rank() - requested.rank();
        (step.abs(), if requested == Low { step } else { -step })
    })
}

pub fn effective_effort(resolved: &Resolved, requested: Option<Effort>) -> Option<Effort> {
    // Settings doesn't keep Ollama's model list, so the caps rarely say that an
    // Ollama model thinks. The composer offers None only for the models Ollama
    // says can stop thinking, and Ollama accepts `none` on any model.
    if resolved.provider_id == "ollama" && requested == Some(Off) {
        return Some(Off);
    }
    requested.and_then(|effort| {
        clamp_effort(
            effort,
            &effort_choices(&resolved.provider_id, &resolved.model_id, &resolved.caps),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::Wire;

    fn resolved(provider: &str, model: &str, wire: Wire) -> Resolved {
        Resolved {
            provider_id: provider.into(),
            model_id: model.into(),
            credential: String::new(),
            auth: None,
            wire,
            caps: ModelCaps::default(),
        }
    }

    #[test]
    fn effort_choices_match_the_shared_fixture() {
        let cases: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../tests/fixtures/effort-cases.json")).unwrap();
        for case in cases {
            let meta = &case["metadata"];
            let caps = if meta.is_null() {
                ModelCaps::default()
            } else {
                ModelCaps::from_metadata_json(meta)
            };
            let got: Vec<&str> = effort_choices(
                case["provider"].as_str().unwrap(),
                case["model"].as_str().unwrap(),
                &caps,
            )
            .into_iter()
            .map(Effort::as_str)
            .collect();
            let want: Vec<&str> = case["expected"]
                .as_array()
                .unwrap()
                .iter()
                .map(|value| value.as_str().unwrap())
                .collect();
            assert_eq!(got, want, "{} {}", case["provider"], case["model"]);
        }
    }

    #[test]
    fn clamping_picks_the_nearest_supported_level() {
        assert_eq!(clamp_effort(Xhigh, &[Low, Medium, High]), Some(High));
        assert_eq!(clamp_effort(Off, &[Low, Medium, High]), Some(Low));
        assert_eq!(clamp_effort(Minimal, &[Off, Low]), Some(Low));
        assert_eq!(clamp_effort(Medium, &[Low, High]), Some(High));
        assert_eq!(clamp_effort(Low, &[Off, High]), Some(Off));
        assert_eq!(clamp_effort(Low, &[Minimal, Medium]), Some(Minimal));
        assert_eq!(clamp_effort(Low, &[Off, Medium, High]), Some(Medium));
        assert_eq!(clamp_effort(High, &[High]), Some(High));
        assert_eq!(clamp_effort(Max, &[]), None);
    }

    #[test]
    fn hidden_providers_and_auto_send_no_effort() {
        let deepseek = resolved(
            "deepseek",
            "deepseek-flash",
            Wire::OpenAiChat {
                base_url: "https://api.deepseek.com".into(),
                reasoning_content: true,
            },
        );
        assert_eq!(effective_effort(&deepseek, Some(Effort::High)), Some(High));
        assert_eq!(effective_effort(&deepseek, Some(Effort::Off)), Some(Off));
        assert_eq!(
            effective_effort(&deepseek, Some(Effort::Medium)),
            Some(High)
        );
        assert_eq!(
            effective_effort(&deepseek, Some(Effort::Minimal)),
            Some(Low)
        );
        let zai = resolved(
            "zai",
            "glm-5.3",
            Wire::OpenAiChat {
                base_url: "https://api.z.ai/api/coding/paas/v4".into(),
                reasoning_content: true,
            },
        );
        assert_eq!(effective_effort(&zai, Some(Effort::High)), Some(High));
        assert_eq!(effective_effort(&zai, Some(Effort::Off)), Some(Low));
        assert_eq!(effective_effort(&zai, None), None);
        let opus = resolved(
            "anthropic",
            "claude-opus-5-5",
            Wire::Anthropic {
                base_url: "https://api.anthropic.com/v1".into(),
            },
        );
        assert_eq!(effective_effort(&opus, None), None);
        let ollama = resolved(
            "ollama",
            "qwen3:latest",
            Wire::OpenAiChat {
                base_url: "http://127.0.0.1:11434/v1".into(),
                reasoning_content: false,
            },
        );
        assert_eq!(effective_effort(&ollama, Some(Effort::Off)), Some(Off));
        assert_eq!(effective_effort(&ollama, Some(Effort::High)), None);
        assert_eq!(
            effective_effort(&opus, Some(Effort::Off)),
            Some(Effort::Low)
        );
    }

    #[test]
    fn a_custom_provider_offers_levels_only_when_it_sends_effort() {
        let gateway = |reasoning_effort: bool| CustomProvider {
            id: "my-gateway".into(),
            base_url: "https://gateway.test/v1".into(),
            key_optional: false,
            reasoning_effort,
        };
        let mut model = resolved(
            "my-gateway",
            "gpt-6.1-sol",
            Wire::OpenAiChat {
                base_url: "https://gateway.test/v1".into(),
                reasoning_content: true,
            },
        );
        model.caps = ModelCaps::from_metadata_json(&serde_json::json!({
            "reasoningOptions": [{"type": "effort", "values": ["low", "high"]}]
        }));

        apply_custom_effort(&mut model, &[gateway(false)]);
        assert_eq!(effective_effort(&model, Some(High)), None);

        apply_custom_effort(&mut model, &[gateway(true)]);
        assert_eq!(model.caps.reasoning.efforts, Some(CUSTOM_EFFORTS.to_vec()));
        assert_eq!(effective_effort(&model, Some(Medium)), Some(Medium));
        assert_eq!(effective_effort(&model, Some(Xhigh)), Some(High));
        assert_eq!(effective_effort(&model, Some(Off)), Some(Low));
        assert_eq!(effective_effort(&model, None), None);

        model.caps.reasoning.toggle = true;
        assert_eq!(effective_effort(&model, Some(Off)), Some(Off));

        let mut openai = resolved(
            "openai",
            "gpt-5",
            Wire::OpenAiResponses {
                base_url: "https://api.openai.com/v1".into(),
            },
        );
        let before = openai.caps.clone();
        apply_custom_effort(
            &mut openai,
            &[CustomProvider {
                id: "openai".into(),
                ..gateway(true)
            }],
        );
        assert_eq!(openai.caps, before);
    }

    #[test]
    fn a_custom_provider_that_turns_effort_down_gets_the_way_out() {
        let gateway = CustomProvider {
            id: "my-gateway".into(),
            base_url: "https://gateway.test/v1".into(),
            key_optional: false,
            reasoning_effort: true,
        };
        let mut model = resolved(
            "my-gateway",
            "mock-model",
            Wire::OpenAiChat {
                base_url: "https://gateway.test/v1".into(),
                reasoning_content: false,
            },
        );
        apply_custom_effort(&mut model, &[gateway]);
        let refused = AgentError::provider(
            400,
            "Unrecognized request argument supplied: reasoning_effort",
        );

        let explained = explain_turned_down_effort(&model, Some(High), refused.clone());
        assert_eq!(explained.status(), Some(400));
        assert_eq!(
            explained.to_string(),
            format!(
                "The provider returned 400. Unrecognized request argument supplied: reasoning_effort. {TURNED_DOWN_EFFORT_HINT}"
            )
        );
        assert_eq!(
            explain_turned_down_effort(
                &model,
                Some(High),
                AgentError::provider(400, "Bad request.")
            ),
            AgentError::provider(400, "Bad request.")
        );
        assert_eq!(
            explain_turned_down_effort(&model, Some(High), AgentError::provider(422, "  ")),
            AgentError::provider(422, "  ")
        );
        for named in [
            "Extra inputs are not permitted: body.reasoning.effort",
            "Unknown field reasoningEffort",
            "unsupported parameter: Reasoning Effort",
            "{\"loc\":[\"body\",\"reasoning_effort\"],\"msg\":\"extra fields not permitted\"}",
        ] {
            let explained =
                explain_turned_down_effort(&model, Some(High), AgentError::provider(422, named));
            assert!(
                explained.to_string().ends_with(TURNED_DOWN_EFFORT_HINT),
                "{named}"
            );
        }
        let unrelated = AgentError::provider(400, "max_tokens must be at most 4096");
        assert_eq!(
            explain_turned_down_effort(&model, Some(High), unrelated.clone()),
            unrelated
        );

        assert_eq!(
            explain_turned_down_effort(&model, None, refused.clone()),
            refused
        );
        let overflow = AgentError::provider(400, "maximum context length is 8192 tokens");
        assert_eq!(
            explain_turned_down_effort(&model, Some(High), overflow.clone()),
            overflow
        );
        let busy = AgentError::provider(503, "overloaded");
        assert_eq!(
            explain_turned_down_effort(&model, Some(High), busy.clone()),
            busy
        );
        let openai = resolved(
            "openai",
            "gpt-5",
            Wire::OpenAiResponses {
                base_url: "https://api.openai.com/v1".into(),
            },
        );
        assert_eq!(
            explain_turned_down_effort(&openai, Some(High), refused.clone()),
            refused
        );
    }

    #[test]
    fn glm_ids_read_as_major_and_minor_versions() {
        assert_eq!(glm_version("glm-5.3"), Some((5, 3)));
        assert_eq!(glm_version("GLM-5.3-Flash"), Some((5, 3)));
        assert_eq!(glm_version("glm-4.5-air"), Some((4, 5)));
        assert_eq!(glm_version("glm-4.6v"), Some((4, 6)));
        assert_eq!(glm_version("glm-5-turbo"), Some((5, 0)));
        assert_eq!(glm_version("glm-5.10"), Some((5, 10)));
        assert_eq!(glm_version("glm-ocr"), None);
        assert_eq!(glm_version("codegeex-4"), None);
        assert!(zai_forces_thinking("glm-5.3"));
        assert!(zai_forces_thinking("glm-6"));
        assert!(zai_forces_thinking("glm-5.10"));
        assert!(!zai_forces_thinking("glm-5.2"));
        assert!(!zai_forces_thinking("glm-4.6"));
        assert!(!zai_forces_thinking("codegeex-4"));
    }

    #[test]
    fn glm_models_offer_levels_or_an_off_switch_by_version() {
        let caps = ModelCaps::default();
        for model in ["glm-5.3", "glm-5.3-flash", "glm-6", "glm-5.10"] {
            assert_eq!(
                effort_choices("zai", model, &caps),
                vec![Low, High, Max],
                "{model}"
            );
        }
        for model in [
            "glm-4.5",
            "glm-4.5-air",
            "glm-4.6v",
            "glm-4.7",
            "glm-5",
            "glm-5.2",
        ] {
            assert_eq!(effort_choices("zai", model, &caps), vec![Off], "{model}");
        }
        for model in ["glm-4-plus", "glm-4.1v", "codegeex-4"] {
            assert!(effort_choices("zai", model, &caps).is_empty(), "{model}");
        }
        let older = resolved(
            "zai",
            "glm-4.6",
            Wire::OpenAiChat {
                base_url: "https://api.z.ai/api/coding/paas/v4".into(),
                reasoning_content: true,
            },
        );
        assert_eq!(effective_effort(&older, Some(Effort::Off)), Some(Off));
        assert_eq!(effective_effort(&older, None), None);
    }

    #[test]
    fn effort_names_parse_exactly() {
        assert_eq!(Effort::parse("xhigh"), Some(Xhigh));
        assert_eq!(Effort::parse("none"), Some(Off));
        assert_eq!(Effort::parse("High"), None);
        assert_eq!(Effort::parse("default"), None);
        assert_eq!(serde_json::to_value(Off).unwrap(), "none");
    }
}
