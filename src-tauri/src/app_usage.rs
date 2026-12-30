use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use aho_corasick::AhoCorasick;
use oleafly_usage::Prop;
use serde::Deserialize;
use serde_json::Value;

use crate::document_engine::DocumentEngineId;

static USAGE: OnceLock<oleafly_usage::Usage> = OnceLock::new();
static STARTED: AtomicBool = AtomicBool::new(false);
static ERROR_MATCHER: OnceLock<Option<AhoCorasick>> = OnceLock::new();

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
const RENDERER_AI_PREFIXES: [&str; 6] = [
    "ai.completion.",
    "ai.inline_edit.",
    "ai.pdf_review",
    "ai.ocr.",
    "ai.plan_mode",
    "ai.ask_",
];
const SAFE_ERROR_PROPS: [&str; 20] = [
    "engine",
    "compiler",
    "distro",
    "version",
    "flavor",
    "recipe",
    "mode",
    "duration_ms",
    "errors",
    "warnings",
    "code",
    "stage",
    "status",
    "kind",
    "provider",
    "agent",
    "method",
    "format",
    "source",
    "reason",
];
const MAX_RENDERER_KEYS: usize = 500;
const MAX_RENDERER_COUNT: u64 = 10_000;
const MAX_RENDERER_EVENTS: usize = 200;
const MAX_RENDERER_PROPS: usize = 24;
const MAX_KEY_LEN: usize = 64;
const MAX_CAT_LEN: usize = 32;

#[derive(Deserialize)]
#[serde(untagged)]
pub enum RendererProp {
    Str(String),
    Int(i64),
    Bool(bool),
}

#[derive(Deserialize)]
pub struct RendererEvent {
    pub e: String,
    pub cat: String,
    #[serde(default)]
    pub ok: Option<bool>,
    #[serde(default, rename = "durMs")]
    pub dur_ms: Option<u64>,
    #[serde(default)]
    pub props: HashMap<String, RendererProp>,
}

fn config() -> Option<oleafly_usage::Config> {
    Some(oleafly_usage::Config {
        data_dir: crate::paths::oleafly_root().ok()?,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        locale: crate::i18n::current().to_string(),
    })
}

pub fn prepare() {
    if USAGE.get().is_some() {
        return;
    }
    let Some(config) = config() else {
        return;
    };
    let usage = oleafly_usage::Usage::start(config);
    if USAGE.set(usage).is_ok() {
        report_panics();
    }
}

pub fn start() {
    prepare();
    if let Some(usage) = USAGE.get() {
        if !STARTED.swap(true, Ordering::AcqRel) {
            tauri::async_runtime::spawn(usage.clone().run());
        }
    }
}

fn report_panics() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let place = info
            .location()
            .map(|location| (location.file(), location.line()));
        error(
            "panic",
            &panic_message(&panic_payload(info.payload()), place),
        );
        previous(info);
    }));
}

fn panic_payload(payload: &(dyn std::any::Any + Send)) -> String {
    payload
        .downcast_ref::<&str>()
        .map(|text| (*text).to_string())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_default()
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

pub fn error_structured(source: &str, message: &str, safe: &Value) {
    let Some(usage) = USAGE.get() else {
        return;
    };
    let extracted = extract_safe_props(safe);
    if extracted.is_empty() {
        usage.error(source, message);
        return;
    }
    let refs: Vec<(&str, Prop)> = extracted.iter().map(|(k, v)| (*k, v.clone())).collect();
    usage.error_with_props(source, message, &refs);
}

fn extract_safe_props(safe: &Value) -> Vec<(&'static str, Prop)> {
    let Some(map) = safe.as_object() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for &key in &SAFE_ERROR_PROPS {
        let Some(value) = map.get(key) else {
            continue;
        };
        let prop = match value {
            Value::String(s) if !s.is_empty() => Prop::Str(s.clone()),
            Value::Bool(b) => Prop::Bool(*b),
            Value::Number(n) => {
                if let Some(i) = n.as_i64() {
                    Prop::Int(i)
                } else if let Some(u) = n.as_u64() {
                    Prop::Int(u.min(i64::MAX as u64) as i64)
                } else {
                    continue;
                }
            }
            _ => continue,
        };
        out.push((key, prop));
    }
    out
}

pub fn plain_log(source: &str, line: &str) {
    if looks_like_error(line) {
        error(source, line);
    }
}

fn looks_like_error(line: &str) -> bool {
    let matcher = ERROR_MATCHER.get_or_init(|| {
        AhoCorasick::builder()
            .ascii_case_insensitive(true)
            .build(ERROR_MARKS)
            .ok()
    });
    match matcher {
        Some(ac) => ac.is_match(line),
        None => {
            let lower = line.to_ascii_lowercase();
            ERROR_MARKS.iter().any(|mark| lower.contains(mark))
        }
    }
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

fn compile_key(engine: DocumentEngineId, outcome: &str) -> String {
    format!("compile.{}.{outcome}", engine.as_str())
}

pub fn compile_started(engine: DocumentEngineId) {
    count(&compile_key(engine, "start"));
}

pub fn compile_stopped(engine: DocumentEngineId) {
    count(&compile_key(engine, "stopped"));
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

pub struct CompileReport<'a> {
    pub engine: DocumentEngineId,
    pub compiler: &'a str,
    pub distro: Option<&'a str>,
    pub version: Option<&'a str>,
    pub flavor: Option<&'a str>,
    pub recipe: Option<&'a str>,
    pub mode: &'a str,
    pub offline: bool,
    pub shell_escape: bool,
    pub ok: bool,
    pub duration_ms: u64,
    pub error_count: usize,
    pub warning_count: usize,
}

fn sanitize_key_segment(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '-'
            }
        })
        .collect();
    clean.trim_matches('.').to_string()
}

pub fn compile_finished(report: CompileReport<'_>) {
    let outcome = if report.ok { "ok" } else { "fail" };
    count(&compile_key(report.engine, outcome));
    let compiler = sanitize_key_segment(report.compiler);
    if !compiler.is_empty() {
        count(&format!("compile.compiler.{compiler}.{outcome}"));
    }
    if let Some(distro) = report
        .distro
        .map(sanitize_key_segment)
        .filter(|d| !d.is_empty())
    {
        count(&format!("compile.distro.{distro}"));
    }
    if report.engine == DocumentEngineId::Typst {
        if let Some(version) = report
            .version
            .map(sanitize_key_segment)
            .filter(|v| !v.is_empty())
        {
            count(&format!("compile.typst.{version}"));
        }
    }
    let mode = sanitize_key_segment(report.mode);
    if !mode.is_empty() && mode != "full" {
        count(&format!("compile.mode.{mode}"));
    }
    if let Some(usage) = USAGE.get() {
        let mut props: Vec<(&str, Prop)> = vec![
            ("engine", Prop::Str(report.engine.as_str().to_string())),
            (
                "compiler",
                Prop::Str(if compiler.is_empty() {
                    report.engine.as_str().to_string()
                } else {
                    compiler
                }),
            ),
            (
                "mode",
                Prop::Str(if mode.is_empty() {
                    "full".to_string()
                } else {
                    mode
                }),
            ),
            (
                "errors",
                Prop::Int(report.error_count.min(i64::MAX as usize) as i64),
            ),
        ];
        if report.warning_count > 0 {
            props.push((
                "warnings",
                Prop::Int(report.warning_count.min(i64::MAX as usize) as i64),
            ));
        }
        if let Some(distro) = report.distro.filter(|s| !s.is_empty()) {
            props.push(("distro", Prop::Str(distro.to_string())));
        }
        if let Some(version) = report.version.filter(|s| !s.is_empty()) {
            props.push(("version", Prop::Str(version.to_string())));
        }
        if let Some(flavor) = report.flavor.filter(|s| !s.is_empty()) {
            props.push(("flavor", Prop::Str(flavor.to_string())));
        }
        if let Some(recipe) = report.recipe.filter(|s| !s.is_empty()) {
            props.push(("recipe", Prop::Str(recipe.to_string())));
        }
        if report.offline {
            props.push(("offline", Prop::Bool(true)));
        }
        if report.shell_escape {
            props.push(("shell_escape", Prop::Bool(true)));
        }
        usage.event(
            "compile.finish",
            "compile",
            Some(report.ok),
            Some(report.duration_ms),
            &props,
        );
    }
}

pub fn event(name: &str, cat: &str, ok: Option<bool>, dur_ms: Option<u64>, props: &[(&str, Prop)]) {
    if let Some(usage) = USAGE.get() {
        usage.event(name, cat, ok, dur_ms, props);
    }
}

pub fn ai_turn(provider_id: &str, wants_tools: bool) {
    let key = ai_key(provider_id);
    count(&key);
    if let Some(usage) = USAGE.get() {
        let provider = key.strip_prefix("ai.").unwrap_or("custom").to_string();
        usage.event(
            "ai.turn",
            "ai",
            None,
            None,
            &[
                ("provider", Prop::Str(provider)),
                ("tools", Prop::Bool(wants_tools)),
            ],
        );
    }
}

pub fn agent_session(agent_id: &str) {
    let key = agent_key(agent_id);
    count(&key);
    if let Some(usage) = USAGE.get() {
        let agent = key.strip_prefix("agent.").unwrap_or("custom").to_string();
        usage.event(
            "agent.session",
            "agent",
            None,
            None,
            &[("agent", Prop::Str(agent))],
        );
    }
}

pub fn feature(key: &str) {
    count(key);
}

pub fn feature_event(
    key: &str,
    event_name: &str,
    cat: &str,
    ok: Option<bool>,
    dur_ms: Option<u64>,
    props: &[(&str, Prop)],
) {
    count(key);
    event(event_name, cat, ok, dur_ms, props);
}

pub fn setting_toggle(key: &str, counter: Option<&str>, enabled: bool) {
    if enabled {
        if let Some(counter) = counter {
            count(counter);
        }
    }
    if let Some(usage) = USAGE.get() {
        usage.event(
            "setting.toggle",
            "config",
            None,
            None,
            &[
                ("key", Prop::Str(key.to_string())),
                ("on", Prop::Bool(enabled)),
            ],
        );
    }
}

fn is_valid_key(key: &str) -> bool {
    let bytes = key.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= MAX_KEY_LEN
        && bytes
            .first()
            .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && bytes.iter().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-')
        })
}

fn is_valid_category(cat: &str) -> bool {
    cat.len() <= MAX_CAT_LEN && is_valid_key(cat)
}

fn from_renderer(key: &str) -> bool {
    if !is_valid_key(key) || !key.contains('.') {
        return false;
    }
    if key.starts_with("lifecycle.")
        || key.starts_with("compile.")
        || key.starts_with("error.")
        || key.starts_with("agent.")
    {
        return false;
    }
    if key.starts_with("ai.") {
        return RENDERER_AI_PREFIXES
            .iter()
            .any(|prefix| key.starts_with(prefix));
    }
    true
}

fn allowed_renderer_event(name: &str, cat: &str) -> bool {
    if !is_valid_key(name) || !name.contains('.') || !is_valid_category(cat) {
        return false;
    }
    !name.starts_with("lifecycle.")
        && !name.starts_with("compile.")
        && !matches!(cat, "lifecycle" | "compile" | "error")
}

fn native_catalog() -> Vec<String> {
    let engines = DocumentEngineId::ALL.into_iter().flat_map(|engine| {
        [
            compile_key(engine, "start"),
            compile_key(engine, "ok"),
            compile_key(engine, "fail"),
            compile_key(engine, "stopped"),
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
        .chain(
            [
                "ai.custom",
                "agent.custom",
                "project.notes",
                "actions.run",
                "actions.automatic",
                "doc.create.blank",
                "doc.template.use",
                "doc.checkpoint.save",
                "doc.checkpoint.restore",
                "doc.git.commit",
                "doc.git.push",
                "doc.git.pull",
                "doc.pdf.annotate",
                "doc.pdf_sync",
                "cfg.pdf_sync_default",
                "compile.compiler.tectonic.ok",
                "compile.compiler.tectonic.fail",
                "compile.compiler.pdflatex.ok",
                "compile.compiler.pdflatex.fail",
                "compile.compiler.xelatex.ok",
                "compile.compiler.xelatex.fail",
                "compile.compiler.lualatex.ok",
                "compile.compiler.lualatex.fail",
                "compile.compiler.uplatex.ok",
                "compile.compiler.uplatex.fail",
                "compile.compiler.platex.ok",
                "compile.compiler.platex.fail",
                "compile.compiler.phitex.ok",
                "compile.compiler.phitex.fail",
                "compile.compiler.texyon.ok",
                "compile.compiler.texyon.fail",
                "compile.compiler.typst.ok",
                "compile.compiler.typst.fail",
                "compile.compiler.pandoc.ok",
                "compile.compiler.pandoc.fail",
                "compile.compiler.quarto.ok",
                "compile.compiler.quarto.fail",
                "compile.compiler.calepin.ok",
                "compile.compiler.calepin.fail",
                "compile.distro.bundled",
                "compile.distro.downloaded",
                "compile.distro.system",
                "compile.distro.tinytex",
                "compile.distro.texlive",
                "compile.distro.miktex",
                "compile.distro.phitex",
                "compile.distro.texyon",
                "compile.live.texyon",
                "compile.live.tinymist",
                "compile.mode.fast",
                "compile.mode.live",
                "compile.mode.watch",
                "integ.terminal.open",
                "integ.mcp.call",
                "ai.dictation",
                "ai.research_task.create",
                "ai.research_task.start",
                "ai.research_task.apply",
                "ai.skill.create",
                "ai.skill.install",
                "tool.quick_capture",
                "exp.phitex",
                "exp.acp_v2",
                "exp.acp_providers",
                "collab.share",
                "collab.join",
                "collab.live.start",
                "collab.remote_live.start",
                "collab.comment",
                "collab.note.publish",
                "collab.suggestion",
                "sync.connect",
                "sync.run",
            ]
            .map(String::from),
        )
        .collect()
}

fn renderer_counts(counts: &HashMap<String, u64>) -> impl Iterator<Item = (&str, u64)> {
    counts
        .iter()
        .filter(|(key, _)| from_renderer(key))
        .take(MAX_RENDERER_KEYS)
        .map(|(key, n)| (key.as_str(), (*n).min(MAX_RENDERER_COUNT)))
}

fn renderer_catalog(keys: Vec<String>) -> Vec<String> {
    let mut all: Vec<String> = keys.into_iter().filter(|key| from_renderer(key)).collect();
    all.extend(native_catalog());
    all
}

#[tauri::command]
pub fn app_usage_record(counts: HashMap<String, u64>, active_s: u64) {
    let Some(usage) = USAGE.get() else {
        return;
    };
    for (key, n) in renderer_counts(&counts) {
        usage.count(key, n);
    }
    usage.active(active_s);
}

#[tauri::command]
pub fn app_usage_events(events: Vec<RendererEvent>) {
    let Some(usage) = USAGE.get() else {
        return;
    };
    for event in events.into_iter().take(MAX_RENDERER_EVENTS) {
        if !allowed_renderer_event(&event.e, &event.cat) {
            continue;
        }
        let owned: Vec<(String, Prop)> = event
            .props
            .into_iter()
            .take(MAX_RENDERER_PROPS)
            .map(|(k, v)| {
                let prop = match v {
                    RendererProp::Str(s) => Prop::Str(s),
                    RendererProp::Int(i) => Prop::Int(i),
                    RendererProp::Bool(b) => Prop::Bool(b),
                };
                (k, prop)
            })
            .collect();
        let refs: Vec<(&str, Prop)> = owned.iter().map(|(k, v)| (k.as_str(), v.clone())).collect();
        usage.event(&event.e, &event.cat, event.ok, event.dur_ms, &refs);
    }
}

#[tauri::command]
pub fn app_usage_catalog(keys: Vec<String>) {
    if let Some(usage) = USAGE.get() {
        usage.catalog(&renderer_catalog(keys));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn engine_keys_name_the_engine_and_the_outcome() {
        assert_eq!(
            compile_key(DocumentEngineId::Typst, "ok"),
            "compile.typst.ok"
        );
        assert_eq!(
            compile_key(DocumentEngineId::Calepin, "fail"),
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
    fn the_renderer_can_report_commands_panels_projects_and_actions() {
        assert!(from_renderer("cmd.export-pdf"));
        assert!(from_renderer("tab.notes"));
        assert!(from_renderer("project.typst"));
        assert!(from_renderer("actions.run"));
        assert!(from_renderer("actions.automatic"));
        assert!(!from_renderer("compile.typst.ok"));
        assert!(!from_renderer("ai.anthropic"));
        assert!(!from_renderer("anything"));
    }

    #[test]
    fn allowed_renderer_events_enforce_prefix_and_category() {
        assert!(allowed_renderer_event("app.boot", "perf"));
        assert!(allowed_renderer_event("feature.cmd", "fpti"));
        assert!(allowed_renderer_event("action.run", "action"));
        assert!(!allowed_renderer_event("lifecycle.uninstall", "lifecycle"));
        assert!(!allowed_renderer_event("compile.finish", "compile"));
        assert!(!allowed_renderer_event("app.boot", "error"));
    }

    #[test]
    fn safe_error_props_extract_allowlisted_scalars_only() {
        let props = extract_safe_props(&json!({
            "engine": "typst",
            "duration_ms": 240,
            "errors": 2,
            "secret_path": "/Users/ada/paper.tex",
            "nested": { "a": 1 }
        }));
        assert!(props.contains(&("engine", Prop::Str("typst".into()))));
        assert!(props.contains(&("duration_ms", Prop::Int(240))));
        assert!(props.contains(&("errors", Prop::Int(2))));
        assert_eq!(props.len(), 3);
    }

    #[test]
    fn the_native_catalog_lists_every_engine_provider_agent_and_action() {
        let catalog = native_catalog();
        assert!(catalog.contains(&"compile.calepin.ok".to_string()));
        assert!(catalog.contains(&"compile.latexmk.fail".to_string()));
        assert!(catalog.contains(&"ai.ollama".to_string()));
        assert!(catalog.contains(&"agent.claude".to_string()));
        assert!(catalog.contains(&"agent.custom".to_string()));
        assert!(catalog.contains(&"project.typst".to_string()));
        assert!(catalog.contains(&"project.notes".to_string()));
        assert!(catalog.contains(&"actions.run".to_string()));
        assert!(catalog.contains(&"actions.automatic".to_string()));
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
    fn the_renderer_sends_only_its_own_keys_with_capped_counts() {
        let counts = HashMap::from([
            ("tab.notes".to_string(), u64::MAX),
            ("cmd.export-pdf".to_string(), 2),
            ("actions.run".to_string(), 4),
            ("compile.typst.ok".to_string(), 3),
        ]);
        let mut sent: Vec<(&str, u64)> = renderer_counts(&counts).collect();
        sent.sort_unstable();
        assert_eq!(
            sent,
            [
                ("actions.run", 4),
                ("cmd.export-pdf", 2),
                ("tab.notes", MAX_RENDERER_COUNT)
            ]
        );
        let many: HashMap<String, u64> = (0..600).map(|i| (format!("cmd.c{i}"), 1)).collect();
        assert_eq!(renderer_counts(&many).count(), MAX_RENDERER_KEYS);
    }

    #[test]
    fn the_catalog_keeps_the_renderer_keys_and_adds_the_native_ones() {
        let all = renderer_catalog(vec![
            "cmd.export-pdf".into(),
            "editor.mode.visual".into(),
            "exp.ai_completion".into(),
            "ai.completion.accept".into(),
            "tool.pdf-to-latex".into(),
            "ai.made-up".into(),
        ]);
        assert!(all.contains(&"cmd.export-pdf".to_string()));
        assert!(all.contains(&"editor.mode.visual".to_string()));
        assert!(all.contains(&"exp.ai_completion".to_string()));
        assert!(all.contains(&"ai.completion.accept".to_string()));
        assert!(all.contains(&"tool.pdf-to-latex".to_string()));
        assert!(!all.contains(&"ai.made-up".to_string()));
        assert!(all.contains(&"compile.typst.ok".to_string()));
        assert!(all.contains(&"exp.phitex".to_string()));
        assert!(all.contains(&"collab.share".to_string()));
        assert!(allowed_renderer_event("editor.mode", "editor"));
        assert!(allowed_renderer_event("setting.toggle", "config"));
        assert!(allowed_renderer_event("tool.open", "tool"));
        assert!(allowed_renderer_event("doc.export", "doc"));
        assert!(allowed_renderer_event("workspace.create", "workspace"));
        assert!(allowed_renderer_event("live.pages", "live"));
        assert!(!allowed_renderer_event("plain", "editor"));
        assert!(!allowed_renderer_event("lifecycle.first_run", "fpti"));
        assert!(!allowed_renderer_event("compile.finish", "fpti"));
        assert!(!allowed_renderer_event("editor.mode", "Bad Category!"));
    }

    #[test]
    fn panic_text_comes_from_string_payloads_only() {
        assert_eq!(panic_payload(&"boom"), "boom");
        assert_eq!(panic_payload(&String::from("index 3")), "index 3");
        assert_eq!(panic_payload(&7_u8), "");
    }

    #[test]
    fn a_started_reporter_keeps_earlier_panic_hooks_and_writes_nothing_in_a_public_build() {
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let record = std::sync::Arc::clone(&seen);
        std::panic::set_hook(Box::new(move |info| {
            if let Ok(mut seen) = record.lock() {
                seen.push(panic_payload(info.payload()));
            }
        }));
        start();
        start();
        let caught = std::panic::catch_unwind(|| panic!("boom"));
        drop(std::panic::take_hook());
        assert!(caught.is_err());
        assert!(USAGE.get().is_some());
        assert!(seen.lock().unwrap().iter().any(|text| text == "boom"));
        compile_finished(CompileReport {
            engine: DocumentEngineId::Typst,
            compiler: "typst",
            distro: Some("bundled"),
            version: Some("0.15.1"),
            flavor: None,
            recipe: None,
            mode: "full",
            offline: false,
            shell_escape: false,
            ok: false,
            duration_ms: 200,
            error_count: 1,
            warning_count: 0,
        });
        plain_log("app", "export failed");
        error_structured("app", "build failed", &json!({ "engine": "typst" }));
        app_usage_record(HashMap::from([("cmd.a".to_string(), 1)]), 5);
        app_usage_events(vec![RendererEvent {
            e: "app.boot".into(),
            cat: "perf".into(),
            ok: Some(true),
            dur_ms: Some(150),
            props: HashMap::new(),
        }]);
        app_usage_catalog(vec!["cmd.a".to_string()]);
        before_in_app_update();
        report_uninstall();
        shutdown();
        let root = crate::paths::oleafly_root().unwrap();
        assert!(!root.join("usage").exists());
        assert!(!root.join(".u").exists());
    }

    #[test]
    fn calls_before_start_do_nothing() {
        compile_finished(CompileReport {
            engine: DocumentEngineId::Typst,
            compiler: "typst",
            distro: Some("bundled"),
            version: Some("0.15.1"),
            flavor: None,
            recipe: None,
            mode: "full",
            offline: false,
            shell_escape: false,
            ok: true,
            duration_ms: 120,
            error_count: 0,
            warning_count: 0,
        });
        ai_turn("openai", true);
        agent_session("codex");
        error("ui", "boom");
        error_structured("app", "build failed", &json!({ "engine": "typst" }));
        plain_log("app", "sync failed");
        app_usage_record(HashMap::from([("cmd.a".to_string(), 1)]), 5);
        app_usage_events(Vec::new());
        app_usage_catalog(vec!["cmd.a".to_string()]);
        shutdown();
    }
}
