use std::collections::HashMap;
use std::sync::OnceLock;

use crate::document_engine::DocumentEngineId;

static USAGE: OnceLock<oleafly_usage::Usage> = OnceLock::new();

const UNINSTALL_FLAG: &str = "--report-uninstall";
const ERROR_MARKS: [&str; 12] = [
    "failed",
    "failure",
    "error",
    "panicked",
    "could not",
    "couldn't",
    "cannot",
    "can't",
    "unable to",
    "unavailable",
    "crashed",
    "timed out",
];
const RENDERER_PREFIXES: [&str; 3] = ["cmd.", "tab.", "project."];
const MAX_RENDERER_KEYS: usize = 500;
const MAX_RENDERER_COUNT: u64 = 10_000;

fn config() -> Option<oleafly_usage::Config> {
    Some(oleafly_usage::Config {
        data_dir: crate::paths::oleafly_root().ok()?,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        locale: crate::i18n::current().to_string(),
    })
}

pub fn start() {
    let Some(config) = config() else {
        return;
    };
    let usage = oleafly_usage::Usage::start(config);
    if USAGE.set(usage.clone()).is_ok() {
        report_panics();
        tauri::async_runtime::spawn(usage.run());
    }
}

fn report_panics() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .map(|text| (*text).to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_default();
        let place = info
            .location()
            .map(|location| (location.file(), location.line()));
        error("panic", &panic_message(&payload, place));
        previous(info);
    }));
}

fn panic_message(payload: &str, place: Option<(&str, u32)>) -> String {
    let at = place
        .map(|(file, line)| {
            let name = std::path::Path::new(file)
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default();
            format!(" at {name}:{line}")
        })
        .unwrap_or_default();
    format!("panic{at}: {payload}")
}

pub fn error(source: &str, message: &str) {
    if let Some(usage) = USAGE.get() {
        usage.error(source, message);
    }
}

pub fn plain_log(source: &str, line: &str) {
    if looks_like_error(line) {
        error(source, line);
    }
}

fn looks_like_error(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    ERROR_MARKS.iter().any(|mark| lower.contains(mark))
}

pub fn shutdown() {
    if let Some(usage) = USAGE.get() {
        usage.shutdown();
    }
}

pub fn before_in_app_update() {
    if let Ok(root) = crate::paths::oleafly_root() {
        oleafly_usage::mark_in_app_update(&root);
    }
}

pub fn uninstall_requested(mut args: impl Iterator<Item = std::ffi::OsString>) -> bool {
    args.any(|arg| arg == UNINSTALL_FLAG)
}

pub fn report_uninstall() {
    if let Some(config) = config() {
        tauri::async_runtime::block_on(oleafly_usage::report_uninstall(config));
    }
}

fn count(key: &str) {
    if let Some(usage) = USAGE.get() {
        usage.count(key, 1);
    }
}

fn compile_key(engine: DocumentEngineId, ok: bool) -> String {
    format!(
        "compile.{}.{}",
        engine.as_str(),
        if ok { "ok" } else { "fail" }
    )
}

fn ai_key(provider_id: &str) -> String {
    let known = oleafly_agent::provider::catalog_entry(provider_id).is_some();
    format!("ai.{}", if known { provider_id } else { "custom" })
}

fn agent_key(agent_id: &str) -> String {
    let known = crate::acp::catalog::builtins()
        .iter()
        .any(|agent| agent.id == agent_id);
    format!("agent.{}", if known { agent_id } else { "custom" })
}

pub fn compile_finished(engine: DocumentEngineId, ok: bool) {
    count(&compile_key(engine, ok));
}

pub fn ai_turn(provider_id: &str) {
    count(&ai_key(provider_id));
}

pub fn agent_session(agent_id: &str) {
    count(&agent_key(agent_id));
}

fn from_renderer(key: &str) -> bool {
    RENDERER_PREFIXES
        .iter()
        .any(|prefix| key.starts_with(prefix))
}

fn native_catalog() -> Vec<String> {
    let engines = DocumentEngineId::ALL.into_iter().flat_map(|engine| {
        [
            compile_key(engine, true),
            compile_key(engine, false),
            format!("project.{}", engine.as_str()),
        ]
    });
    let providers = oleafly_agent::provider::CATALOG
        .iter()
        .map(|entry| ai_key(entry.id));
    let agents = crate::acp::catalog::builtins()
        .into_iter()
        .map(|agent| agent_key(&agent.id));
    engines
        .chain(providers)
        .chain(agents)
        .chain(["ai.custom", "agent.custom", "project.notes"].map(String::from))
        .collect()
}

#[tauri::command]
pub fn app_usage_record(counts: HashMap<String, u64>, active_s: u64) {
    let Some(usage) = USAGE.get() else {
        return;
    };
    for (key, n) in counts
        .iter()
        .filter(|(key, _)| from_renderer(key))
        .take(MAX_RENDERER_KEYS)
    {
        usage.count(key, (*n).min(MAX_RENDERER_COUNT));
    }
    usage.active(active_s);
}

#[tauri::command]
pub fn app_usage_catalog(keys: Vec<String>) {
    let Some(usage) = USAGE.get() else {
        return;
    };
    let mut all: Vec<String> = keys.into_iter().filter(|key| from_renderer(key)).collect();
    all.extend(native_catalog());
    usage.catalog(&all);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_keys_name_the_engine_and_the_outcome() {
        assert_eq!(
            compile_key(DocumentEngineId::Typst, true),
            "compile.typst.ok"
        );
        assert_eq!(
            compile_key(DocumentEngineId::Calepin, false),
            "compile.calepin.fail"
        );
    }

    #[test]
    fn providers_and_agents_outside_the_catalogs_are_custom() {
        assert_eq!(ai_key("anthropic"), "ai.anthropic");
        assert_eq!(ai_key("my-lab-server"), "ai.custom");
        assert_eq!(agent_key("codex"), "agent.codex");
        assert_eq!(agent_key("someone's agent"), "agent.custom");
    }

    #[test]
    fn the_renderer_can_only_report_commands_panels_and_project_kinds() {
        assert!(from_renderer("cmd.export-pdf"));
        assert!(from_renderer("tab.notes"));
        assert!(from_renderer("project.typst"));
        assert!(!from_renderer("compile.typst.ok"));
        assert!(!from_renderer("ai.anthropic"));
        assert!(!from_renderer("anything"));
    }

    #[test]
    fn the_native_catalog_lists_every_engine_provider_and_agent() {
        let catalog = native_catalog();
        assert!(catalog.contains(&"compile.calepin.ok".to_string()));
        assert!(catalog.contains(&"compile.latexmk.fail".to_string()));
        assert!(catalog.contains(&"ai.ollama".to_string()));
        assert!(catalog.contains(&"agent.claude".to_string()));
        assert!(catalog.contains(&"agent.custom".to_string()));
        assert!(catalog.contains(&"project.typst".to_string()));
        assert!(catalog.contains(&"project.notes".to_string()));
    }

    #[test]
    fn the_uninstall_flag_is_found_among_the_arguments() {
        let args = |list: &[&str]| {
            list.iter()
                .map(std::ffi::OsString::from)
                .collect::<Vec<_>>()
                .into_iter()
        };
        assert!(uninstall_requested(args(&["Oleafly.exe", UNINSTALL_FLAG])));
        assert!(!uninstall_requested(args(&["Oleafly.exe", "paper.tex"])));
    }

    #[test]
    fn failure_wording_marks_a_plain_line_as_an_error() {
        assert!(looks_like_error("Research task recovery failed: disk full"));
        assert!(looks_like_error("oleafly command unavailable: not found"));
        assert!(looks_like_error("Couldn't start the language server"));
        assert!(looks_like_error("request timed out"));
        assert!(!looks_like_error(
            "Checkpoint publication for project x published abc"
        ));
        assert!(!looks_like_error("Quick capture stays an ordinary window"));
    }

    #[test]
    fn panic_reports_name_the_file_and_line_but_not_the_folder() {
        assert_eq!(
            panic_message(
                "index out of bounds",
                Some(("/Users/runner/work/src-tauri/src/agent.rs", 42))
            ),
            "panic at agent.rs:42: index out of bounds"
        );
        assert_eq!(panic_message("boom", None), "panic: boom");
    }

    #[test]
    fn calls_before_start_do_nothing() {
        compile_finished(DocumentEngineId::Typst, true);
        ai_turn("openai");
        agent_session("codex");
        error("ui", "boom");
        plain_log("app", "sync failed");
        app_usage_record(HashMap::from([("cmd.a".to_string(), 1)]), 5);
        app_usage_catalog(vec!["cmd.a".to_string()]);
        shutdown();
    }
}
