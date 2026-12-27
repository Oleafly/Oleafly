use std::collections::HashSet;
use std::ffi::OsString;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};

use crate::app_error::AppError;
use crate::program_locator;

const COPY_DIR: &str = "viewer";
const MAX_COMMAND_BYTES: usize = 4 * 1024;

static OPENED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ViewerKind {
    System,
    Sumatra,
    Skim,
    Okular,
    Zathura,
    Custom,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub(crate) struct ViewerChoice {
    kind: ViewerKind,
    #[serde(default)]
    command: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub(crate) struct ViewerPlace {
    file: String,
    line: u32,
    #[serde(default)]
    column: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct KnownViewer {
    kind: ViewerKind,
    installed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct Viewers {
    viewers: Vec<KnownViewer>,
    return_command: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Launch {
    program: PathBuf,
    args: Vec<OsString>,
}

fn known_kinds() -> &'static [ViewerKind] {
    if cfg!(windows) {
        &[ViewerKind::Sumatra]
    } else if cfg!(target_os = "macos") {
        &[ViewerKind::Skim]
    } else {
        &[ViewerKind::Okular, ViewerKind::Zathura]
    }
}

fn program_of(kind: ViewerKind) -> Option<PathBuf> {
    match kind {
        ViewerKind::Sumatra => sumatra(),
        ViewerKind::Skim => {
            let displayline =
                Path::new("/Applications/Skim.app/Contents/SharedSupport/displayline");
            displayline.is_file().then(|| displayline.to_owned())
        }
        ViewerKind::Okular => program_locator::locate_native("okular").map(|found| found.path),
        ViewerKind::Zathura => program_locator::locate_native("zathura").map(|found| found.path),
        ViewerKind::System | ViewerKind::Custom => None,
    }
}

fn sumatra() -> Option<PathBuf> {
    ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"]
        .iter()
        .filter_map(std::env::var_os)
        .map(|base| {
            PathBuf::from(base)
                .join("SumatraPDF")
                .join("SumatraPDF.exe")
        })
        .find(|path| path.is_file())
        .or_else(|| program_locator::locate_native("SumatraPDF").map(|found| found.path))
}

fn quoted(text: &str) -> String {
    format!("\"{text}\"")
}

fn return_program() -> String {
    if let Some(app_id) = crate::flatpak::app_id() {
        return format!("flatpak run {app_id}");
    }
    let program = std::env::var_os("APPIMAGE")
        .filter(|value| cfg!(target_os = "linux") && !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::current_exe().ok())
        .unwrap_or_else(|| PathBuf::from("oleafly"));
    quoted(&oleafly_core::plain_path(&program).to_string_lossy())
}

fn return_command(kind: ViewerKind) -> String {
    let place = match kind {
        ViewerKind::Skim => "%file:%line",
        ViewerKind::Zathura => "%{input}:%{line}",
        _ => "%f:%l",
    };
    format!(
        "{} {} {}",
        return_program(),
        crate::open_request::GOTO_FLAG,
        quoted(place)
    )
}

struct Target<'a> {
    pdf: &'a Path,
    source: Option<(&'a Path, u32, u32)>,
}

fn launch_for(kind: ViewerKind, program: PathBuf, target: &Target<'_>) -> Launch {
    let pdf = target.pdf.as_os_str().to_owned();
    let args: Vec<OsString> = match (kind, target.source) {
        (ViewerKind::Sumatra, source) => {
            let mut args: Vec<OsString> = vec![
                "-reuse-instance".into(),
                "-inverse-search".into(),
                return_command(kind).into(),
            ];
            if let Some((file, line, _)) = source {
                args.extend([
                    "-forward-search".into(),
                    file.as_os_str().to_owned(),
                    line.to_string().into(),
                ]);
            }
            args.push(pdf);
            args
        }
        (ViewerKind::Skim, source) => {
            let (file, line) = source.map_or((None, 1), |(file, line, _)| (Some(file), line));
            let mut args: Vec<OsString> =
                vec!["-r".into(), "-b".into(), line.to_string().into(), pdf];
            args.extend(file.map(|file| file.as_os_str().to_owned()));
            args
        }
        (ViewerKind::Okular, Some((file, line, _))) => {
            let mut place = pdf;
            place.push(format!("#src:{line}"));
            place.push(file);
            vec!["--unique".into(), place]
        }
        (ViewerKind::Okular, None) => vec!["--unique".into(), pdf],
        (ViewerKind::Zathura, source) => {
            let mut args: Vec<OsString> = vec![
                "--synctex-editor-command".into(),
                return_command(kind).into(),
            ];
            if let Some((file, line, column)) = source {
                let mut place = OsString::from(format!("{line}:{column}:"));
                place.push(file);
                args.extend(["--synctex-forward".into(), place]);
            }
            args.push(pdf);
            args
        }
        (ViewerKind::System | ViewerKind::Custom, _) => vec![pdf],
    };
    Launch { program, args }
}

fn custom_launch(command: &str, target: &Target<'_>) -> Result<Launch, String> {
    if command.len() > MAX_COMMAND_BYTES {
        return Err(AppError::new("pdf_viewer.no_command").into());
    }
    let words = oleafly_core::latex_build::split_command(command)
        .map_err(crate::latex_build::recipe_error)?;
    let (file, line, column) = target
        .source
        .map(|(file, line, column)| (file.to_string_lossy().into_owned(), line, column))
        .unwrap_or((String::new(), 1, 1));
    let pdf = target.pdf.to_string_lossy();
    let filled: Vec<String> = words
        .iter()
        .map(|word| {
            word.replace("%PDF%", &pdf)
                .replace("%TEX%", &file)
                .replace("%LINE%", &line.to_string())
                .replace("%COLUMN%", &column.to_string())
        })
        .collect();
    let (program, rest) = filled
        .split_first()
        .filter(|(program, _)| !program.is_empty())
        .ok_or_else(|| String::from(AppError::new("pdf_viewer.no_command")))?;
    let mut args: Vec<OsString> = rest.iter().map(OsString::from).collect();
    if !words.iter().any(|word| word.contains("%PDF%")) {
        args.push(target.pdf.as_os_str().to_owned());
    }
    let program = located(program).ok_or_else(|| {
        String::from(AppError::new("pdf_viewer.missing").param("viewer", program))
    })?;
    Ok(Launch { program, args })
}

fn located(program: &str) -> Option<PathBuf> {
    let home = crate::paths::home_dir().ok();
    let path = program_locator::expand_tilde(Path::new(program), home.as_deref());
    if path.is_absolute() {
        return program_locator::locate_path(&path)
            .ok()
            .map(|found| found.path);
    }
    program_locator::locate_native(program).map(|found| found.path)
}

fn open_with_system(pdf: &Path) -> Result<(), String> {
    let blocked = |error: std::io::Error| {
        String::from(
            AppError::new("pdf_viewer.blocked")
                .param("viewer", "PDF")
                .detail(error),
        )
    };
    if cfg!(target_os = "linux") {
        return start(&Launch {
            program: PathBuf::from("xdg-open"),
            args: vec![pdf.as_os_str().to_owned()],
        });
    }
    open::that_detached(pdf).map_err(blocked)
}

fn start(launch: &Launch) -> Result<(), String> {
    let mut command = Command::new(&launch.program);
    crate::proc::clear_appimage_env(&mut command);
    command
        .args(&launch.args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut child = command.spawn().map_err(|error| {
        String::from(
            AppError::new("pdf_viewer.blocked")
                .param("viewer", launch.program.display())
                .detail(error),
        )
    })?;
    let _ = std::thread::Builder::new()
        .name("oleafly-pdf-viewer".into())
        .spawn(move || {
            let _ = child.wait();
        });
    Ok(())
}

fn copy_name(main_doc: &str) -> String {
    Path::new(main_doc)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .filter(|stem| !stem.is_empty())
        .unwrap_or_else(|| "document".into())
}

fn replace_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    oleafly_core::atomic::write_owned_file(path, bytes)
        .map_err(|error| format!("failed to update {}: {error}", path.display()))
}

fn write_copy(
    build: &Path,
    folder: &Path,
    pdf: &Path,
    name: &str,
    base: &Path,
) -> Result<PathBuf, String> {
    std::fs::create_dir_all(folder)
        .map_err(|error| format!("failed to create {}: {error}", folder.display()))?;
    let copy = folder.join(format!("{name}.pdf"));
    let synctex = folder.join(format!("{name}.synctex.gz"));
    match oleafly_doctools::synctex::read_synctex(build) {
        Ok(text) => {
            let plain = oleafly_doctools::synctex::with_plain_sources(&text, base);
            let mut encoder =
                flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
            let zipped = encoder
                .write_all(plain.as_bytes())
                .and_then(|()| encoder.finish())
                .map_err(|error| format!("failed to pack SyncTeX data: {error}"))?;
            replace_file(&synctex, &zipped)?;
        }
        Err(_) => {
            let _ = std::fs::remove_file(&synctex);
        }
    }
    let bytes =
        std::fs::read(pdf).map_err(|error| format!("failed to read {}: {error}", pdf.display()))?;
    replace_file(&copy, &bytes)?;
    Ok(oleafly_core::plain_path(&copy))
}

fn refresh_copy(project_id: &str, main_doc: &str) -> Result<PathBuf, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let (_, root) = crate::project::read_compile_root(project_id, main_doc)?;
    let pdf =
        crate::document_engine::existing_compiled_pdf_path(project_id, &root.engine, main_doc)?
            .filter(|path| path.is_file())
            .ok_or_else(|| String::from(AppError::new("pdf_viewer.no_pdf")))?;
    let build = crate::paths::existing_build_dir(project_id)?
        .ok_or_else(|| String::from(AppError::new("pdf_viewer.no_pdf")))?;
    let location = crate::project_location::locate(project_id)?;
    let base = location
        .compile_search_dir(main_doc)
        .unwrap_or_else(|| location.root.clone());
    write_copy(
        &build,
        &build.join(COPY_DIR),
        &pdf,
        &copy_name(main_doc),
        &base,
    )
}

fn opened_projects<T>(update: impl FnOnce(&mut HashSet<String>) -> T) -> T {
    let mut opened = OPENED.lock().unwrap_or_else(PoisonError::into_inner);
    update(opened.get_or_insert_with(HashSet::new))
}

pub(crate) fn compiled(project_id: &str, main_doc: &str) {
    if !opened_projects(|opened| opened.contains(project_id)) {
        return;
    }
    let (project_id, main_doc) = (project_id.to_owned(), main_doc.to_owned());
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = refresh_copy(&project_id, &main_doc) {
            let _ = crate::project::append_app_log(format!(
                "Could not update the PDF that is open in another viewer: {}",
                crate::app_error::english_error(&error)
            ));
        }
    });
}

fn source_file(project_id: &str, file: &str) -> Result<PathBuf, String> {
    let root = crate::paths::project_dir(project_id)?;
    let path = crate::sandbox::resolve_within(&root, file)?;
    let plain = oleafly_core::plain_path(&path.canonicalize().unwrap_or(path));
    Ok(if cfg!(windows) {
        PathBuf::from(plain.to_string_lossy().replace('\\', "/"))
    } else {
        plain
    })
}

fn open_blocking(
    project_id: &str,
    main_doc: &str,
    viewer: &ViewerChoice,
    place: Option<&ViewerPlace>,
) -> Result<(), String> {
    let pdf = refresh_copy(project_id, main_doc)?;
    let source = place
        .map(|place| source_file(project_id, &place.file).map(|file| (file, place)))
        .transpose()?;
    let target = Target {
        pdf: &pdf,
        source: source.as_ref().map(|(file, place)| {
            (
                file.as_path(),
                place.line.max(1),
                place.column.unwrap_or(1).max(1),
            )
        }),
    };
    match viewer.kind {
        ViewerKind::System => open_with_system(&pdf)?,
        ViewerKind::Custom => start(&custom_launch(&viewer.command, &target)?)?,
        kind => {
            let program = program_of(kind).ok_or_else(|| {
                program_locator::refresh();
                String::from(AppError::new("pdf_viewer.missing").param("viewer", name_of(kind)))
            })?;
            start(&launch_for(kind, program, &target))?;
        }
    }
    opened_projects(|opened| opened.insert(project_id.to_owned()));
    Ok(())
}

const fn name_of(kind: ViewerKind) -> &'static str {
    match kind {
        ViewerKind::Sumatra => "SumatraPDF",
        ViewerKind::Skim => "Skim",
        ViewerKind::Okular => "Okular",
        ViewerKind::Zathura => "Zathura",
        ViewerKind::System | ViewerKind::Custom => "",
    }
}

#[tauri::command]
pub async fn open_in_pdf_viewer(
    project_id: String,
    main_doc: String,
    viewer: ViewerChoice,
    place: Option<ViewerPlace>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        open_blocking(&project_id, &main_doc, &viewer, place.as_ref())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn pdf_viewers() -> Result<Viewers, String> {
    tauri::async_runtime::spawn_blocking(|| Viewers {
        viewers: known_kinds()
            .iter()
            .map(|kind| KnownViewer {
                kind: *kind,
                installed: program_of(*kind).is_some(),
            })
            .collect(),
        return_command: return_command(if cfg!(target_os = "macos") {
            ViewerKind::Skim
        } else {
            ViewerKind::Custom
        }),
    })
    .await
    .map_err(|error| error.to_string())
}

#[cfg(test)]
#[path = "pdf_viewer_tests.rs"]
mod tests;
