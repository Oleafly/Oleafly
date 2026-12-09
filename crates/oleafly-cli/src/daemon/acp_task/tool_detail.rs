use oleafly_research::task_tools::MAX_OUTPUT_BYTES;
use serde_json::{Map, Value};

const FIELD_BYTES: usize = 1_000;
const MAX_FIELDS: usize = 16;
const MAX_ITEMS: usize = 16;
const MAX_PATHS: usize = 8;
const CONTENT_BYTES: usize = 12 * 1024;

fn clipped(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_owned();
    }
    let mut end = max_bytes;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}

fn scalar(value: &Value) -> Option<Value> {
    match value {
        Value::String(text) => Some(Value::String(clipped(text, FIELD_BYTES))),
        Value::Number(_) | Value::Bool(_) => Some(value.clone()),
        _ => None,
    }
}

fn kept(value: &Value, nested: bool) -> Option<Value> {
    match value {
        Value::Array(items) => Some(Value::Array(
            items.iter().filter_map(scalar).take(MAX_ITEMS).collect(),
        )),
        Value::Object(_) if nested => Some(fields(value, false)),
        _ => scalar(value),
    }
}

fn fields(value: &Value, nested: bool) -> Value {
    let Some(entries) = value.as_object() else {
        return Value::Null;
    };
    Value::Object(
        entries
            .iter()
            .filter_map(|(key, value)| kept(value, nested).map(|value| (key.clone(), value)))
            .take(MAX_FIELDS)
            .collect(),
    )
}

fn locations(value: &Value) -> Value {
    let Some(entries) = value.as_array() else {
        return Value::Null;
    };
    Value::Array(
        entries
            .iter()
            .filter_map(|entry| entry["path"].as_str())
            .take(MAX_PATHS)
            .map(|path| {
                let mut location = Map::new();
                location.insert("path".into(), Value::String(clipped(path, FIELD_BYTES)));
                Value::Object(location)
            })
            .collect(),
    )
}

fn text_bytes(entry: &Value) -> usize {
    ["oldText", "newText"]
        .iter()
        .filter_map(|key| entry[*key].as_str())
        .map(str::len)
        .sum::<usize>()
        + entry["content"]["text"].as_str().map_or(0, str::len)
}

fn content_entry(entry: &Value, room: usize) -> Value {
    let kind = entry["type"].as_str().unwrap_or_default();
    let mut kept = Map::new();
    kept.insert("type".into(), Value::String(kind.to_owned()));
    match kind {
        "diff" => {
            kept.insert("path".into(), entry["path"].clone());
            if text_bytes(entry) <= room && entry["truncated"] != Value::Bool(true) {
                kept.insert("oldText".into(), entry["oldText"].clone());
                kept.insert("newText".into(), entry["newText"].clone());
            } else {
                kept.insert("truncated".into(), Value::Bool(true));
            }
        }
        "content" if entry["content"]["type"] == "text" => {
            let text = entry["content"]["text"].as_str().unwrap_or_default();
            let mut inner = Map::new();
            inner.insert("type".into(), Value::String("text".into()));
            inner.insert("text".into(), Value::String(clipped(text, room)));
            kept.insert("content".into(), Value::Object(inner));
        }
        _ => {}
    }
    Value::Object(kept)
}

fn content(value: &Value) -> Value {
    let Some(entries) = value.as_array() else {
        return Value::Null;
    };
    let mut room = CONTENT_BYTES;
    Value::Array(
        entries
            .iter()
            .take(MAX_ITEMS)
            .map(|entry| {
                let kept = content_entry(entry, room);
                room = room.saturating_sub(text_bytes(&kept));
                kept
            })
            .collect(),
    )
}

fn ordered(entries: &[(&str, Value)]) -> String {
    let body: Vec<String> = entries
        .iter()
        .map(|(key, value)| format!("{}:{value}", Value::String((*key).to_owned())))
        .collect();
    format!("{{{}}}", body.join(","))
}

pub(super) fn tool_detail(data: &Value) -> String {
    let mut entries = [
        ("kind", data["kind"].clone()),
        ("status", data["status"].clone()),
        ("rawInput", fields(&data["rawInput"], true)),
        ("locations", locations(&data["locations"])),
        ("rawOutput", fields(&data["rawOutput"], false)),
        ("content", content(&data["content"])),
    ];
    let detail = ordered(&entries);
    if detail.len() <= MAX_OUTPUT_BYTES {
        return detail;
    }
    entries[4].1 = Value::Null;
    entries[5].1 = Value::Null;
    ordered(&entries)
}
