use oleafly_research::literature::paper::{self, PdfText, PdfTextExtractor};
use serde_json::{json, Value};

const MAX_SEARCH_RESULTS: usize = 20;
const MAX_SEARCH_QUERY_BYTES: usize = 1_024;
const MAX_READ_LINES: usize = 800;
const MAX_READ_CHARS: usize = 40_000;
const MAX_READ_FILE_BYTES: usize = 16 * 1024 * 1024;
const SKILL_TOOLS: &[&str] = &["list_skills", "load_skill", "read_skill_file"];
const READ_ONLY: &[&str] = &[
    "read_file",
    "list_files",
    "search_project",
    "list_skills",
    "load_skill",
    "read_skill_file",
];

const MUTATING: &[&str] = &[
    "write_file",
    "replace_in_file",
    "create_file",
    "rename_file",
    "delete_file",
    "set_main_doc",
    "insert_figure",
    "toggle_theme",
    "open_project",
    "update_todos",
    "remember_note",
    "forget_note",
    "run_command",
    "research_task_create",
    "create_note",
    "append_to_note",
    "edit_note_section",
    "open_overleaf_live",
];

pub fn is_mutating(name: &str) -> bool {
    MUTATING.contains(&name)
}

const OPENS_A_PROJECT: &[&str] = &["open_overleaf_live"];

const NOTE_TOOLS: &[&str] = &[
    "list_knowledge_notes",
    "search_notes",
    "read_note_by_id",
    "create_note",
    "today_note",
    "append_to_note",
    "edit_note_section",
    "list_note_tasks",
    "note_backlinks",
];

pub fn handles(name: &str, _approval_policy: &str) -> bool {
    READ_ONLY.contains(&name)
}

pub fn handles_for_agent(name: &str) -> bool {
    READ_ONLY.contains(&name) && !SKILL_TOOLS.contains(&name)
}

pub fn needs_project(name: &str) -> bool {
    !SKILL_TOOLS.contains(&name) && !NOTE_TOOLS.contains(&name) && !OPENS_A_PROJECT.contains(&name)
}

fn arg<'a>(arguments: &'a Value, key: &str) -> Option<&'a str> {
    arguments.get(key).and_then(|v| v.as_str())
}

pub fn resolve_project(arguments: &Value, reported: Option<String>) -> Result<String, String> {
    let projects = crate::paths::projects_root()?;
    resolve_project_in(&projects, arguments, reported, linked_root)
}

fn linked_root(project_id: &str) -> Result<Option<std::path::PathBuf>, String> {
    if crate::project_location::kind_of(project_id)? != crate::project_location::ProjectKind::Linked
    {
        return Ok(None);
    }
    crate::project_location::locate(project_id)
        .map(|location| Some(location.root))
        .map_err(|_| "the open project is no longer available".to_string())
}

fn resolve_project_in(
    projects_root: &std::path::Path,
    arguments: &Value,
    reported: Option<String>,
    linked_root: impl Fn(&str) -> Result<Option<std::path::PathBuf>, String>,
) -> Result<String, String> {
    if arguments.get("project_id").is_some() {
        return Err("project_id is not accepted. Native tools use the open project".into());
    }
    let root = projects_root
        .canonicalize()
        .map_err(|e| format!("could not resolve the projects directory: {e}"))?;
    let project_id = reported
        .filter(|project| !project.is_empty())
        .ok_or_else(|| "no project is open in Oleafly".to_string())?;
    crate::paths::validate_project_id(&project_id)?;
    if linked_root(&project_id)?.is_some() {
        return Ok(project_id);
    }
    validate_open_project(&root, &project_id)?;
    Ok(project_id)
}

fn validate_open_project(root: &std::path::Path, project_id: &str) -> Result<(), String> {
    let candidate = root.join(project_id);
    let metadata = std::fs::symlink_metadata(&candidate)
        .map_err(|_| "the open project is no longer available".to_string())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("the open project is not a real directory".into());
    }
    let resolved = candidate
        .canonicalize()
        .map_err(|_| "the open project is no longer available".to_string())?;
    if resolved.parent() != Some(root) {
        return Err("the open project escapes the project library".into());
    }
    let metadata = std::fs::symlink_metadata(resolved.join("project.json"))
        .map_err(|_| "the open project metadata is no longer available".to_string())?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err("the open project metadata is not a real file".into());
    }
    Ok(())
}

fn required<'a>(arguments: &'a Value, key: &str) -> Result<&'a str, String> {
    arg(arguments, key).ok_or_else(|| format!("missing required argument: {key}"))
}

fn payload(value: Value) -> Value {
    json!({ "content": [{ "type": "text", "text": value.to_string() }] })
}

pub struct CallOutcome {
    pub result: Value,
    pub change: Option<Value>,
}

fn outcome(result: Value, change: Option<Value>) -> CallOutcome {
    CallOutcome { result, change }
}

struct TextPage {
    content: String,
    lines_returned: usize,
    total_lines: usize,
    truncated: bool,
}

fn text_page(body: &str, offset: usize, take: usize, max_chars: usize) -> TextPage {
    let total_lines = body.lines().count();
    let start = offset.saturating_sub(1).min(total_lines);
    let lines_returned = total_lines.saturating_sub(start).min(take);
    let mut content = String::new();
    let mut chars = 0usize;
    let mut char_truncated = false;

    'lines: for (index, line) in body.lines().skip(start).take(take).enumerate() {
        if index > 0 {
            if chars == max_chars {
                char_truncated = true;
                break;
            }
            content.push('\n');
            chars += 1;
        }
        for ch in line.chars() {
            if chars == max_chars {
                char_truncated = true;
                break 'lines;
            }
            content.push(ch);
            chars += 1;
        }
    }

    TextPage {
        content,
        lines_returned,
        total_lines,
        truncated: char_truncated || start + lines_returned < total_lines,
    }
}

pub async fn call(
    project_id: &str,
    name: &str,
    arguments: &Value,
    pdf: Option<&dyn PdfTextExtractor>,
) -> Result<CallOutcome, String> {
    if !READ_ONLY.contains(&name) {
        return Err(format!(
            "{name} is not available without the Oleafly interface"
        ));
    }
    match name {
        "list_skills" => list_skills().map(|result| outcome(result, None)),
        "load_skill" => load_skill(arguments).map(|result| outcome(result, None)),
        "read_skill_file" => read_skill_file(arguments).map(|result| outcome(result, None)),
        "read_file" => read_file(project_id, arguments, pdf)
            .await
            .map(|result| outcome(result, None)),
        "list_files" => list_files(project_id)
            .await
            .map(|result| outcome(result, None)),
        "search_project" => search_project(project_id, arguments)
            .await
            .map(|result| outcome(result, None)),
        other => Err(format!("{other} is not handled natively")),
    }
}

fn skill_records() -> Result<Vec<crate::skills::SkillRecord>, String> {
    let root = crate::paths::oleafly_root()?;
    let pack_root = crate::skills_pack::cached_pack_root();
    crate::skills::list_with(&root, pack_root.as_deref(), None)
}

fn valid_skill(record: &crate::skills::SkillRecord) -> bool {
    record.is_valid()
}

fn list_skills() -> Result<Value, String> {
    let skills: Vec<Value> = skill_records()?
        .iter()
        .filter(|record| valid_skill(record))
        .map(crate::skills::skill_tool_summary)
        .collect();
    Ok(payload(json!({ "skills": skills })))
}

fn load_skill(arguments: &Value) -> Result<Value, String> {
    let id = required(arguments, "id")?;
    let record = skill_records()?
        .into_iter()
        .filter(valid_skill)
        .find(|record| record.id == id)
        .ok_or_else(|| format!("no skill named {id} is installed"))?;
    Ok(payload(crate::skills::skill_tool_payload(&record)))
}

fn read_skill_file(arguments: &Value) -> Result<Value, String> {
    let id = required(arguments, "id")?;
    let path = required(arguments, "path")?;
    let root = crate::paths::oleafly_root()?;
    let file = crate::skills::read_skill_file(&root, id, path)?;
    Ok(payload(json!({
        "path": file.path,
        "content": file.content,
        "truncated": file.truncated,
    })))
}

fn is_pdf(path: &str) -> bool {
    std::path::Path::new(path)
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
}

fn page_argument(arguments: &Value) -> Result<Option<u64>, String> {
    let Some(value) = arguments.get("page").filter(|value| !value.is_null()) else {
        return Ok(None);
    };
    value
        .as_u64()
        .or_else(|| {
            value
                .as_f64()
                .filter(|page| page.fract() == 0.0 && *page >= 1.0)
                .map(|page| page as u64)
        })
        .filter(|page| *page >= 1)
        .map(Some)
        .ok_or_else(|| "page must be a whole number from 1".to_string())
}

fn page_line(body: &str, page: u64) -> Option<usize> {
    let anchor = format!("[p. {page}]");
    body.lines()
        .position(|line| line == anchor)
        .map(|index| index + 1)
}

fn missing_page(pdf: &PdfText, body: &str, page: u64) -> String {
    let readable = paper::anchor_count(body);
    if page > pdf.page_count as u64 {
        format!("Pick a page from 1 to {}.", pdf.page_count)
    } else if readable == 0 {
        "This PDF's first page alone is too long to read.".to_string()
    } else {
        format!(
            "This PDF has {} pages, but its text can only be read up to page {readable}.",
            pdf.page_count
        )
    }
}

async fn read_pdf(
    project_id: &str,
    path: &str,
    pdf: Option<&dyn PdfTextExtractor>,
) -> Result<PdfText, String> {
    let (project, relative) = (project_id.to_owned(), path.to_owned());
    let too_large = format!("file exceeds the {}-byte limit", paper::MAX_LOCAL_BYTES);
    let bytes = tokio::task::spawn_blocking(move || {
        crate::commands::read_project_file_limited(&project, &relative, paper::MAX_LOCAL_BYTES)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| {
        if error.ends_with(&too_large) {
            paper::TOO_LARGE_LOCAL.to_string()
        } else {
            error
        }
    })?;
    paper::pdf_pages(&bytes, pdf).await
}

async fn read_file(
    project_id: &str,
    arguments: &Value,
    pdf: Option<&dyn PdfTextExtractor>,
) -> Result<Value, String> {
    let path = required(arguments, "path")?;
    let pages = if is_pdf(path) {
        Some(read_pdf(project_id, path, pdf).await?)
    } else {
        None
    };
    if let Some(pdf) = pages.as_ref().filter(|pdf| pdf.pages.is_empty()) {
        return Ok(payload(
            json!({ "path": path, "pages": pdf.page_count, "note": paper::NO_TEXT_LAYER }),
        ));
    }
    let body = match &pages {
        Some(pages) => paper::anchored_text(pages),
        None => {
            let body = crate::project::read_file_limited(project_id, path, MAX_READ_FILE_BYTES)?;
            crate::collab::live::write::note_read(project_id, path, &body);
            body
        }
    };
    let page = if pages.is_some() {
        page_argument(arguments)?
    } else {
        None
    };
    let offset = match (page, &pages) {
        (Some(page), Some(pdf)) => {
            page_line(&body, page).ok_or_else(|| missing_page(pdf, &body, page))?
        }
        _ => {
            let offset = arguments
                .get("offset")
                .and_then(|v| v.as_u64())
                .unwrap_or(1)
                .max(1);
            usize::try_from(offset).unwrap_or(usize::MAX)
        }
    };
    let take = arguments
        .get("limit")
        .and_then(|v| v.as_u64())
        .filter(|v| *v > 0)
        .and_then(|v| usize::try_from(v).ok())
        .unwrap_or(MAX_READ_LINES)
        .min(MAX_READ_LINES);
    let window = text_page(&body, offset, take, MAX_READ_CHARS);
    let mut result = json!({
        "path": path,
        "offset": offset,
        "lines_returned": window.lines_returned,
        "total_lines": window.total_lines,
        "truncated": window.truncated,
        "content": window.content,
    });
    if let Some(pdf) = &pages {
        result["pages"] = json!(pdf.page_count);
        if paper::is_scanned(&pdf.pages) {
            result["note"] = json!(paper::NO_TEXT_LAYER);
        }
    }
    Ok(payload(result))
}

async fn list_files(project_id: &str) -> Result<Value, String> {
    let listing = crate::project::list_files_bounded(project_id.to_string()).await?;
    let files: Vec<Value> = listing
        .entries
        .iter()
        .map(|e| json!({ "path": e.path, "is_dir": e.is_dir }))
        .collect();
    Ok(payload(json!({
        "files": files,
        "scanned_entries": listing.scanned_entries,
        "truncated": listing.truncated,
    })))
}

async fn search_project(project_id: &str, arguments: &Value) -> Result<Value, String> {
    let query = required(arguments, "query")?;
    if query.is_empty() {
        return Err("query must not be empty".into());
    }
    if query.len() > MAX_SEARCH_QUERY_BYTES {
        return Err(format!(
            "query exceeds the {MAX_SEARCH_QUERY_BYTES}-byte search limit"
        ));
    }
    let search =
        crate::project::search_project_bounded(project_id.to_string(), query.to_string()).await?;
    let total = search.hits.len();
    let results: Vec<Value> = search
        .hits
        .into_iter()
        .take(MAX_SEARCH_RESULTS)
        .map(|hit| {
            json!({
                "project_id": hit.project_id,
                "project_name": hit.project_name,
                "path": hit.path,
                "line": hit.line,
                "preview": hit.preview,
            })
        })
        .collect();
    Ok(payload(json!({
        "results": results,
        "total": total,
        "scanned_entries": search.scanned_entries,
        "scanned_files": search.scanned_files,
        "scanned_bytes": search.scanned_bytes,
        "truncated": search.truncated,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_never_need_a_prompt_under_any_policy() {
        for policy in ["ask", "auto_writes", "trust"] {
            for name in ["read_file", "list_files", "search_project"] {
                assert!(handles(name, policy), "{name} under {policy}");
            }
        }
    }

    #[test]
    fn skill_reads_run_natively_without_an_open_project() {
        for policy in ["ask", "auto_writes", "trust"] {
            for name in SKILL_TOOLS {
                assert!(handles(name, policy), "{name} under {policy}");
                assert!(!is_mutating(name), "{name}");
                assert!(!needs_project(name), "{name}");
            }
        }
        for name in ["read_file", "list_files", "search_project"] {
            assert!(needs_project(name), "{name}");
        }
    }

    #[test]
    fn the_agent_keeps_skill_tools_in_the_webview() {
        for name in SKILL_TOOLS {
            assert!(!handles_for_agent(name), "{name}");
        }
        for name in ["read_file", "list_files", "search_project"] {
            assert!(handles_for_agent(name), "{name}");
        }
        assert!(!handles_for_agent("write_file"));
    }

    #[test]
    fn native_mutations_always_require_a_renderer() {
        for name in [
            "write_file",
            "replace_in_file",
            "create_file",
            "rename_file",
        ] {
            assert!(!handles(name, "ask"), "{name} under ask");
            assert!(!handles(name, "auto_writes"), "{name} under auto_writes");
            assert!(!handles(name, "trust"), "{name} under trust");
        }
        assert!(!handles("delete_file", "auto_writes"));
        assert!(!handles("delete_file", "trust"));
    }

    #[tokio::test]
    async fn the_native_dispatch_entry_point_rejects_interface_only_mutations() {
        for name in [
            "write_file",
            "replace_in_file",
            "create_file",
            "rename_file",
            "delete_file",
            "set_main_doc",
            "insert_figure",
            "toggle_theme",
            "open_project",
            "update_todos",
            "remember_note",
            "forget_note",
            "run_command",
            "open_overleaf_live",
        ] {
            let error = match call("unused", name, &json!({}), None).await {
                Ok(_) => panic!("{name} unexpectedly ran natively"),
                Err(error) => error,
            };
            assert!(error.contains("Oleafly interface"), "{name}: {error}");
        }
    }

    #[test]
    fn notes_tools_go_to_the_renderer_and_ignore_the_open_project() {
        for name in NOTE_TOOLS {
            assert!(!needs_project(name), "{name}");
            for policy in ["ask", "auto_writes", "trust"] {
                assert!(!handles(name, policy), "{name} under {policy}");
            }
        }
        for name in ["create_note", "append_to_note", "edit_note_section"] {
            assert!(is_mutating(name), "{name}");
        }
        for name in [
            "list_knowledge_notes",
            "search_notes",
            "read_note_by_id",
            "today_note",
            "list_note_tasks",
            "note_backlinks",
        ] {
            assert!(!is_mutating(name), "{name}");
        }
    }

    #[test]
    fn opening_an_overleaf_project_live_needs_the_interface_and_no_open_project() {
        for policy in ["ask", "auto_writes", "trust"] {
            assert!(!handles("open_overleaf_live", policy), "{policy}");
        }
        assert!(!handles_for_agent("open_overleaf_live"));
        assert!(is_mutating("open_overleaf_live"));
        assert!(!needs_project("open_overleaf_live"));
        assert!(needs_project("open_project"));
    }

    #[test]
    fn read_only_mode_can_reject_every_mutating_tool_server_side() {
        for name in MUTATING {
            assert!(is_mutating(name), "{name}");
        }
        assert!(is_mutating("run_command"));
        for name in READ_ONLY {
            assert!(!is_mutating(name), "{name}");
        }
    }

    #[test]
    fn tools_that_need_the_interface_never_run_natively() {
        for policy in ["ask", "auto_writes", "trust"] {
            for name in [
                "verify_pdf_pages",
                "preview_figure",
                "insert_figure",
                "toggle_theme",
                "set_main_doc",
            ] {
                assert!(!handles(name, policy), "{name} under {policy}");
            }
        }
    }

    fn project_root() -> std::path::PathBuf {
        tempfile::Builder::new()
            .prefix("oleafly-native-scope-")
            .tempdir()
            .unwrap()
            .keep()
    }

    fn no_linked(_: &str) -> Result<Option<std::path::PathBuf>, String> {
        Ok(None)
    }

    #[test]
    fn a_linked_open_project_resolves_by_membership_before_library_checks() {
        let root = project_root();
        let id = "linked-0123456789abcdef0123456789abcdef";
        let folder = project_root();
        let found = folder.clone();
        assert_eq!(
            resolve_project_in(&root, &json!({}), Some(id.into()), move |project| {
                Ok((project == id).then(|| found.clone()))
            })
            .unwrap(),
            id
        );
        assert!(!root.join(id).exists());
        std::fs::create_dir(root.join(id)).unwrap();
        let error = resolve_project_in(&root, &json!({}), Some(id.into()), |_| {
            Err("the open project is no longer available".into())
        })
        .unwrap_err();
        assert!(error.contains("no longer available"));
        std::fs::remove_dir_all(root).unwrap();
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn the_production_seam_finds_registered_folders_only() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        crate::paths::create_project_dir("paper").unwrap();

        assert_eq!(
            linked_root(&record.id).unwrap(),
            Some(folder.canonicalize().unwrap())
        );
        assert_eq!(linked_root("paper").unwrap(), None);
        assert_eq!(
            resolve_project(&json!({}), Some(record.id.clone())).unwrap(),
            record.id
        );
        std::fs::remove_dir(&folder).unwrap();
        assert!(resolve_project(&json!({}), Some(record.id.clone()))
            .unwrap_err()
            .contains("no longer available"));
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn an_explicit_project_argument_cannot_override_the_open_project() {
        let root = project_root();
        std::fs::create_dir(root.join("swift-violet-fox")).unwrap();
        let arguments = json!({ "project_id": "swift-violet-fox" });
        std::fs::create_dir(root.join("other-project")).unwrap();
        assert!(
            resolve_project_in(&root, &arguments, Some("other-project".into()), no_linked).is_err()
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_traversal_project_id_is_refused() {
        let root = project_root();
        let arguments = json!({ "project_id": "../../etc" });
        assert!(resolve_project_in(&root, &arguments, None, no_linked).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_open_project_is_used_when_the_call_names_none() {
        let root = project_root();
        let project = root.join("open-one");
        std::fs::create_dir(&project).unwrap();
        std::fs::write(project.join("project.json"), "{}").unwrap();
        assert_eq!(
            resolve_project_in(&root, &json!({}), Some("open-one".into()), no_linked).unwrap(),
            "open-one"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn native_calls_require_a_reported_open_project() {
        let root = project_root();
        for project_id in ["older", "newer"] {
            let project = root.join(project_id);
            std::fs::create_dir(&project).unwrap();
            std::fs::write(project.join("project.json"), "{}").unwrap();
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(resolve_project_in(&root, &json!({}), Some(String::new()), no_linked).is_err());
        assert!(resolve_project_in(&root, &json!({}), None, no_linked).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_reported_project_must_exist_and_is_never_created_implicitly() {
        let root = project_root();
        let missing = root.join("missing-project");
        let error =
            resolve_project_in(&root, &json!({}), Some("missing-project".into()), no_linked)
                .unwrap_err();
        assert!(error.contains("no longer available"));
        assert!(!missing.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_missing_required_argument_is_named_in_the_error() {
        let err = required(&json!({}), "path").unwrap_err();
        assert!(err.contains("path"));
    }

    #[test]
    fn file_pages_bound_output_without_collecting_every_line() {
        let page = text_page("one\ntwo\nthree", 2, 2, 5);

        assert_eq!(page.content, "two\nt");
        assert_eq!(page.lines_returned, 2);
        assert_eq!(page.total_lines, 3);
        assert!(page.truncated);

        let past_end = text_page("one\ntwo", usize::MAX, 10, 100);
        assert!(past_end.content.is_empty());
        assert_eq!(past_end.lines_returned, 0);
        assert!(!past_end.truncated);
    }

    #[test]
    fn results_carry_a_json_document_in_the_mcp_text_block() {
        let value = payload(json!({ "path": "main.tex", "content": "body" }));
        assert_eq!(value["content"][0]["type"], "text");

        let inner: Value =
            serde_json::from_str(value["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(inner["path"], "main.tex");
        assert_eq!(inner["content"], "body");
    }
}
