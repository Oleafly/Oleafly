//! ACP protocol v2 (draft), used when the "Use ACP v2 when available"
//! Experimental switch is on. Everything v2 sends is translated to the v1
//! shapes the rest of Oleafly understands.
use std::collections::{HashMap, VecDeque};

use base64::Engine as _;
use serde_json::{json, Value};

use crate::capabilities::{auth_methods, text, AgentCapabilities, EnvShape};
use crate::client::{ClientOptions, InitializeError, Negotiated, ProtocolVersion};

pub const DRAFT_VERSION: &str = "2.0.0-alpha.9";

pub fn initialize_params_v2(options: &ClientOptions) -> Value {
    json!({
        "protocolVersion": 2,
        "info": {
            "name": options.info.name,
            "title": options.info.title,
            "version": options.info.version,
        },
        "capabilities": {
            "auth": {"terminal": {}},
            "elicitation": {"form": {}, "url": {}},
            "_meta": {"terminal-auth": true},
        },
    })
}

pub fn parse_initialize_v2(response: &Value) -> Result<Negotiated, InitializeError> {
    if response.get("protocolVersion").and_then(Value::as_u64) != Some(2) {
        return Err(InitializeError::NotAcp(2));
    }
    let caps = &response["capabilities"];
    let session = &caps["session"];
    let prompt = &session["prompt"];
    let mcp = &session["mcp"];
    let capabilities = AgentCapabilities {
        load_session: false,
        resume: true,
        image: prompt["image"].is_object(),
        audio: prompt["audio"].is_object(),
        embedded_context: prompt["embeddedContext"].is_object(),
        additional_directories: session["additionalDirectories"].is_object(),
        mcp_http: mcp["http"].is_object(),
        list: true,
        close: true,
        delete: session["delete"].is_object(),
        fork: session["fork"].is_object(),
        mcp_sse: false,
        logout: caps["auth"]["logout"].is_object(),
        providers: caps["providers"].is_object(),
        steering: response["_meta"]["steering"]["supported"].as_bool() == Some(true),
        auth_status: caps["_meta"]["authStatus"].is_object(),
        protocol: 2,
    };
    Ok(Negotiated {
        protocol: ProtocolVersion::V2,
        capabilities,
        auth_methods: auth_methods(&response["authMethods"], "methodId", EnvShape::Pairs),
        agent_name: text(&response["info"]["name"]),
        agent_title: text(&response["info"]["title"]),
        agent_version: text(&response["info"]["version"]),
        raw: response.clone(),
    })
}

const MAX_MESSAGE_TEXT: usize = 256 * 1024;
const MAX_MESSAGES: usize = 64;
const MAX_TOOL_IDS: usize = 4096;
const MAX_ORPHAN_OUTPUTS: usize = 256;

#[derive(Clone, Debug, PartialEq)]
pub enum Translated {
    Update(Value),
    TurnEnd { session_id: String, outcome: Value },
}

#[derive(Default)]
struct MessageText {
    length: usize,
    prefix: String,
}

struct OrphanOutput {
    session: String,
    terminal: String,
    kind: String,
    update: Value,
}

#[derive(Default)]
pub struct V2Translator {
    messages: HashMap<(String, String, String), MessageText>,
    order: VecDeque<(String, String, String)>,
    tools: HashMap<(String, String), u64>,
    terminals: HashMap<(String, String), String>,
    orphans: Vec<OrphanOutput>,
    children: HashMap<String, String>,
    tick: u64,
}

fn joined_text(content: &Value) -> String {
    match content {
        Value::Array(blocks) => blocks
            .iter()
            .filter_map(|block| block["text"].as_str())
            .collect::<Vec<_>>()
            .join(""),
        Value::Object(_) => content["text"].as_str().unwrap_or("").to_owned(),
        _ => String::new(),
    }
}

fn patch_sections(patch: &str) -> Vec<&str> {
    let mut starts: Vec<usize> = patch
        .match_indices("diff --git ")
        .filter(|(at, _)| *at == 0 || patch.as_bytes()[at - 1] == b'\n')
        .map(|(at, _)| at)
        .collect();
    if starts.first() != Some(&0) {
        starts.insert(0, 0);
    }
    starts
        .iter()
        .enumerate()
        .map(|(index, start)| &patch[*start..starts.get(index + 1).copied().unwrap_or(patch.len())])
        .filter(|section| !section.trim().is_empty())
        .collect()
}

fn hunk_texts(section: &str) -> (String, String) {
    let mut old = String::new();
    let mut new = String::new();
    let mut inside = false;
    for line in section.lines() {
        if line.starts_with("@@") {
            inside = true;
        } else if !inside {
        } else if let Some(rest) = line.strip_prefix('+') {
            new.push_str(rest);
            new.push('\n');
        } else if let Some(rest) = line.strip_prefix('-') {
            old.push_str(rest);
            old.push('\n');
        } else if let Some(rest) = line.strip_prefix(' ') {
            old.push_str(rest);
            old.push('\n');
            new.push_str(rest);
            new.push('\n');
        }
    }
    (old, new)
}

fn section_for<'a>(
    sections: &[&'a str],
    changes: usize,
    index: usize,
    path: &str,
) -> Option<&'a str> {
    let named = sections.iter().find(|section| {
        section.lines().any(|line| {
            line.strip_prefix("+++ b/")
                .or_else(|| line.strip_prefix("--- a/"))
                .is_some_and(|name| path.ends_with(name.trim()))
        })
    });
    named
        .copied()
        .or_else(|| (sections.len() == changes).then(|| sections[index]))
        .or_else(|| (changes == 1 && sections.len() == 1).then(|| sections[0]))
}

fn v1_diffs(item: &Value) -> Vec<Value> {
    let changes = item["changes"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let patch = item["patch"]["text"].as_str().unwrap_or("");
    let sections = patch_sections(patch);
    changes
        .iter()
        .enumerate()
        .filter_map(|(index, change)| {
            let path = change["path"].as_str()?;
            let Some(section) = section_for(&sections, changes.len(), index, path) else {
                return Some(json!({"type": "diff", "path": path, "truncated": true}));
            };
            let (old, new) = hunk_texts(section);
            let old = if change["operation"] == "add" {
                Value::Null
            } else {
                json!(old)
            };
            Some(json!({"type": "diff", "path": path, "oldText": old, "newText": new}))
        })
        .collect()
}

fn v1_items(item: &Value) -> Vec<Value> {
    if item["type"] == "diff" && item["changes"].is_array() {
        v1_diffs(item)
    } else {
        vec![item.clone()]
    }
}

fn v1_content(content: &Value) -> Value {
    match content.as_array() {
        Some(items) => Value::Array(items.iter().flat_map(v1_items).collect()),
        None => content.clone(),
    }
}

fn terminal_text(data: &Value) -> Option<String> {
    let data = data.as_str()?;
    Some(
        match base64::engine::general_purpose::STANDARD.decode(data) {
            Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
            Err(_) => data.to_owned(),
        },
    )
}

fn terminal_card(kind: &str, update: &Value, owned: bool) -> Value {
    let mut card = if owned {
        json!({})
    } else {
        json!({"title": "Terminal", "kind": "execute"})
    };
    let output = if kind == "terminal_output_chunk" {
        terminal_text(&update["data"]).map(|text| (text, true))
    } else {
        terminal_text(&update["output"]["data"]).map(|text| (text, false))
    };
    if let Some((text, append)) = output {
        card["content"] = json!([{"type": "content", "content": {"type": "text", "text": text}}]);
        card["append"] = json!(append);
    }
    if let Some(command) = update["command"].as_str().filter(|_| !owned) {
        card["rawInput"] = json!({"command": command});
    }
    let exit = &update["exitStatus"];
    if exit.is_object() {
        let code = exit["exitCode"].as_u64();
        let failed = code.is_some_and(|code| code != 0) || exit["signal"].is_string();
        card["status"] = json!(if failed { "failed" } else { "completed" });
        if let Some(code) = code {
            card["rawOutput"] = json!({"exitCode": code});
        }
    }
    card
}

fn prefix_of(text: &str) -> String {
    let mut end = text.len().min(MAX_MESSAGE_TEXT);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}

impl V2Translator {
    fn wrap(session: &str, update: Value) -> Translated {
        Translated::Update(json!({"sessionId": session, "update": update}))
    }

    fn remember_message(&mut self, key: (String, String, String), text: &str) {
        if !self.messages.contains_key(&key) {
            self.order.push_back(key.clone());
            while self.order.len() > MAX_MESSAGES {
                if let Some(old) = self.order.pop_front() {
                    self.messages.remove(&old);
                }
            }
        }
        self.messages.insert(
            key,
            MessageText {
                length: text.len(),
                prefix: prefix_of(text),
            },
        );
    }

    fn first_sight(&mut self, session: &str, id: &str) -> bool {
        self.tick += 1;
        let key = (session.to_owned(), id.to_owned());
        if let Some(seen) = self.tools.get_mut(&key) {
            *seen = self.tick;
            return false;
        }
        if self.tools.len() >= MAX_TOOL_IDS {
            let oldest = self
                .tools
                .iter()
                .min_by_key(|(_, seen)| **seen)
                .map(|(key, _)| key.clone());
            if let Some(oldest) = oldest {
                self.tools.remove(&oldest);
            }
        }
        self.tools.insert(key, self.tick);
        true
    }

    fn upsert_message(&mut self, session: &str, kind: &str, update: &Value) -> Vec<Translated> {
        let chunk = if kind == "agent_message" {
            "agent_message_chunk"
        } else {
            "agent_thought_chunk"
        };
        let id = update["messageId"].as_str().unwrap_or("").to_owned();
        let text = joined_text(&update["content"]);
        let key = (session.to_owned(), chunk.to_owned(), id.clone());
        let previous = self.messages.get(&key);
        let extends = previous.is_some_and(|previous| {
            text.len() >= previous.length && text.starts_with(&previous.prefix)
        });
        let start = previous.map_or(0, |previous| previous.length);
        let translated = if previous.is_none() || extends {
            let delta = text.get(start..).unwrap_or("");
            if delta.is_empty() {
                Vec::new()
            } else {
                vec![Self::wrap(
                    session,
                    json!({"sessionUpdate": chunk, "content": {"type": "text", "text": delta}, "messageId": id}),
                )]
            }
        } else {
            vec![Self::wrap(
                session,
                json!({"sessionUpdate": chunk, "content": {"type": "text", "text": text}, "messageId": id, "replace": true}),
            )]
        };
        self.remember_message(key, &text);
        translated
    }

    fn own_terminals(&mut self, session: &str, id: &str, content: &Value) -> Vec<Translated> {
        let mut claimed = Vec::new();
        for item in content.as_array().into_iter().flatten() {
            let Some(terminal) = item["terminalId"]
                .as_str()
                .filter(|_| item["type"] == "terminal")
            else {
                continue;
            };
            if self.terminals.len() >= MAX_TOOL_IDS {
                self.terminals.clear();
            }
            self.terminals
                .insert((session.to_owned(), terminal.to_owned()), id.to_owned());
            let (mine, rest) = std::mem::take(&mut self.orphans)
                .into_iter()
                .partition(|orphan| orphan.session == session && orphan.terminal == terminal);
            self.orphans = rest;
            claimed.extend(mine);
        }
        claimed
            .into_iter()
            .map(|orphan| {
                self.tool_update(
                    session,
                    id,
                    terminal_card(&orphan.kind, &orphan.update, true),
                )
            })
            .collect()
    }

    fn adopt(&mut self, parent: &str, update: &Value) {
        let Some(child) = update["sessionId"]
            .as_str()
            .filter(|child| !child.is_empty() && !self.descends_from(parent, child))
        else {
            return;
        };
        if self.children.len() >= MAX_TOOL_IDS {
            self.children.clear();
        }
        self.children.insert(child.to_owned(), parent.to_owned());
    }

    fn descends_from(&self, session: &str, ancestor: &str) -> bool {
        let mut current = session;
        for _ in 0..=self.children.len() {
            if current == ancestor {
                return true;
            }
            match self.children.get(current) {
                Some(parent) => current = parent,
                None => return false,
            }
        }
        true
    }

    pub fn parent_session(&self, session: &str) -> Option<String> {
        let mut current = self.children.get(session)?;
        while let Some(parent) = self.children.get(current) {
            current = parent;
        }
        Some(current.clone())
    }

    fn terminal(&mut self, session: &str, kind: &str, update: &Value) -> Vec<Translated> {
        let Some(terminal) = update["terminalId"].as_str() else {
            return Vec::new();
        };
        let key = (session.to_owned(), terminal.to_owned());
        if let Some(owner) = self.terminals.get(&key).cloned() {
            return vec![self.tool_update(session, &owner, terminal_card(kind, update, true))];
        }
        self.orphans.push(OrphanOutput {
            session: session.to_owned(),
            terminal: terminal.to_owned(),
            kind: kind.to_owned(),
            update: update.clone(),
        });
        if self.orphans.len() > MAX_ORPHAN_OUTPUTS {
            self.release_orphans(None)
        } else {
            Vec::new()
        }
    }

    fn release_orphans(&mut self, session: Option<&str>) -> Vec<Translated> {
        let (released, kept): (Vec<_>, Vec<_>) = std::mem::take(&mut self.orphans)
            .into_iter()
            .partition(|orphan| session.is_none_or(|session| orphan.session == session));
        self.orphans = kept;
        released
            .into_iter()
            .map(|orphan| {
                let id = format!("terminal:{}", orphan.terminal);
                let card = terminal_card(&orphan.kind, &orphan.update, false);
                self.tool_update(&orphan.session, &id, card)
            })
            .collect()
    }

    fn tool_update(&mut self, session: &str, id: &str, mut update: Value) -> Translated {
        let kind = if self.first_sight(session, id) {
            "tool_call"
        } else {
            "tool_call_update"
        };
        update["sessionUpdate"] = json!(kind);
        update["toolCallId"] = json!(id);
        Self::wrap(session, update)
    }

    fn plan(update: &Value) -> Value {
        let plan = &update["plan"];
        let entries = match plan["type"].as_str() {
            Some("items") => plan["entries"].clone(),
            Some("markdown") => {
                json!([{"content": plan["content"], "priority": "medium", "status": "pending"}])
            }
            Some("file") => {
                json!([{"content": plan["path"].as_str().or(plan["uri"].as_str()).unwrap_or("Plan file"), "priority": "medium", "status": "pending"}])
            }
            _ => json!([]),
        };
        json!({"sessionUpdate": "plan", "entries": entries})
    }

    pub fn translate(&mut self, params: &Value) -> Vec<Translated> {
        let Some(session) = params["sessionId"].as_str() else {
            return Vec::new();
        };
        let update = &params["update"];
        let Some(kind) = update["sessionUpdate"].as_str() else {
            return Vec::new();
        };
        if kind == "subagent_update" {
            self.adopt(session, update);
            return Vec::new();
        }
        if let Some(parent) = self.parent_session(session) {
            return match kind {
                "tool_call_update"
                | "tool_call_content_chunk"
                | "terminal_update"
                | "terminal_output_chunk" => {
                    self.translate(&json!({"sessionId": parent, "update": update}))
                }
                _ => Vec::new(),
            };
        }
        if matches!(kind, "terminal_update" | "terminal_output_chunk") {
            return self.terminal(session, kind, update);
        }
        let translated = self.translate_update(session, kind, update, params);
        let mut released = self.release_orphans(Some(session));
        released.extend(translated);
        released
    }

    fn translate_update(
        &mut self,
        session: &str,
        kind: &str,
        update: &Value,
        params: &Value,
    ) -> Vec<Translated> {
        match kind {
            "agent_message_chunk" | "agent_thought_chunk" => {
                vec![Translated::Update(params.clone())]
            }
            "agent_message" | "agent_thought" => self.upsert_message(session, kind, update),
            "tool_call_update" => match update["toolCallId"].as_str() {
                Some(id) => {
                    let id = id.to_owned();
                    let mut update = update.clone();
                    if update["title"].is_null() && update["name"].is_string() {
                        update["title"] = update["name"].clone();
                    }
                    let content = update["content"].is_array().then(|| {
                        update["content"] = v1_content(&update["content"]);
                        update["content"].clone()
                    });
                    let mut translated = vec![self.tool_update(session, &id, update)];
                    if let Some(content) = content {
                        translated.extend(self.own_terminals(session, &id, &content));
                    }
                    translated
                }
                None => Vec::new(),
            },
            "tool_call_content_chunk" => match update["toolCallId"].as_str() {
                Some(id) => {
                    let id = id.to_owned();
                    vec![self.tool_update(
                        session,
                        &id,
                        json!({"content": v1_items(&update["content"]), "append": true}),
                    )]
                }
                None => Vec::new(),
            },
            "plan_update" => vec![Self::wrap(session, Self::plan(update))],
            "plan_removed" => vec![Self::wrap(
                session,
                json!({"sessionUpdate": "plan", "entries": []}),
            )],
            "state_update" => match update["state"].as_str() {
                Some("idle") => {
                    let mut outcome = json!({
                        "stopReason": update["stopReason"].as_str().unwrap_or("end_turn"),
                    });
                    if update["usage"].is_object() {
                        outcome["usage"] = update["usage"].clone();
                    }
                    if update["_meta"].is_object() {
                        outcome["_meta"] = update["_meta"].clone();
                    }
                    vec![Translated::TurnEnd {
                        session_id: session.to_owned(),
                        outcome,
                    }]
                }
                _ => Vec::new(),
            },
            "config_option_update"
            | "config_options_update"
            | "session_info_update"
            | "usage_update"
            | "notice"
            | "compaction_update"
            | "compaction_summary_chunk"
            | "available_commands_update"
            | "current_mode_update" => vec![Translated::Update(params.clone())],
            _ => Vec::new(),
        }
    }
}

pub fn permission_params_to_v1(params: &Value) -> Option<Value> {
    let subject = &params["subject"];
    let tool_call = match subject["type"].as_str() {
        None if subject.is_null() => json!({"title": params["title"]}),
        Some("tool_call") => {
            let mut call = subject["toolCall"].clone();
            if !call.is_object() {
                return None;
            }
            if call["title"].is_null() {
                call["title"] = params["title"].clone();
            }
            if call["content"].is_array() {
                call["content"] = v1_content(&call["content"]);
            }
            call
        }
        Some("command") => {
            let command = subject["command"].as_str()?;
            json!({
                "toolCallId": subject["toolCallId"].as_str().unwrap_or("command"),
                "title": command,
                "kind": "execute",
                "rawInput": {"command": command, "cwd": subject["cwd"]},
            })
        }
        _ => return None,
    };
    Some(json!({
        "sessionId": params["sessionId"],
        "toolCall": tool_call,
        "options": params["options"],
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::client::ClientInfo;

    fn options() -> ClientOptions {
        ClientOptions {
            info: ClientInfo {
                name: "oleafly".into(),
                title: "Oleafly".into(),
                version: "0.4.8".into(),
            },
            prefer_v2: true,
            fs_read: false,
        }
    }

    #[test]
    fn v2_capabilities_map_to_the_same_flags() {
        let negotiated = parse_initialize_v2(&json!({
            "protocolVersion": 2,
            "info": {"name": "claude-acp", "version": "0.93.0"},
            "capabilities": {
                "session": {
                    "prompt": {"image": {}, "embeddedContext": {}},
                    "mcp": {"http": {}, "stdio": {}},
                    "delete": {},
                    "fork": {},
                },
                "auth": {"logout": {}},
            },
        }))
        .unwrap();
        let caps = negotiated.capabilities;
        assert!(caps.resume && caps.list && caps.close && !caps.load_session);
        assert!(caps.image && caps.embedded_context && caps.mcp_http);
        assert!(caps.delete && caps.fork && caps.logout);
        assert_eq!(caps.protocol, 2);
    }

    #[test]
    fn v2_auth_methods_use_method_id_and_env_pairs() {
        let negotiated = parse_initialize_v2(&json!({
            "protocolVersion": 2,
            "info": {"name": "agent"},
            "capabilities": {},
            "authMethods": [{"type": "terminal", "methodId": "login", "name": "Log in",
                "args": ["--login"], "env": [{"name": "MODE", "value": "acp"}]}],
        }))
        .unwrap();
        let method = &negotiated.auth_methods[0];
        assert_eq!(method.id, "login");
        assert_eq!(method.env["MODE"], "acp");
    }

    #[test]
    fn v2_initialize_params_match_the_draft_schema() {
        let params = initialize_params_v2(&options());
        let typed: Result<agent_client_protocol_schema::v2::InitializeRequest, _> =
            serde_json::from_value(params);
        assert!(typed.is_ok(), "{typed:?}");
    }

    fn upsert(kind: &str, id: &str, text: &str) -> Value {
        json!({"sessionId": "s", "update": {"sessionUpdate": kind, "messageId": id,
            "content": [{"type": "text", "text": text}]}})
    }

    #[test]
    fn agent_message_upserts_become_chunk_deltas() {
        let mut translator = V2Translator::default();
        let first = translator.translate(&upsert("agent_message", "m1", "Hel"));
        let second = translator.translate(&upsert("agent_message", "m1", "Hello"));
        let Translated::Update(first) = &first[0] else {
            panic!()
        };
        let Translated::Update(second) = &second[0] else {
            panic!()
        };
        assert_eq!(first["update"]["sessionUpdate"], "agent_message_chunk");
        assert_eq!(first["update"]["content"]["text"], "Hel");
        assert_eq!(second["update"]["content"]["text"], "lo");
        assert!(translator
            .translate(&upsert("agent_message", "m1", "Hello"))
            .is_empty());
    }

    #[test]
    fn a_non_prefix_upsert_replaces_the_message() {
        let mut translator = V2Translator::default();
        translator.translate(&upsert("agent_thought", "t1", "Draft one"));
        let replaced = translator.translate(&upsert("agent_thought", "t1", "Another"));
        let Translated::Update(update) = &replaced[0] else {
            panic!()
        };
        assert_eq!(update["update"]["sessionUpdate"], "agent_thought_chunk");
        assert_eq!(update["update"]["replace"], true);
        assert_eq!(update["update"]["content"]["text"], "Another");
    }

    fn tool_kinds(translated: &[Translated]) -> Vec<String> {
        translated
            .iter()
            .filter_map(|item| match item {
                Translated::Update(params) => params["update"]["sessionUpdate"]
                    .as_str()
                    .map(str::to_owned),
                Translated::TurnEnd { .. } => None,
            })
            .collect()
    }

    fn tool_update(id: &str) -> Value {
        json!({"sessionId": "s", "update": {"sessionUpdate": "tool_call_update", "toolCallId": id, "status": "in_progress"}})
    }

    #[test]
    fn a_running_tool_keeps_its_card_after_thousands_of_other_tool_ids() {
        let mut translator = V2Translator::default();
        assert_eq!(
            tool_kinds(&translator.translate(&tool_update("long-running"))),
            ["tool_call"]
        );
        for index in 0..MAX_TOOL_IDS + 100 {
            translator.translate(&tool_update(&format!("other-{index}")));
            if index % 100 == 0 {
                assert_eq!(
                    tool_kinds(&translator.translate(&tool_update("long-running"))),
                    ["tool_call_update"]
                );
            }
        }
        assert_eq!(
            tool_kinds(&translator.translate(&tool_update("long-running"))),
            ["tool_call_update"]
        );
        assert!(translator.tools.len() <= MAX_TOOL_IDS);
        assert_eq!(
            tool_kinds(&translator.translate(&tool_update("other-0"))),
            ["tool_call"]
        );
    }

    #[test]
    fn a_removed_plan_becomes_an_empty_plan() {
        let mut translator = V2Translator::default();
        let translated = translator.translate(
            &json!({"sessionId": "s", "update": {"sessionUpdate": "plan_removed", "planId": "p1"}}),
        );
        let [Translated::Update(params)] = translated.as_slice() else {
            panic!("one update");
        };
        assert_eq!(params["sessionId"], "s");
        assert_eq!(params["update"]["sessionUpdate"], "plan");
        assert_eq!(params["update"]["entries"], json!([]));
    }

    #[test]
    fn a_terminal_shows_its_command_apart_from_its_decoded_output_and_settles_on_exit() {
        let mut translator = V2Translator::default();
        let mut card = |update: Value| {
            assert!(translator
                .translate(&json!({"sessionId": "s", "update": update}))
                .is_empty());
            let translated = translator.translate(
                &json!({"sessionId": "s", "update": {"sessionUpdate": "state_update", "state": "running"}}),
            );
            let [Translated::Update(params)] = translated.as_slice() else {
                panic!("one update");
            };
            params["update"].clone()
        };
        let started =
            card(json!({"sessionUpdate": "terminal_update", "terminalId": "t1", "command": "ls"}));
        assert_eq!(started["sessionUpdate"], "tool_call");
        assert_eq!(started["rawInput"]["command"], "ls");
        assert!(started.get("content").is_none());
        assert!(started.get("status").is_none());

        let snapshot = card(
            json!({"sessionUpdate": "terminal_update", "terminalId": "t1",
            "output": {"data": "bWFpbi50ZXgK"}}),
        );
        assert_eq!(snapshot["content"][0]["content"]["text"], "main.tex\n");
        assert_eq!(snapshot["append"], false);

        let chunk = card(
            json!({"sessionUpdate": "terminal_output_chunk", "terminalId": "t1", "data": "ZG9uZQ=="}),
        );
        assert_eq!(chunk["content"][0]["content"]["text"], "done");
        assert_eq!(chunk["append"], true);

        let exited = card(
            json!({"sessionUpdate": "terminal_update", "terminalId": "t1", "exitStatus": {"exitCode": 0}}),
        );
        assert_eq!(exited["status"], "completed");
        assert_eq!(exited["rawOutput"]["exitCode"], 0);
        let failed = card(
            json!({"sessionUpdate": "terminal_update", "terminalId": "t2", "exitStatus": {"exitCode": 2}}),
        );
        assert_eq!(failed["status"], "failed");
        let killed = card(
            json!({"sessionUpdate": "terminal_update", "terminalId": "t3", "exitStatus": {"signal": "SIGTERM"}}),
        );
        assert_eq!(killed["status"], "failed");
    }

    #[test]
    fn a_terminal_named_by_a_tool_call_reports_on_that_tool_call() {
        let mut translator = V2Translator::default();
        let mut card = |update: Value| {
            let translated = translator.translate(&json!({"sessionId": "s", "update": update}));
            let [Translated::Update(params)] = translated.as_slice() else {
                panic!("one update");
            };
            params["update"].clone()
        };
        card(
            json!({"sessionUpdate": "tool_call_update", "toolCallId": "bash-1", "kind": "execute",
            "title": "ls -1", "content": [{"type": "terminal", "terminalId": "t1"}]}),
        );
        let output = card(
            json!({"sessionUpdate": "terminal_update", "terminalId": "t1", "command": "ls -1",
            "output": {"data": "bWFpbi50ZXgK"}, "exitStatus": {"exitCode": 0}}),
        );
        assert_eq!(output["toolCallId"], "bash-1");
        assert_eq!(output["sessionUpdate"], "tool_call_update");
        assert!(output.get("title").is_none());
        assert!(output.get("rawInput").is_none());
        assert_eq!(output["content"][0]["content"]["text"], "main.tex\n");
        assert_eq!(output["status"], "completed");
        assert!(translator
            .translate(&json!({"sessionId": "s", "update": {"sessionUpdate": "terminal_output_chunk", "terminalId": "t9", "data": "eA=="}}))
            .is_empty());
        let translated = translator.translate(
            &json!({"sessionId": "s", "update": {"sessionUpdate": "state_update", "state": "idle"}}),
        );
        let [Translated::Update(other), Translated::TurnEnd { .. }] = translated.as_slice() else {
            panic!("the unclaimed output, then the end of the turn");
        };
        assert_eq!(other["update"]["toolCallId"], "terminal:t9");
        assert_eq!(other["update"]["title"], "Terminal");
    }

    #[test]
    fn a_subagent_reports_its_tools_in_the_parent_and_its_own_turn_stays_inside() {
        let mut translator = V2Translator::default();
        let mut send = |session: &str, update: Value| {
            translator.translate(&json!({"sessionId": session, "update": update}))
        };
        assert!(send("parent", json!({"sessionUpdate": "subagent_update", "sessionId": "child", "state": {"state": "running"}})).is_empty());
        assert!(send(
            "child",
            json!({"sessionUpdate": "subagent_update", "sessionId": "grandchild"})
        )
        .is_empty());
        assert!(send(
            "child",
            json!({"sessionUpdate": "subagent_update", "sessionId": "parent"})
        )
        .is_empty());
        for quiet in [
            json!({"sessionUpdate": "state_update", "state": "running"}),
            json!({"sessionUpdate": "agent_message", "messageId": "c1", "content": [{"type": "text", "text": "child"}]}),
            json!({"sessionUpdate": "config_option_update", "configOptions": []}),
            json!({"sessionUpdate": "plan_update", "plan": {"type": "items", "entries": []}}),
            json!({"sessionUpdate": "state_update", "state": "idle", "stopReason": "end_turn"}),
        ] {
            assert!(send("child", quiet.clone()).is_empty(), "{quiet}");
        }
        for (session, tool) in [("child", "fetch-1"), ("grandchild", "read-1")] {
            let translated = send(
                session,
                json!({"sessionUpdate": "tool_call_update", "toolCallId": tool, "title": "Fetch"}),
            );
            let [Translated::Update(params)] = translated.as_slice() else {
                panic!("one update");
            };
            assert_eq!(params["sessionId"], "parent");
            assert_eq!(params["update"]["toolCallId"], tool);
            assert_eq!(params["update"]["sessionUpdate"], "tool_call");
        }
        assert_eq!(
            translator.parent_session("grandchild").as_deref(),
            Some("parent")
        );
        assert_eq!(translator.parent_session("parent"), None);
        let ended = translator.translate(&json!({"sessionId": "parent", "update": {"sessionUpdate": "state_update", "state": "idle"}}));
        assert!(
            matches!(ended.as_slice(), [Translated::TurnEnd { session_id, .. }] if session_id == "parent")
        );
    }

    #[test]
    fn terminal_output_that_arrives_before_its_tool_call_joins_that_tool_call() {
        let mut translator = V2Translator::default();
        let mut send =
            |update: Value| translator.translate(&json!({"sessionId": "s", "update": update}));
        assert!(send(
            json!({"sessionUpdate": "terminal_update", "terminalId": "bash-1", "command": "ls"})
        )
        .is_empty());
        assert!(send(json!({"sessionUpdate": "terminal_output_chunk", "terminalId": "bash-1", "data": "bWFpbi50ZXgK"}))
            .is_empty());
        let translated = send(
            json!({"sessionUpdate": "tool_call_update", "toolCallId": "bash-1", "kind": "execute",
            "title": "ls", "content": [{"type": "terminal", "terminalId": "bash-1"}]}),
        );
        let ids: Vec<_> = translated
            .iter()
            .map(|item| match item {
                Translated::Update(params) => params["update"]["toolCallId"].clone(),
                Translated::TurnEnd { .. } => Value::Null,
            })
            .collect();
        assert_eq!(ids, ["bash-1", "bash-1", "bash-1"]);
        let Translated::Update(output) = &translated[2] else {
            panic!("an update");
        };
        assert_eq!(output["update"]["sessionUpdate"], "tool_call_update");
        assert_eq!(
            output["update"]["content"][0]["content"]["text"],
            "main.tex\n"
        );
        assert!(output["update"].get("title").is_none());
        let after = send(json!({"sessionUpdate": "state_update", "state": "idle"}));
        assert!(matches!(after.as_slice(), [Translated::TurnEnd { .. }]));
    }

    #[test]
    fn a_v2_diff_becomes_v1_diffs_with_the_patch_texts() {
        let patch = "diff --git a/main.tex b/main.tex\n--- a/main.tex\n+++ b/main.tex\n@@ -4,3 +4,3 @@\n \n-\\title{Untitled}\n+\\title{Hands-on check}\n \\author{}\ndiff --git a/new.tex b/new.tex\n--- /dev/null\n+++ b/new.tex\n@@ -0,0 +1 @@\n+Hello\n";
        let diff = json!({"type": "diff", "patch": {"format": "git_patch", "text": patch},
            "changes": [{"operation": "modify", "path": "/p/main.tex"}, {"operation": "add", "path": "/p/new.tex"}]});
        let request = permission_params_to_v1(&json!({"sessionId": "s", "title": "Edit main.tex",
            "subject": {"type": "tool_call", "toolCall": {"toolCallId": "t", "kind": "edit",
                "content": [diff, {"type": "content", "content": {"type": "text", "text": "note"}}]}},
            "options": []}))
        .unwrap();
        let content = request["toolCall"]["content"].as_array().unwrap();
        assert_eq!(content.len(), 3);
        assert_eq!(
            content[0],
            json!({"type": "diff", "path": "/p/main.tex",
            "oldText": "\n\\title{Untitled}\n\\author{}\n", "newText": "\n\\title{Hands-on check}\n\\author{}\n"})
        );
        assert_eq!(
            content[1],
            json!({"type": "diff", "path": "/p/new.tex", "oldText": null, "newText": "Hello\n"})
        );
        assert_eq!(content[2]["type"], "content");

        let mut translator = V2Translator::default();
        let translated = translator.translate(&json!({"sessionId": "s", "update": {"sessionUpdate": "tool_call_content_chunk",
            "toolCallId": "t", "content": {"type": "diff", "changes": [{"operation": "modify", "path": "/p/x.tex"}]}}}));
        let [Translated::Update(params)] = translated.as_slice() else {
            panic!("one update");
        };
        assert_eq!(
            params["update"]["content"],
            json!([{"type": "diff", "path": "/p/x.tex", "truncated": true}])
        );
    }

    #[test]
    fn tool_call_content_chunks_append() {
        let mut translator = V2Translator::default();
        let first = translator.translate(
            &json!({"sessionId": "s", "update": {"sessionUpdate": "tool_call_update",
            "toolCallId": "t", "name": "Read", "status": "in_progress"}}),
        );
        let chunk = translator.translate(&json!({"sessionId": "s", "update": {"sessionUpdate": "tool_call_content_chunk",
            "toolCallId": "t", "content": {"type": "content", "content": {"type": "text", "text": "abc"}}}}));
        let Translated::Update(first) = &first[0] else {
            panic!()
        };
        let Translated::Update(chunk) = &chunk[0] else {
            panic!()
        };
        assert_eq!(first["update"]["sessionUpdate"], "tool_call");
        assert_eq!(first["update"]["title"], "Read");
        assert_eq!(chunk["update"]["sessionUpdate"], "tool_call_update");
        assert_eq!(chunk["update"]["append"], true);
        assert_eq!(chunk["update"]["content"][0]["content"]["text"], "abc");
    }

    #[test]
    fn idle_state_ends_the_turn_and_running_is_dropped() {
        let mut translator = V2Translator::default();
        assert!(translator
            .translate(&json!({"sessionId": "s", "update": {"sessionUpdate": "state_update", "state": "running"}}))
            .is_empty());
        let ended = translator.translate(
            &json!({"sessionId": "s", "update": {"sessionUpdate": "state_update",
            "state": "idle", "stopReason": "end_turn", "usage": {"inputTokens": 3}}}),
        );
        assert_eq!(
            ended,
            vec![Translated::TurnEnd {
                session_id: "s".into(),
                outcome: json!({"stopReason": "end_turn", "usage": {"inputTokens": 3}}),
            }]
        );
        assert!(translator
            .translate(&json!({"sessionId": "s", "update": {"sessionUpdate": "user_message", "messageId": "u"}}))
            .is_empty());
    }

    #[test]
    fn unknown_v2_permission_subjects_are_cancelled() {
        assert!(
            permission_params_to_v1(&json!({"sessionId": "s", "title": "x",
            "subject": {"type": "_teleport"}, "options": []}))
            .is_none()
        );
        let command = permission_params_to_v1(&json!({"sessionId": "s", "title": "Run",
            "subject": {"type": "command", "command": "latexmk", "cwd": "/p"}, "options": []}))
        .unwrap();
        assert_eq!(command["toolCall"]["kind"], "execute");
        assert_eq!(command["toolCall"]["rawInput"]["cwd"], "/p");
    }

    #[test]
    fn v2_initialize_params_name_protocol_two() {
        let params = initialize_params_v2(&options());
        assert_eq!(params["protocolVersion"], 2);
        assert_eq!(params["info"]["name"], "oleafly");
    }
}
