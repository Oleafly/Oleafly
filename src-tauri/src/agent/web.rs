use std::sync::Arc;

use oleafly_agent::tools::web::{
    web_fetch_schema, web_search_schema, SearchKey, WebToolContext, WEB_FETCH_TOOL, WEB_SEARCH_TOOL,
};
use oleafly_agent::{native_web, AgentEvent, CompletionRequest, NativeWeb, Resolved, WebTools};

pub(crate) const WEB_USER_AGENT: &str = concat!(
    "Oleafly/",
    env!("CARGO_PKG_VERSION"),
    " (+https://oleafly.com)"
);

pub(crate) fn configured_search_key() -> Option<SearchKey> {
    let secrets = crate::secrets::read_connector_secrets().ok()?;
    let chosen = crate::config::web_search_provider_choice();
    SearchKey::from_connectors(chosen.as_deref(), |id| secrets.get(id).map(String::as_str))
}

#[tauri::command]
pub fn web_search_provider() -> Option<String> {
    crate::config::web_search_provider_choice()
}

#[tauri::command]
pub fn set_web_search_provider(provider: Option<String>) -> Result<(), String> {
    crate::config::set_web_search_provider_choice(provider.as_deref())
}

pub(crate) struct RunWeb {
    pub ctx: Option<Arc<WebToolContext>>,
    pub notices: Vec<AgentEvent>,
}

pub(crate) fn add_local_web_tools(
    request: &mut CompletionRequest,
    resolved: &Resolved,
    has_search_key: bool,
) -> Vec<AgentEvent> {
    let Some(web) = request.web.filter(|web| web.any()) else {
        return Vec::new();
    };
    let native = native_web(
        &resolved.provider_id,
        &resolved.wire,
        &resolved.model_id,
        Some(web),
    );
    add_missing_web_tools(request, web, native, has_search_key)
}

fn add_missing_web_tools(
    request: &mut CompletionRequest,
    web: WebTools,
    native: NativeWeb,
    has_search_key: bool,
) -> Vec<AgentEvent> {
    let has = |request: &CompletionRequest, name: &str| {
        request.tools.iter().any(|tool| tool.name == name)
    };
    let mut notices = Vec::new();
    if web.search && !native.search {
        if has_search_key {
            if !has(request, WEB_SEARCH_TOOL) {
                request.tools.push(web_search_schema());
            }
        } else {
            notices.push(AgentEvent::Notice {
                code: "web_search_unavailable".into(),
                detail: None,
            });
        }
    }
    if web.fetch && !native.fetch && !has(request, WEB_FETCH_TOOL) {
        request.tools.push(web_fetch_schema());
    }
    notices
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HostedWeb {
    All,
    SearchOnly,
    Off,
}

pub(crate) fn prepare_run_web_with(
    request: &mut CompletionRequest,
    resolved: &Resolved,
    key: Option<SearchKey>,
    hosted: HostedWeb,
) -> Result<RunWeb, String> {
    let Some(web) = request.web.filter(|web| web.any()) else {
        return Ok(RunWeb {
            ctx: None,
            notices: Vec::new(),
        });
    };
    let notices = match hosted {
        HostedWeb::All => add_local_web_tools(request, resolved, key.is_some()),
        HostedWeb::SearchOnly => {
            let native = native_web(
                &resolved.provider_id,
                &resolved.wire,
                &resolved.model_id,
                Some(web),
            );
            let search = web.search && native.search;
            request.web = search.then_some(WebTools {
                search: true,
                fetch: false,
            });
            let kept = NativeWeb {
                search,
                fetch: false,
            };
            add_missing_web_tools(request, web, kept, key.is_some())
        }
        HostedWeb::Off => {
            request.web = None;
            add_missing_web_tools(request, web, NativeWeb::default(), key.is_some())
        }
    };
    let ctx = WebToolContext::new(key, WEB_USER_AGENT).map_err(|error| error.to_string())?;
    ctx.observe_messages(&request.messages);
    Ok(RunWeb {
        ctx: Some(Arc::new(ctx)),
        notices,
    })
}

pub(crate) fn web_tool_names(ctx: &WebToolContext) -> Vec<String> {
    let mut names = vec![WEB_FETCH_TOOL.to_string()];
    if ctx.has_search() {
        names.push(WEB_SEARCH_TOOL.to_string());
    }
    names
}

#[cfg(test)]
mod tests {
    use super::*;
    use oleafly_agent::{ModelCaps, WebTools, Wire};

    fn resolved(provider: &str, model: &str, wire: Wire) -> Resolved {
        Resolved {
            provider_id: provider.into(),
            model_id: model.into(),
            credential: "k".into(),
            auth: Some("k".into()),
            wire,
            caps: ModelCaps::default(),
        }
    }

    fn anthropic_resolved(model: &str) -> Resolved {
        resolved(
            "anthropic",
            model,
            Wire::Anthropic {
                base_url: "https://api.anthropic.com/v1".into(),
            },
        )
    }

    fn google_resolved(model: &str) -> Resolved {
        resolved(
            "google",
            model,
            Wire::Google {
                base_url: "https://generativelanguage.googleapis.com/v1beta".into(),
            },
        )
    }

    fn web_request() -> CompletionRequest {
        CompletionRequest {
            web: Some(WebTools {
                search: true,
                fetch: true,
            }),
            ..CompletionRequest::prompt("s", "u")
        }
    }

    #[test]
    fn prepare_run_web_adds_only_missing_local_tools() {
        let mut request = web_request();
        let run = prepare_run_web_with(
            &mut request,
            &anthropic_resolved("claude-opus-5-5"),
            None,
            HostedWeb::All,
        )
        .unwrap();
        assert!(request.tools.is_empty() && run.notices.is_empty() && run.ctx.is_some());

        let mut gemini = web_request();
        let run = prepare_run_web_with(
            &mut gemini,
            &google_resolved("gemini-3.8-flash"),
            None,
            HostedWeb::All,
        )
        .unwrap();
        assert_eq!(
            gemini
                .tools
                .iter()
                .map(|tool| tool.name.as_str())
                .collect::<Vec<_>>(),
            ["web_fetch"]
        );
        assert!(matches!(
            run.notices.as_slice(),
            [AgentEvent::Notice { code, .. }] if code == "web_search_unavailable"
        ));
        prepare_run_web_with(
            &mut gemini,
            &google_resolved("gemini-3.8-flash"),
            Some(SearchKey::Brave("k".into())),
            HostedWeb::All,
        )
        .unwrap();
        assert_eq!(
            gemini
                .tools
                .iter()
                .filter(|tool| tool.name == "web_fetch")
                .count(),
            1
        );
        assert_eq!(
            gemini
                .tools
                .iter()
                .filter(|tool| tool.name == "web_search")
                .count(),
            1
        );

        let mut off = CompletionRequest::prompt("s", "u");
        let run = prepare_run_web_with(
            &mut off,
            &google_resolved("gemini-3.8-flash"),
            None,
            HostedWeb::All,
        )
        .unwrap();
        assert!(run.ctx.is_none() && off.tools.is_empty());
    }

    #[test]
    fn an_untrusted_folder_uses_the_local_web_tools_the_trust_prompt_covers() {
        let names = |request: &CompletionRequest| {
            let mut names: Vec<String> =
                request.tools.iter().map(|tool| tool.name.clone()).collect();
            names.sort_unstable();
            names
        };
        let mut request = web_request();
        let run = prepare_run_web_with(
            &mut request,
            &anthropic_resolved("claude-opus-5-5"),
            Some(SearchKey::Brave("k".into())),
            HostedWeb::Off,
        )
        .unwrap();
        assert_eq!(request.web, None);
        assert_eq!(names(&request), ["web_fetch", "web_search"]);
        assert!(run.ctx.is_some() && run.notices.is_empty());
        let body =
            oleafly_agent::complete::wire_body(&anthropic_resolved("claude-opus-5-5"), &request)
                .unwrap()
                .to_string();
        assert!(
            !body.contains("web_search_2") && !body.contains("web_fetch_2"),
            "{body}"
        );

        let mut keyless = web_request();
        let run = prepare_run_web_with(
            &mut keyless,
            &anthropic_resolved("claude-opus-5-5"),
            None,
            HostedWeb::Off,
        )
        .unwrap();
        assert_eq!(names(&keyless), ["web_fetch"]);
        assert!(matches!(
            run.notices.as_slice(),
            [AgentEvent::Notice { code, .. }] if code == "web_search_unavailable"
        ));
    }

    #[test]
    fn search_only_keeps_hosted_search_and_runs_fetch_locally() {
        let names = |request: &CompletionRequest| {
            let mut names: Vec<String> =
                request.tools.iter().map(|tool| tool.name.clone()).collect();
            names.sort_unstable();
            names
        };
        let mut request = web_request();
        let run = prepare_run_web_with(
            &mut request,
            &anthropic_resolved("claude-opus-5-5"),
            None,
            HostedWeb::SearchOnly,
        )
        .unwrap();
        assert_eq!(
            request.web,
            Some(WebTools {
                search: true,
                fetch: false
            })
        );
        assert_eq!(names(&request), ["web_fetch"]);
        assert!(run.ctx.is_some() && run.notices.is_empty());
        let body =
            oleafly_agent::complete::wire_body(&anthropic_resolved("claude-opus-5-5"), &request)
                .unwrap()
                .to_string();
        assert!(
            body.contains("web_search_2") && !body.contains("web_fetch_2"),
            "{body}"
        );

        let mut fetch_only = CompletionRequest {
            web: Some(WebTools {
                search: false,
                fetch: true,
            }),
            ..CompletionRequest::prompt("s", "u")
        };
        let run = prepare_run_web_with(
            &mut fetch_only,
            &anthropic_resolved("claude-opus-5-5"),
            None,
            HostedWeb::SearchOnly,
        )
        .unwrap();
        assert_eq!(fetch_only.web, None);
        assert_eq!(names(&fetch_only), ["web_fetch"]);
        assert!(run.ctx.is_some());

        let mut gemini = web_request();
        let run = prepare_run_web_with(
            &mut gemini,
            &google_resolved("gemini-3.8-flash"),
            Some(SearchKey::Brave("k".into())),
            HostedWeb::SearchOnly,
        )
        .unwrap();
        assert_eq!(gemini.web, None);
        assert_eq!(names(&gemini), ["web_fetch", "web_search"]);
        assert!(run.ctx.is_some() && run.notices.is_empty());
    }

    #[test]
    fn a_child_on_another_model_gets_the_local_tools_it_lacks() {
        let mut request = web_request();
        assert!(
            add_local_web_tools(&mut request, &anthropic_resolved("claude-opus-5-5"), true)
                .is_empty()
        );
        assert!(request.tools.is_empty());
        let notices = add_local_web_tools(&mut request, &google_resolved("gemini-3.8-flash"), true);
        assert!(notices.is_empty());
        let mut names: Vec<_> = request
            .tools
            .iter()
            .map(|tool| tool.name.as_str())
            .collect();
        names.sort_unstable();
        assert_eq!(names, ["web_fetch", "web_search"]);
        let ctx = WebToolContext::new(None, WEB_USER_AGENT).unwrap();
        assert_eq!(web_tool_names(&ctx), ["web_fetch"]);
    }
}
