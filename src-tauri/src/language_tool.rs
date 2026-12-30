use std::net::IpAddr;
use std::sync::LazyLock;
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::Url;
use serde::{Deserialize, Serialize};

use oleafly_agent::is_this_computer;

use crate::app_error::AppError;

const MAX_TEXT_CHARS: usize = 60_000;
const MAX_REPLY_BYTES: usize = 8 * 1024 * 1024;
const MAX_FINDINGS: usize = 2_000;
const MAX_REPLACEMENTS: usize = 8;
const MAX_FIELD_CHARS: usize = 512;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(4);
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
const STATUS_TIMEOUT: Duration = Duration::from_secs(8);
const DISABLED_CATEGORIES: &str = "TYPOS,TYPOGRAPHY,CASING";
const DISABLED_RULES: &str = "WHITESPACE_RULE,CONSECUTIVE_SPACES,SENTENCE_WHITESPACE,COMMA_PARENTHESIS_WHITESPACE,UPPERCASE_SENTENCE_START,PARAGRAPH_REPEAT_BEGINNING_RULE,DOUBLE_PUNCTUATION";

fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Oleafly")
}

static CLIENT: LazyLock<Option<reqwest::Client>> = LazyLock::new(|| client_builder().build().ok());
static DIRECT_CLIENT: LazyLock<Option<reqwest::Client>> =
    LazyLock::new(|| client_builder().no_proxy().build().ok());

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageToolFinding {
    pub offset: usize,
    pub length: usize,
    pub message: String,
    pub rule: String,
    pub category: String,
    pub issue: String,
    pub replacements: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageToolStatus {
    pub languages: Vec<String>,
}

#[derive(Deserialize)]
struct Reply {
    #[serde(default)]
    matches: Vec<ReplyMatch>,
}

#[derive(Deserialize)]
struct ReplyMatch {
    message: String,
    offset: usize,
    length: usize,
    #[serde(default)]
    replacements: Vec<ReplyText>,
    rule: ReplyRule,
}

#[derive(Deserialize)]
struct ReplyText {
    #[serde(default)]
    value: String,
}

#[derive(Deserialize)]
struct ReplyRule {
    id: String,
    #[serde(default, rename = "issueType")]
    issue_type: String,
    #[serde(default)]
    category: ReplyCategory,
}

#[derive(Deserialize, Default)]
struct ReplyCategory {
    #[serde(default)]
    id: String,
}

#[derive(Deserialize)]
struct ReplyLanguage {
    #[serde(rename = "longCode")]
    long_code: String,
}

fn code(code: &'static str) -> String {
    AppError::new(code).into()
}

fn address(url: &Url) -> Option<IpAddr> {
    let host = url.host_str()?;
    host.trim_start_matches('[')
        .trim_end_matches(']')
        .parse()
        .ok()
}

fn is_private_network(url: &Url) -> bool {
    match address(url) {
        Some(IpAddr::V4(address)) => address.is_private(),
        Some(IpAddr::V6(address)) => address.segments()[0] & 0xfe00 == 0xfc00,
        None => false,
    }
}

fn endpoint(server: &str, action: &str, offline: bool) -> Result<Url, String> {
    let trimmed = server.trim().trim_end_matches('/');
    let base = trimmed.strip_suffix("/v2").unwrap_or(trimmed);
    let url = Url::parse(&format!("{base}/v2/{action}"))
        .map_err(|_| code("language_tool.invalid_server"))?;
    let plain = url.scheme() == "http";
    if (!plain && url.scheme() != "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
    {
        return Err(code("language_tool.invalid_server"));
    }
    if plain && !is_this_computer(&url) && !is_private_network(&url) {
        return Err(code("language_tool.needs_https"));
    }
    if offline && !is_this_computer(&url) {
        return Err(code("language_tool.offline"));
    }
    Ok(url)
}

fn status_error(status: u16) -> String {
    match status {
        413 => code("language_tool.too_large"),
        426 | 429 => code("language_tool.rate_limited"),
        other => AppError::new("language_tool.http_error")
            .param("status", other)
            .into(),
    }
}

async fn read_reply(request: reqwest::RequestBuilder) -> Result<Vec<u8>, String> {
    let response = request
        .send()
        .await
        .map_err(|_| code("language_tool.unreachable"))?;
    if !response.status().is_success() {
        return Err(status_error(response.status().as_u16()));
    }
    let mut body = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| code("language_tool.unreachable"))?;
        if body.len().saturating_add(chunk.len()) > MAX_REPLY_BYTES {
            return Err(code("language_tool.invalid_response"));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn client(url: &Url) -> Result<&'static reqwest::Client, String> {
    let client = if is_this_computer(url) {
        &DIRECT_CLIENT
    } else {
        &CLIENT
    };
    client
        .as_ref()
        .ok_or_else(|| code("language_tool.unreachable"))
}

fn shortened(text: &str) -> String {
    text.chars().take(MAX_FIELD_CHARS).collect()
}

fn valid_language(language: &str) -> bool {
    !language.is_empty()
        && language.len() <= 32
        && language
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn findings(body: &[u8], characters: usize) -> Result<Vec<LanguageToolFinding>, String> {
    let reply: Reply =
        serde_json::from_slice(body).map_err(|_| code("language_tool.invalid_response"))?;
    Ok(reply
        .matches
        .into_iter()
        .filter(|found| {
            found.length > 0
                && found
                    .offset
                    .checked_add(found.length)
                    .is_some_and(|end| end <= characters)
        })
        .take(MAX_FINDINGS)
        .map(|found| LanguageToolFinding {
            offset: found.offset,
            length: found.length,
            message: shortened(&found.message),
            rule: shortened(&found.rule.id),
            category: shortened(&found.rule.category.id),
            issue: shortened(&found.rule.issue_type),
            replacements: found
                .replacements
                .into_iter()
                .map(|replacement| replacement.value)
                .filter(|value| value.chars().count() <= MAX_FIELD_CHARS)
                .take(MAX_REPLACEMENTS)
                .collect(),
        })
        .collect())
}

async fn check(
    server: &str,
    language: &str,
    text: &str,
    offline: bool,
) -> Result<Vec<LanguageToolFinding>, String> {
    let characters = text.encode_utf16().count();
    if characters > MAX_TEXT_CHARS {
        return Err(code("language_tool.too_large"));
    }
    if !valid_language(language) {
        return Err(code("language_tool.unsupported_language"));
    }
    let url = endpoint(server, "check", offline)?;
    let body = read_reply(client(&url)?.post(url).timeout(CHECK_TIMEOUT).form(&[
        ("language", language),
        ("text", text),
        ("disabledCategories", DISABLED_CATEGORIES),
        ("disabledRules", DISABLED_RULES),
    ]))
    .await?;
    findings(&body, characters)
}

async fn status(server: &str, offline: bool) -> Result<LanguageToolStatus, String> {
    let url = endpoint(server, "languages", offline)?;
    let body = read_reply(client(&url)?.get(url).timeout(STATUS_TIMEOUT)).await?;
    let languages: Vec<ReplyLanguage> =
        serde_json::from_slice(&body).map_err(|_| code("language_tool.invalid_response"))?;
    if languages.is_empty() {
        return Err(code("language_tool.invalid_response"));
    }
    Ok(LanguageToolStatus {
        languages: languages
            .into_iter()
            .map(|language| shortened(&language.long_code))
            .collect(),
    })
}

#[tauri::command]
pub async fn language_tool_check(
    server: String,
    language: String,
    text: String,
    offline: bool,
) -> Result<Vec<LanguageToolFinding>, String> {
    check(&server, &language, &text, offline).await
}

#[tauri::command]
pub async fn language_tool_status(
    server: String,
    offline: bool,
) -> Result<LanguageToolStatus, String> {
    status(&server, offline).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn serve(
        status: &'static str,
        body: &'static str,
    ) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut seen = Vec::new();
            let mut buffer = [0u8; 4096];
            loop {
                let read = stream.read(&mut buffer).unwrap();
                seen.extend_from_slice(&buffer[..read]);
                let text = String::from_utf8_lossy(&seen).into_owned();
                let Some((head, rest)) = text.split_once("\r\n\r\n") else {
                    continue;
                };
                let expected = head
                    .lines()
                    .find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length: ")
                            .and_then(|length| length.parse::<usize>().ok())
                    })
                    .unwrap_or(0);
                if rest.len() >= expected || read == 0 {
                    break;
                }
            }
            write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            String::from_utf8_lossy(&seen).into_owned()
        });
        (address, handle)
    }

    #[tokio::test]
    async fn sends_the_text_and_reads_the_findings() {
        let (server, seen) = serve(
            "200 OK",
            r#"{"matches":[{"message":"Kongruenz","offset":3,"length":5,"replacements":[{"value":"geht"},{"value":"gehe"}],"rule":{"id":"DE_VERBAGREEMENT","issueType":"grammar","category":{"id":"GRAMMAR"}}},{"message":"past the end","offset":90,"length":9,"replacements":[],"rule":{"id":"X"}}]}"#,
        );
        let found = check(&server, "de-DE", "Er gehen nach Hause.", true)
            .await
            .unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!((found[0].offset, found[0].length), (3, 5));
        assert_eq!(found[0].rule, "DE_VERBAGREEMENT");
        assert_eq!(found[0].category, "GRAMMAR");
        assert_eq!(found[0].replacements, ["geht", "gehe"]);
        let request = seen.join().unwrap();
        assert!(request.starts_with("POST /v2/check "), "{request}");
        assert!(request.contains("language=de-DE"), "{request}");
        assert!(request.contains("text=Er+gehen+nach+Hause."), "{request}");
        assert!(request.contains("disabledCategories=TYPOS"), "{request}");
    }

    #[tokio::test]
    async fn lists_the_languages_a_server_knows() {
        let (server, seen) = serve(
            "200 OK",
            r#"[{"name":"German","code":"de","longCode":"de-DE"},{"name":"French","code":"fr","longCode":"fr"}]"#,
        );
        let found = status(&format!("{server}/v2/"), false).await.unwrap();
        assert_eq!(found.languages, ["de-DE", "fr"]);
        assert!(seen.join().unwrap().starts_with("GET /v2/languages "));
    }

    #[tokio::test]
    async fn names_what_went_wrong() {
        for (status_line, expected) in [
            ("429 Too Many Requests", "language_tool.rate_limited"),
            ("413 Payload Too Large", "language_tool.too_large"),
            ("500 Internal Server Error", "language_tool.http_error"),
            ("302 Found", "language_tool.http_error"),
        ] {
            let (server, seen) = serve(status_line, "{}");
            let error = check(&server, "fr", "texte", false).await.unwrap_err();
            assert!(error.contains(expected), "{status_line}: {error}");
            seen.join().unwrap();
        }
        let (server, seen) = serve("200 OK", "<html>");
        assert!(check(&server, "fr", "texte", false)
            .await
            .unwrap_err()
            .contains("language_tool.invalid_response"));
        seen.join().unwrap();
    }

    #[test]
    fn accepts_only_safe_servers() {
        for server in [
            "http://localhost:8081",
            "http://127.0.0.1:8081/",
            "http://[::1]:8081/v2",
            "http://192.168.1.9:8010",
            "https://api.languagetool.org/v2",
        ] {
            assert!(endpoint(server, "check", false).is_ok(), "{server}");
        }
        for (server, expected) in [
            ("http://example.com", "needs_https"),
            ("http://localhost.example.com", "needs_https"),
            ("ftp://localhost", "invalid_server"),
            ("https://name:secret@example.com", "invalid_server"),
            ("not a server", "invalid_server"),
            ("", "invalid_server"),
        ] {
            let error = endpoint(server, "check", false).unwrap_err();
            assert!(error.contains(expected), "{server}: {error}");
        }
    }

    #[test]
    fn offline_mode_reaches_only_this_computer() {
        assert!(endpoint("http://localhost:8081", "check", true).is_ok());
        for server in ["https://api.languagetool.org", "http://192.168.1.9:8010"] {
            assert!(endpoint(server, "check", true)
                .unwrap_err()
                .contains("language_tool.offline"));
        }
    }

    #[tokio::test]
    async fn refuses_long_text_and_odd_languages_before_sending() {
        let long = "a".repeat(MAX_TEXT_CHARS + 1);
        assert!(check("http://localhost:1", "de-DE", &long, false)
            .await
            .unwrap_err()
            .contains("too_large"));
        assert!(check("http://localhost:1", "de&x=1", "a", false)
            .await
            .unwrap_err()
            .contains("unsupported_language"));
    }
}
