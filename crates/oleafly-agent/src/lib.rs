pub mod caps;
pub mod complete;
pub mod effort;
pub mod error;
pub mod event;
#[allow(dead_code)]
pub mod items;
pub mod message;
pub mod models;
pub mod pricing;
pub mod provider;
pub mod run;
pub mod session;
pub mod sse;
pub mod stream;
pub mod tasks;
pub mod tool;
pub mod tools;
pub mod wire;

pub use caps::{BudgetRange, ModelCaps, ReasoningCaps, MAX_AGENT_DOCUMENTS, MAX_RUN_START_IMAGES};
pub use complete::{
    cap_output_tokens, complete, CompletionRequest, CompletionResponse, InputTokenSemantics, Usage,
    WebTools,
};
pub use effort::{
    apply_custom_effort, clamp_effort, effective_effort, effort_choices,
    explain_turned_down_effort, sends_custom_effort, Effort,
};
pub use error::{AgentError, Result};
pub use event::{AgentEvent, ToolWithdrawal};
pub use message::{ContentPart, Message, ProviderWire, Role, SUPPORTED_IMAGE_TYPES};
pub use models::{list_models, ModelInfo};
pub use provider::{resolve, CustomProvider, ProviderConfig, Resolved, Wire};
pub use run::{
    bound_tool_output, run_agent, run_agent_with_pipeline, validate_completion_request, RunConfig,
    RunOutcome, SteerHandle, TokenBudget, ToolOutput, ToolPipeline, ToolRunner,
};
pub use session::turn::assistant_message;
pub use stream::{
    is_output_limit_stop, is_refusal_stop, stream_completion, StreamOutcome, ToolCall,
};
pub use tasks::CancellationToken;
pub use tool::ToolSchema;
pub use tools::deadline::{
    awaiting_approval, AwaitingApproval, RunClock, ToolDeadline, MAX_TOOL_EXECUTION_DURATION,
    TOOL_TIMED_OUT,
};
pub use tools::orchestrator::{
    classification_from_policy, ApprovalRequirement, PolicyDecision, ToolOrchestrator, ToolRisk,
};
pub use tools::parallel::ToolGate;
pub use tools::registry::{ParallelPolicy, RegisteredTool, ToolExposure, ToolRegistry};
pub use wire::replays_reasoning;
pub use wire::server_tools::{native_web, NativeWeb};

use std::sync::LazyLock;
use std::time::Duration;

fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .user_agent(concat!("oleafly/", env!("CARGO_PKG_VERSION")))
}

pub fn build_client() -> Result<reqwest::Client> {
    client_builder()
        .build()
        .map_err(|error| AgentError::Transport(format!("HTTP client setup failed: {error}")))
}

static DIRECT_CLIENT: LazyLock<Option<reqwest::Client>> = LazyLock::new(|| {
    client_builder()
        .no_proxy()
        .pool_max_idle_per_host(0)
        .build()
        .ok()
});

pub fn is_this_computer(url: &url::Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(name)) => name == "localhost" || name.ends_with(".localhost"),
        Some(url::Host::Ipv4(address)) => address.is_loopback(),
        Some(url::Host::Ipv6(address)) => address.is_loopback(),
        None => false,
    }
}

pub fn skip_proxy_on_this_computer(
    builder: reqwest::ClientBuilder,
    url: &url::Url,
) -> reqwest::ClientBuilder {
    if is_this_computer(url) {
        builder.no_proxy()
    } else {
        builder
    }
}

pub(crate) fn client_for<'a>(client: &'a reqwest::Client, base_url: &str) -> &'a reqwest::Client {
    if url::Url::parse(base_url).is_ok_and(|url| is_this_computer(&url)) {
        DIRECT_CLIENT.as_ref().unwrap_or(client)
    } else {
        client
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    fn answering(status: &'static str, body: &'static str) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let _ = stream.read(&mut [0_u8; 8192]);
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        format!("http://{address}")
    }

    fn behind_a_proxy() -> reqwest::ClientBuilder {
        let proxy = answering("502 Bad Gateway", "");
        client_builder().proxy(reqwest::Proxy::all(proxy).unwrap())
    }

    #[tokio::test]
    async fn a_model_server_on_this_computer_is_reached_past_the_system_proxy() {
        let server = answering("200 OK", r#"{"data":[{"id":"qwen3"}]}"#);
        let client = behind_a_proxy().build().unwrap();
        let through = client.get(&server).send().await.unwrap();
        assert_eq!(through.status(), 502);

        let mut resolved = Resolved {
            provider_id: "ollama".into(),
            model_id: "qwen3".into(),
            credential: String::new(),
            auth: None,
            wire: Wire::OpenAiChat {
                base_url: format!("{server}/v1"),
                reasoning_content: false,
            },
            caps: ModelCaps::default(),
        };
        let models = list_models(&client, &resolved).await.unwrap();
        assert_eq!(models[0].id, "qwen3");
        let chat = wire::request_builder(&client, &resolved, false);
        assert_eq!(chat.send().await.unwrap().status(), 200);

        resolved.wire = Wire::OpenAiChat {
            base_url: "http://models.uni.edu/v1".into(),
            reasoning_content: false,
        };
        let hosted = wire::request_builder(&client, &resolved, false);
        assert_eq!(hosted.send().await.unwrap().status(), 502);
    }

    #[tokio::test]
    async fn a_client_made_for_an_address_on_this_computer_uses_no_proxy() {
        let server = answering("200 OK", "{}");
        for (address, status) in [(server.as_str(), 200), ("http://models.uni.edu", 502)] {
            let url = url::Url::parse(address).unwrap();
            let client = skip_proxy_on_this_computer(behind_a_proxy(), &url)
                .build()
                .unwrap();
            assert_eq!(client.get(url).send().await.unwrap().status(), status);
        }
    }

    #[test]
    fn only_loopback_addresses_count_as_this_computer() {
        for (address, expected) in [
            ("http://127.0.0.1:11434", true),
            ("http://127.8.0.1", true),
            ("http://[::1]:11434", true),
            ("http://LOCALHOST:1234/v1", true),
            ("http://models.localhost", true),
            ("http://192.168.1.9:11434", false),
            ("http://localhost.uni.edu", false),
        ] {
            let url = url::Url::parse(address).unwrap();
            assert_eq!(is_this_computer(&url), expected, "{address}");
        }
    }
}
