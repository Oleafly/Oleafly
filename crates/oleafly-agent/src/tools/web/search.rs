use serde_json::{json, Value};

use super::{SearchHit, SearchKey, WebClient, WebError, WebResult, MAX_SEARCH_RESULTS};

const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const BRAVE_URL: &str = "https://api.search.brave.com/res/v1/web/search";
const TAVILY_URL: &str = "https://api.tavily.com/search";
const SERPER_URL: &str = "https://google.serper.dev/search";
const KEENABLE_URL: &str = "https://api.keenable.ai/v1/search";
const EXA_URL: &str = "https://api.exa.ai/search";
const PERPLEXITY_URL: &str = "https://api.perplexity.ai/search";
const PARALLEL_URL: &str = "https://api.parallel.ai/v1/search";
const FIRECRAWL_URL: &str = "https://api.firecrawl.dev/v2/search";
const SNIPPET_CHARS: usize = 500;

fn text(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn optional(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

fn strip_tags(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut inside = false;
    for character in text.chars() {
        match character {
            '<' => inside = true,
            '>' => inside = false,
            _ if !inside => out.push(character),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

fn hits(entries: Option<&Value>, build: impl Fn(&Value) -> SearchHit) -> Vec<SearchHit> {
    entries
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(build)
        .filter(|hit| !hit.url.is_empty())
        .take(MAX_SEARCH_RESULTS)
        .collect()
}

pub(crate) fn parse_brave(body: &Value) -> Vec<SearchHit> {
    hits(body.pointer("/web/results"), |result| SearchHit {
        title: strip_tags(&text(result, "title")),
        url: text(result, "url"),
        snippet: strip_tags(&text(result, "description")),
        published: optional(result, "age"),
    })
}

pub(crate) fn parse_tavily(body: &Value) -> Vec<SearchHit> {
    hits(body.get("results"), |result| SearchHit {
        title: text(result, "title"),
        url: text(result, "url"),
        snippet: text(result, "content"),
        published: optional(result, "published_date"),
    })
}

pub(crate) fn parse_serper(body: &Value) -> Vec<SearchHit> {
    hits(body.get("organic"), |result| SearchHit {
        title: text(result, "title"),
        url: text(result, "link"),
        snippet: text(result, "snippet"),
        published: optional(result, "date"),
    })
}

pub(crate) fn parse_keenable(body: &Value) -> Vec<SearchHit> {
    hits(body.get("results"), |result| SearchHit {
        title: text(result, "title"),
        url: text(result, "url"),
        snippet: text(result, "snippet"),
        published: optional(result, "published_at"),
    })
}

fn clipped(snippet: String) -> String {
    match snippet.char_indices().nth(SNIPPET_CHARS) {
        Some((cut, _)) => format!("{}…", &snippet[..cut]),
        None => snippet,
    }
}

pub(crate) fn parse_exa(body: &Value) -> Vec<SearchHit> {
    hits(body.get("results"), |result| SearchHit {
        title: text(result, "title"),
        url: text(result, "url"),
        snippet: clipped(text(result, "text")),
        published: optional(result, "publishedDate"),
    })
}

pub(crate) fn parse_perplexity(body: &Value) -> Vec<SearchHit> {
    hits(body.get("results"), |result| SearchHit {
        title: text(result, "title"),
        url: text(result, "url"),
        snippet: clipped(text(result, "snippet")),
        published: optional(result, "date"),
    })
}

pub(crate) fn parse_parallel(body: &Value) -> Vec<SearchHit> {
    hits(body.get("results"), |result| SearchHit {
        title: text(result, "title"),
        url: text(result, "url"),
        snippet: clipped(
            result
                .get("excerpts")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join("\n"),
        ),
        published: optional(result, "publish_date"),
    })
}

pub(crate) fn parse_firecrawl(body: &Value) -> Vec<SearchHit> {
    hits(body.pointer("/data/web"), |result| SearchHit {
        title: text(result, "title"),
        url: text(result, "url"),
        snippet: clipped(text(result, "description")),
        published: optional(result, "date"),
    })
}

pub(crate) fn search_error(provider: &'static str, status: u16, _body: &str) -> WebError {
    WebError::Search {
        provider,
        status: Some(status),
    }
}

pub(crate) fn provider_name(key: &SearchKey) -> &'static str {
    match key {
        SearchKey::Brave(_) => "Brave Search",
        SearchKey::Tavily(_) => "Tavily",
        SearchKey::Serper(_) => "Serper",
        SearchKey::Keenable(_) => "Keenable",
        SearchKey::Exa(_) => "Exa",
        SearchKey::Perplexity(_) => "Perplexity",
        SearchKey::Parallel(_) => "Parallel",
        SearchKey::Firecrawl(_) => "Firecrawl",
    }
}

fn unreachable(provider: &'static str) -> WebError {
    WebError::Search {
        provider,
        status: None,
    }
}

fn request(
    client: &WebClient,
    query: &str,
    key: &SearchKey,
    count: usize,
) -> WebResult<reqwest::RequestBuilder> {
    let count = count.clamp(1, MAX_SEARCH_RESULTS);
    Ok(match key {
        SearchKey::Brave(token) => {
            let mut url =
                reqwest::Url::parse(BRAVE_URL).map_err(|_| unreachable(provider_name(key)))?;
            url.query_pairs_mut()
                .append_pair("q", query)
                .append_pair("count", &count.to_string());
            client
                .api
                .get(url)
                .header("Accept", "application/json")
                .header("X-Subscription-Token", sensitive(token)?)
        }
        SearchKey::Tavily(token) => client
            .api
            .post(TAVILY_URL)
            .header("Authorization", sensitive(&format!("Bearer {token}"))?)
            .json(&json!({ "query": query, "max_results": count, "search_depth": "basic" })),
        SearchKey::Serper(token) => client
            .api
            .post(SERPER_URL)
            .header("X-API-KEY", sensitive(token)?)
            .json(&json!({ "q": query, "num": count })),
        SearchKey::Keenable(token) => client
            .api
            .post(KEENABLE_URL)
            .header("X-API-Key", sensitive(token)?)
            .json(&json!({
                "query": query,
                "max_results": count,
                "snippet_max_length": SNIPPET_CHARS,
            })),
        SearchKey::Exa(token) => client
            .api
            .post(EXA_URL)
            .header("x-api-key", sensitive(token)?)
            .json(&json!({
                "query": query,
                "numResults": count,
                "contents": { "text": { "maxCharacters": SNIPPET_CHARS } },
            })),
        SearchKey::Perplexity(token) => client
            .api
            .post(PERPLEXITY_URL)
            .header("Authorization", sensitive(&format!("Bearer {token}"))?)
            .header("X-Pplx-Integration", "oleafly")
            .json(&json!({ "query": query, "max_results": count })),
        SearchKey::Parallel(token) => client
            .api
            .post(PARALLEL_URL)
            .header("x-api-key", sensitive(token)?)
            .json(&json!({
                "objective": query,
                "search_queries": [query],
                "mode": "fast",
                "advanced_settings": { "max_results": count },
                "max_chars_total": count * SNIPPET_CHARS,
            })),
        SearchKey::Firecrawl(token) => client
            .api
            .post(FIRECRAWL_URL)
            .header("Authorization", sensitive(&format!("Bearer {token}"))?)
            .json(&json!({
                "query": query,
                "limit": count,
                "sources": ["web"],
                "highlights": { "maxCharacters": SNIPPET_CHARS },
                "origin": "oleafly",
            })),
    })
}

pub(crate) async fn search(
    client: &WebClient,
    query: &str,
    key: &SearchKey,
    count: usize,
) -> WebResult<Vec<SearchHit>> {
    let provider = provider_name(key);
    let response = request(client, query, key, count)?
        .send()
        .await
        .map_err(|_| unreachable(provider))?;
    let status = response.status().as_u16();
    let body = super::read_limited(response, MAX_RESPONSE_BYTES)
        .await
        .map_err(|_| unreachable(provider))?
        .0;
    if !(200..300).contains(&status) {
        return Err(search_error(
            provider,
            status,
            &String::from_utf8_lossy(&body),
        ));
    }
    let value: Value = serde_json::from_slice(&body).map_err(|_| unreachable(provider))?;
    Ok(match key {
        SearchKey::Brave(_) => parse_brave(&value),
        SearchKey::Tavily(_) => parse_tavily(&value),
        SearchKey::Serper(_) => parse_serper(&value),
        SearchKey::Keenable(_) => parse_keenable(&value),
        SearchKey::Exa(_) => parse_exa(&value),
        SearchKey::Perplexity(_) => parse_perplexity(&value),
        SearchKey::Parallel(_) => parse_parallel(&value),
        SearchKey::Firecrawl(_) => parse_firecrawl(&value),
    })
}

fn sensitive(value: &str) -> WebResult<reqwest::header::HeaderValue> {
    let mut header =
        reqwest::header::HeaderValue::from_str(value).map_err(|_| WebError::Search {
            provider: "the search provider",
            status: None,
        })?;
    header.set_sensitive(true);
    Ok(header)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_search_provider_parses_into_hits() {
        let brave = parse_brave(&json!({"web":{"results":[
            {"title":"<strong>Claude</strong> Shannon","url":"https://e.org/a","description":"Father of <strong>x</strong> &amp; y","age":"2 days ago"},
            {"title":"No url"}
        ]}}));
        assert_eq!(brave.len(), 1);
        assert_eq!(brave[0].title, "Claude Shannon");
        assert_eq!(brave[0].snippet, "Father of x & y");
        assert_eq!(brave[0].published.as_deref(), Some("2 days ago"));
        let tavily = parse_tavily(
            &json!({"results":[{"title":"T","url":"https://t.org","content":"c","published_date":"2026-01-01"}]}),
        );
        assert_eq!(tavily[0].snippet, "c");
        let serper =
            parse_serper(&json!({"organic":[{"title":"S","link":"https://s.org","snippet":"s"}]}));
        assert_eq!(serper[0].url, "https://s.org");
        assert_eq!(serper[0].published, None);
        let keenable = parse_keenable(&json!({"query":"q","mode":"pro","results":[
            {"title":"Explained: The Shannon limit","url":"https://news.mit.edu/2010/explained-shannon-0115","description":"","snippet":"# Explained: The Shannon limit\nA 1948 paper","published_at":"2010-01-19T10:00:00Z","acquired_at":"2026-11-25T12:06:38Z"},
            {"title":"Undated","url":"https://k.org","snippet":"k"},
            {"title":"No url","snippet":"x"}
        ]}));
        assert_eq!(keenable.len(), 2);
        assert_eq!(keenable[0].title, "Explained: The Shannon limit");
        assert_eq!(
            keenable[0].snippet,
            "# Explained: The Shannon limit\nA 1948 paper"
        );
        assert_eq!(
            keenable[0].published.as_deref(),
            Some("2010-01-19T10:00:00Z")
        );
        assert_eq!(keenable[1].published, None);
        let exa = parse_exa(&json!({"requestId":"r","results":[
            {"title":"E","url":"https://e.org","text":"exa text","publishedDate":"2026-01-02T00:00:00.000Z","author":null},
            {"title":"No url","text":"x"}
        ]}));
        assert_eq!(exa.len(), 1);
        assert_eq!(exa[0].snippet, "exa text");
        assert_eq!(
            exa[0].published.as_deref(),
            Some("2026-01-02T00:00:00.000Z")
        );
        let perplexity = parse_perplexity(
            &json!({"id":"p","results":[{"title":"P","url":"https://p.org","snippet":"p text","date":"2026-01-03"}]}),
        );
        assert_eq!(perplexity[0].snippet, "p text");
        assert_eq!(perplexity[0].published.as_deref(), Some("2026-01-03"));
        let parallel = parse_parallel(&json!({"search_id":"s","session_id":"x","results":[
            {"url":"https://q.org","title":null,"excerpts":["first","second"],"publish_date":null}
        ]}));
        assert_eq!(parallel[0].title, "");
        assert_eq!(parallel[0].snippet, "first\nsecond");
        assert_eq!(parallel[0].published, None);
        let firecrawl = parse_firecrawl(&json!({"success":true,"data":{"web":[
            {"title":"Claude Shannon","url":"https://fc.org/a","description":"Information theory","date":"2026-01-04"},
            {"title":"Undated","url":"https://fc.org/b","description":"No date"},
            {"title":"No url","description":"ignored"}
        ]}}));
        assert_eq!(firecrawl.len(), 2);
        assert_eq!(firecrawl[0].title, "Claude Shannon");
        assert_eq!(firecrawl[0].url, "https://fc.org/a");
        assert_eq!(firecrawl[0].snippet, "Information theory");
        assert_eq!(firecrawl[0].published.as_deref(), Some("2026-01-04"));
        assert_eq!(firecrawl[1].published, None);
    }

    #[test]
    fn long_snippets_are_cut_at_a_character_boundary() {
        let long = "é".repeat(SNIPPET_CHARS + 20);
        let perplexity = parse_perplexity(
            &json!({"results":[{"title":"P","url":"https://p.org","snippet": long}]}),
        );
        assert_eq!(perplexity[0].snippet.chars().count(), SNIPPET_CHARS + 1);
        assert!(perplexity[0].snippet.ends_with('…'));
        let parallel =
            parse_parallel(&json!({"results":[{"url":"https://q.org","excerpts":[long]}]}));
        assert_eq!(parallel[0].snippet.chars().count(), SNIPPET_CHARS + 1);
        let firecrawl = parse_firecrawl(
            &json!({"success":true,"data":{"web":[{"title":"F","url":"https://fc.org","description": long}]}}),
        );
        assert_eq!(firecrawl[0].snippet.chars().count(), SNIPPET_CHARS + 1);
        assert!(firecrawl[0].snippet.ends_with('…'));
        let short =
            parse_exa(&json!({"results":[{"title":"E","url":"https://e.org","text":"short"}]}));
        assert_eq!(short[0].snippet, "short");
    }

    #[test]
    fn each_search_provider_sends_its_key_in_its_own_header() {
        let client = WebClient::for_tests();
        for (key, url, header) in [
            (
                SearchKey::Brave("k".into()),
                BRAVE_URL,
                "X-Subscription-Token",
            ),
            (SearchKey::Tavily("k".into()), TAVILY_URL, "Authorization"),
            (SearchKey::Serper("k".into()), SERPER_URL, "X-API-KEY"),
            (SearchKey::Keenable("k".into()), KEENABLE_URL, "X-API-Key"),
            (SearchKey::Exa("k".into()), EXA_URL, "x-api-key"),
            (
                SearchKey::Perplexity("k".into()),
                PERPLEXITY_URL,
                "Authorization",
            ),
            (SearchKey::Parallel("k".into()), PARALLEL_URL, "x-api-key"),
            (
                SearchKey::Firecrawl("k".into()),
                FIRECRAWL_URL,
                "Authorization",
            ),
        ] {
            let request = request(&client, "q", &key, 3).unwrap().build().unwrap();
            assert!(request.url().as_str().starts_with(url), "{}", request.url());
            assert!(request.headers()[header].is_sensitive(), "{header}");
        }
    }

    #[test]
    fn keenable_asks_for_at_most_ten_short_snippets() {
        let request = request(
            &WebClient::for_tests(),
            "claude shannon",
            &SearchKey::Keenable("keen_k".into()),
            50,
        )
        .unwrap()
        .build()
        .unwrap();
        assert_eq!(request.headers()["X-API-Key"], "keen_k");
        let body = request.body().and_then(reqwest::Body::as_bytes).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(body).unwrap(),
            json!({"query": "claude shannon", "max_results": 10, "snippet_max_length": 500})
        );
    }

    #[test]
    fn exa_perplexity_and_parallel_get_bounded_bodies() {
        let client = WebClient::for_tests();
        let body = |key: SearchKey| {
            let request = request(&client, "claude shannon", &key, 50)
                .unwrap()
                .build()
                .unwrap();
            serde_json::from_slice::<Value>(
                request.body().and_then(reqwest::Body::as_bytes).unwrap(),
            )
            .unwrap()
        };
        assert_eq!(
            body(SearchKey::Exa("k".into())),
            json!({"query": "claude shannon", "numResults": 10, "contents": {"text": {"maxCharacters": 500}}})
        );
        assert_eq!(
            body(SearchKey::Perplexity("k".into())),
            json!({"query": "claude shannon", "max_results": 10})
        );
        assert_eq!(
            body(SearchKey::Parallel("k".into())),
            json!({
                "objective": "claude shannon",
                "search_queries": ["claude shannon"],
                "mode": "fast",
                "advanced_settings": {"max_results": 10},
                "max_chars_total": 5000
            })
        );
        let fc_request = request(
            &client,
            "claude shannon",
            &SearchKey::Firecrawl("fc-key".into()),
            50,
        )
        .unwrap()
        .build()
        .unwrap();
        assert_eq!(fc_request.headers()["Authorization"], "Bearer fc-key");
        assert_eq!(
            serde_json::from_slice::<Value>(
                fc_request.body().and_then(reqwest::Body::as_bytes).unwrap()
            )
            .unwrap(),
            json!({
                "query": "claude shannon",
                "limit": 10,
                "sources": ["web"],
                "highlights": {"maxCharacters": 500},
                "origin": "oleafly"
            })
        );
    }

    #[test]
    fn search_errors_never_echo_the_key_or_the_body() {
        let error = search_error(
            "Brave Search",
            401,
            r#"{"error":"invalid token sk-secret-123"}"#,
        );
        assert!(!error.to_string().contains("sk-secret-123"));
        assert!(error.to_string().contains("Brave Search"));
        assert!(search_error("Tavily", 429, "")
            .to_string()
            .contains("rate-limiting"));
        assert!(search_error("Serper", 500, "")
            .to_string()
            .contains("HTTP 500"));
        assert_eq!(
            search_error("Keenable", 401, r#"{"code":"invalid_api_key"}"#).to_string(),
            "Keenable rejected the web search key."
        );
        assert_eq!(
            search_error("Firecrawl", 401, r#"{"error":"Unauthorized: fc-secret"}"#).to_string(),
            "Firecrawl rejected the web search key."
        );
    }
}
