use crate::app_error::AppError;
use crate::library_layout::folder_color;
use crate::linked_copy::CopyOperation;
use crate::project::ArchiveProject;
use crate::project_location::{ProjectLocation, LIBRARY_STATE_DIR, MANIFEST_FILE};
use crate::project_manifest::Route;
use crate::project_zip::{
    finish, is_left_out, write_entry, Extracted, ProjectArchive, ProjectFiles, ZipEntry,
    MAX_ARCHIVE_ENTRIES,
};
use crate::sandbox::AtomicFile;
use crate::worktree_lock::ProjectWorktreeLock;
use oleafly_core::portable::safe_stem;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};
use unicode_normalization::UnicodeNormalization as _;

const LIST_FILE: &str = "oleafly-workspace.json";
const LIST_FORMAT: u32 = 1;
const MAX_LIST_BYTES: u64 = 16 * 1024 * 1024;
const MAX_NAME_BYTES: usize = 80;
const MAX_PROJECT_NAME_CHARS: usize = 200;
const ENTRIES_BESIDE_FILES: usize = 3;
const IMPORT_WORKERS: usize = 8;
const MAX_INDEXED_ENTRIES: usize = 2 * MAX_ARCHIVE_ENTRIES;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ArchiveKind {
    #[default]
    Workspace,
    Folder,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchiveFolder {
    pub name: String,
    #[serde(default)]
    pub parent: Option<usize>,
    #[serde(default)]
    pub color: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Arrangement {
    #[serde(default)]
    pub kind: ArchiveKind,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub folders: Vec<ArchiveFolder>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ExportProject {
    pub id: String,
    pub name: String,
    pub folder: Option<usize>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ExportPlan {
    #[serde(flatten)]
    pub arrangement: Arrangement,
    pub projects: Vec<ExportProject>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ExportProgress {
    pub done: usize,
    pub total: usize,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedLibrary {
    pub exported: usize,
    pub skipped: usize,
}

#[derive(Serialize, Deserialize)]
struct ListedProject {
    path: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    folder: Option<usize>,
}

#[derive(Serialize, Deserialize)]
struct ArchiveList {
    format: u32,
    #[serde(flatten)]
    arrangement: Arrangement,
    projects: Vec<ListedProject>,
}

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct ArchiveContents {
    pub projects: Vec<ArchiveProject>,
    pub arrangement: Option<Arrangement>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum ImportStep {
    Importing {
        path: String,
    },
    #[serde(rename_all = "camelCase")]
    Done {
        path: String,
        project_id: String,
        renamed: usize,
    },
    Failed {
        path: String,
        error: String,
    },
}

fn log(message: String) {
    let _ = crate::project::append_app_log(message);
}

#[derive(Default)]
struct TakenNames(HashMap<String, HashMap<String, usize>>);

impl TakenNames {
    fn take(&mut self, parent: &str, name: &str) -> String {
        let taken = self.0.entry(parent.to_string()).or_default();
        let stem = safe_stem(name, MAX_NAME_BYTES, "_");
        let base = if stem.is_empty() {
            "Untitled".to_string()
        } else if is_left_out(&stem) {
            format!("{stem}_")
        } else {
            stem
        };
        let key = |name: &str| name.to_uppercase().to_lowercase();
        let mut attempt = taken.get(&key(&base)).copied().unwrap_or(0);
        loop {
            attempt += 1;
            let candidate = match attempt {
                1 => base.clone(),
                _ => format!("{base} {attempt}"),
            };
            if attempt > 1 && taken.contains_key(&key(&candidate)) {
                continue;
            }
            taken.insert(key(&candidate), 1);
            taken.insert(key(&base), attempt);
            return if parent.is_empty() {
                candidate
            } else {
                format!("{parent}/{candidate}")
            };
        }
    }
}

fn portable_manifest(project: &ExportProject) -> Result<Vec<u8>, String> {
    let mut meta = crate::project::read_meta(&project.id)?;
    meta.name.clone_from(&project.name);
    let value = serde_json::to_value(&meta).map_err(|error| error.to_string())?;
    crate::cloud::merge::pretty(&crate::cloud::merge::portable_meta(&value))
}

fn annotations_entry(project: &str) -> String {
    format!(
        "{project}/{LIBRARY_STATE_DIR}/{}",
        crate::pdf_annotations::STATE_FILE
    )
}

struct ReadProject {
    _worktree: ProjectWorktreeLock,
    files: ProjectFiles,
    manifest: Vec<u8>,
    annotations: Option<Vec<u8>>,
}

fn read_project(project: &ExportProject, cancel: &AtomicBool) -> Result<ReadProject, String> {
    let worktree = ProjectWorktreeLock::shared(&project.id)?;
    let route = crate::project_manifest::route_project(&project.id)?;
    let location = route.location();
    let mut files = ProjectFiles::scan(&location.root, cancel)?;
    if matches!(route, Route::Sidecar { foreign: true, .. }) {
        files.set_manifest_aside()?;
    }
    Ok(ReadProject {
        _worktree: worktree,
        files,
        manifest: portable_manifest(project)?,
        annotations: crate::pdf_annotations::exported(location).unwrap_or_else(|error| {
            log(format!("export library: {}: {error}", project.id));
            None
        }),
    })
}

fn write_archive(
    destination: &str,
    plan: ExportPlan,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(ExportProgress),
) -> Result<ExportedLibrary, String> {
    if plan.projects.is_empty() {
        return Err(AppError::new("export.nothing_to_export").into());
    }
    for project in &plan.projects {
        if let Ok(location) = crate::project_location::locate(&project.id) {
            crate::project::require_export_destination_outside_project(
                &location.root,
                destination,
            )?;
        }
    }
    let transaction = AtomicFile::for_export(destination)?;
    let file =
        std::fs::File::create(transaction.staging_path()).map_err(|error| error.to_string())?;
    let mut writer = zip::ZipWriter::new(std::io::BufWriter::new(file));
    let mut names = TakenNames::default();
    names.take("", LIST_FILE);
    let mut folders: Vec<String> = Vec::with_capacity(plan.arrangement.folders.len());
    for folder in &plan.arrangement.folders {
        let parent = match folder.parent {
            None => "",
            Some(index) => folders
                .get(index)
                .ok_or("a folder is listed before its parent")?,
        };
        let path = names.take(parent, &folder.name);
        writer
            .add_directory(&path, zip::write::SimpleFileOptions::default())
            .map_err(|error| error.to_string())?;
        folders.push(path);
    }
    let total = plan.projects.len();
    let mut listed = Vec::with_capacity(total);
    let mut last_error = String::new();
    let mut entries = folders.len();
    for (done, project) in plan.projects.iter().enumerate() {
        progress(ExportProgress { done, total });
        let read = match read_project(project, cancel) {
            Ok(read) => read,
            Err(error) if cancel.load(Ordering::SeqCst) => return Err(error),
            Err(error) => {
                log(format!(
                    "export library: could not read {}: {error}",
                    project.id
                ));
                last_error = error;
                continue;
            }
        };
        if read.files.skipped_links > 0 {
            log(format!(
                "export library: left {} symbolic links out of {}",
                read.files.skipped_links, project.id
            ));
        }
        entries += read.files.count() + ENTRIES_BESIDE_FILES;
        if entries >= MAX_ARCHIVE_ENTRIES {
            return Err(AppError::new("export.too_many_files").into());
        }
        let parent = project
            .folder
            .and_then(|index| folders.get(index))
            .map_or("", String::as_str);
        let path = names.take(parent, &project.name);
        read.files
            .write(&mut writer, &path, Some(&read.manifest), cancel)?;
        if let Some(annotations) = &read.annotations {
            write_entry(&mut writer, &annotations_entry(&path), annotations)?;
        }
        listed.push(ListedProject {
            path,
            name: project.name.clone(),
            folder: project.folder,
        });
    }
    if listed.is_empty() {
        return Err(last_error);
    }
    let exported = listed.len();
    let list = serde_json::to_vec_pretty(&ArchiveList {
        format: LIST_FORMAT,
        arrangement: plan.arrangement,
        projects: listed,
    })
    .map_err(|error| error.to_string())?;
    write_entry(&mut writer, LIST_FILE, &list)?;
    finish(writer)?;
    transaction.commit()?;
    progress(ExportProgress { done: total, total });
    Ok(ExportedLibrary {
        exported,
        skipped: total - exported,
    })
}

fn listed_contents(archive: &mut ProjectArchive) -> Result<Option<ArchiveContents>, String> {
    let Some(raw) = archive.read(LIST_FILE, MAX_LIST_BYTES)? else {
        return Ok(None);
    };
    let list = match serde_json::from_slice::<ArchiveList>(&raw) {
        Ok(list) => list,
        Err(error) => {
            log(format!("import: could not read {LIST_FILE}: {error}"));
            return Ok(None);
        }
    };
    let mut arrangement = list.arrangement;
    arrangement.color = match arrangement.kind {
        ArchiveKind::Workspace => String::new(),
        ArchiveKind::Folder => folder_color(&arrangement.color),
    };
    for (index, folder) in arrangement.folders.iter_mut().enumerate() {
        folder.parent = folder.parent.filter(|parent| *parent < index);
        folder.color = folder_color(&folder.color);
    }
    let known = archive
        .paths()
        .filter_map(|path| path.strip_suffix(MANIFEST_FILE)?.strip_suffix('/'))
        .collect::<HashSet<_>>();
    let mut seen = HashSet::new();
    let projects = list
        .projects
        .into_iter()
        .map(|project| ListedProject {
            path: project.path.nfc().collect(),
            ..project
        })
        .filter(|project| known.contains(project.path.as_str()))
        .filter(|project| seen.insert(project.path.clone()))
        .map(|project| ArchiveProject {
            name: match project.name.trim() {
                "" => crate::project::folder_label(&project.path),
                name => name.chars().take(MAX_PROJECT_NAME_CHARS).collect(),
            },
            folder: project
                .folder
                .filter(|index| *index < arrangement.folders.len()),
            path: project.path,
        })
        .collect::<Vec<_>>();
    if projects.is_empty() {
        return Ok(None);
    }
    Ok(Some(ArchiveContents {
        projects,
        arrangement: Some(arrangement),
    }))
}

fn contents_of(path: &Path) -> Result<ArchiveContents, String> {
    if !path.is_file() {
        return Ok(ArchiveContents::default());
    }
    let mut archive = ProjectArchive::open(path)?;
    if let Some(contents) = listed_contents(&mut archive)? {
        return Ok(contents);
    }
    Ok(ArchiveContents {
        projects: crate::project::archive_projects(&mut archive)?,
        arrangement: None,
    })
}

fn import_annotations(
    archive: &mut ProjectArchive,
    path: &str,
    folder: &Path,
    extracted: &Extracted,
) {
    let location = ProjectLocation::library_at(path, folder.to_path_buf());
    let entry = annotations_entry(path);
    let imported = archive
        .read_left_out(&entry, crate::pdf_annotations::MAX_FILE_BYTES)
        .and_then(|found| {
            found.map_or(Ok(0), |bytes| {
                crate::pdf_annotations::import(&location, &bytes, |path| extracted.path_of(path))
            })
        });
    match imported {
        Ok(0) => {}
        Ok(dropped) => log(format!(
            "import {path}: left out {dropped} damaged PDF annotations"
        )),
        Err(error) => log(format!("import {path}: {error}")),
    }
}

fn import_one(
    archive: &mut ProjectArchive,
    path: &str,
    name: Option<String>,
    entries: &[ZipEntry],
) -> ImportStep {
    let from_oleafly = name.is_some();
    let made = crate::project::import_filled_project(
        name,
        &crate::project::folder_label(path),
        |folder| {
            let extracted = archive.extract_entries(folder, entries, cfg!(windows))?;
            if from_oleafly {
                import_annotations(archive, path, folder, &extracted);
            }
            Ok(extracted)
        },
        |_| None,
        |_| Ok(()),
    );
    match made {
        Ok((project_id, renamed)) => ImportStep::Done {
            path: path.to_string(),
            project_id,
            renamed,
        },
        Err(error) => {
            log(format!("import {path} from an archive: {error}"));
            ImportStep::Failed {
                path: path.to_string(),
                error,
            }
        }
    }
}

fn import_projects(
    source: &Path,
    chosen: &[String],
    report: &(dyn Fn(ImportStep) + Sync),
) -> Result<Vec<ImportStep>, String> {
    let mut archive = ProjectArchive::open(source)?;
    let names = listed_contents(&mut archive)?
        .map(|contents| contents.projects)
        .unwrap_or_default()
        .into_iter()
        .map(|project| (project.path, project.name))
        .collect::<HashMap<_, _>>();
    let parts = archive.split(chosen);
    let next = AtomicUsize::new(0);
    let outcome = Mutex::new(vec![None; chosen.len()]);
    let work = |archive: &mut ProjectArchive| loop {
        let index = next.fetch_add(1, Ordering::Relaxed);
        let Some(path) = chosen.get(index) else {
            break;
        };
        report(ImportStep::Importing { path: path.clone() });
        let step = import_one(archive, path, names.get(path).cloned(), &parts[index]);
        report(step.clone());
        outcome.lock().unwrap_or_else(PoisonError::into_inner)[index] = Some(step);
    };
    let workers = std::thread::available_parallelism()
        .map_or(1, std::num::NonZero::get)
        .min(IMPORT_WORKERS)
        .min(chosen.len())
        .min(MAX_INDEXED_ENTRIES / archive.len().max(1));
    std::thread::scope(|scope| {
        for _ in 1..workers {
            match archive.another_reader(source) {
                Ok(mut archive) => {
                    scope.spawn(move || work(&mut archive));
                }
                Err(error) => log(format!("import: could not open the archive again: {error}")),
            }
        }
        work(&mut archive);
    });
    Ok(outcome
        .into_inner()
        .unwrap_or_else(PoisonError::into_inner)
        .into_iter()
        .flatten()
        .collect())
}

#[tauri::command]
pub async fn export_library_zip(
    destination: String,
    plan: ExportPlan,
    operation_id: String,
    on_progress: tauri::ipc::Channel<ExportProgress>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<ExportedLibrary, String> {
    crate::path_grants::require_save(&destination)?;
    for project in &plan.projects {
        crate::paths::validate_project_id(&project.id)?;
    }
    let operation = CopyOperation::begin(operation_id)?;
    let target = destination.clone();
    let exported = tauri::async_runtime::spawn_blocking(move || {
        write_archive(&target, plan, &operation.cancel, &mut |progress| {
            let _ = on_progress.send(progress);
        })
    })
    .await
    .map_err(|error| error.to_string())??;
    crate::commands::allow_reveal_export(&destination, &state).await;
    Ok(exported)
}

#[tauri::command]
pub async fn list_archive_projects(path: String) -> Result<ArchiveContents, String> {
    crate::path_grants::require_open(&path)?;
    tauri::async_runtime::spawn_blocking(move || contents_of(Path::new(&path)))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn import_archive_projects<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
    projects: Vec<String>,
    on_step: tauri::ipc::Channel<ImportStep>,
) -> Result<Vec<ImportStep>, String> {
    crate::path_grants::require_open(&path)?;
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        import_projects(Path::new(&path), &projects, &|step| {
            let _ = on_step.send(step);
        })
    })
    .await
    .map_err(|error| error.to_string())??;
    let imported = outcome
        .iter()
        .filter_map(|step| match step {
            ImportStep::Done { project_id, .. } => Some(project_id.clone()),
            _ => None,
        })
        .collect::<Vec<_>>();
    tauri::async_runtime::spawn(async move {
        for project_id in imported {
            if let Some(recording) =
                crate::project::record_tex_spec_for_new_project(&app, &project_id)
            {
                let _ = recording.await;
            }
        }
    });
    Ok(outcome)
}

#[cfg(test)]
pub(crate) fn import_for_test(source: &Path, chosen: &[String]) -> Vec<String> {
    import_projects(source, chosen, &|_| {})
        .unwrap()
        .into_iter()
        .map(|step| match step {
            ImportStep::Done { project_id, .. } => project_id,
            other => panic!("{other:?}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trust::testing::LinkedFixture;
    use std::collections::BTreeMap;
    use std::path::PathBuf;

    const ARTICLE: &str = "\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n";

    fn folder(name: &str, parent: Option<usize>) -> ArchiveFolder {
        ArchiveFolder {
            name: name.into(),
            parent,
            color: "#cfbaf0".into(),
        }
    }

    fn plan(folders: Vec<ArchiveFolder>, projects: &[(&str, &str, Option<usize>)]) -> ExportPlan {
        ExportPlan {
            arrangement: Arrangement {
                kind: ArchiveKind::Workspace,
                name: "PhD: 2027".into(),
                color: String::new(),
                folders,
            },
            projects: projects
                .iter()
                .map(|(id, name, folder)| ExportProject {
                    id: (*id).into(),
                    name: (*name).into(),
                    folder: *folder,
                })
                .collect(),
        }
    }

    fn project(name: &str, files: &[(&str, &str)]) -> (String, PathBuf) {
        let id = crate::project::create_library_project_with(|_, dir| {
            for (path, text) in files {
                let path = dir.join(path);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, text).unwrap();
            }
            let meta = serde_json::json!({
                "name": name, "main_doc": files[0].0, "engine": "tectonic", "color": "#b9fbc0",
                "hidden": true, "relatedProject": "someone", "forked_from": "Old"
            });
            std::fs::write(dir.join("project.json"), meta.to_string()).unwrap();
            Ok(())
        })
        .unwrap();
        let dir = crate::paths::project_dir(&id).unwrap();
        (id, dir)
    }

    fn export(path: &Path, plan: &ExportPlan) -> Result<ExportedLibrary, String> {
        write_archive(
            &path.to_string_lossy(),
            plan.clone(),
            &AtomicBool::new(false),
            &mut |_| {},
        )
    }

    fn import(path: &Path, chosen: &[&str]) -> Vec<(String, usize)> {
        let chosen = chosen.iter().map(ToString::to_string).collect::<Vec<_>>();
        import_projects(path, &chosen, &|_| {})
            .unwrap()
            .into_iter()
            .map(|step| match step {
                ImportStep::Done {
                    project_id,
                    renamed,
                    ..
                } => (project_id, renamed),
                other => panic!("{other:?}"),
            })
            .collect()
    }

    fn files_in(dir: &Path) -> BTreeMap<String, Vec<u8>> {
        let mut files = BTreeMap::new();
        let mut open = vec![dir.to_path_buf()];
        while let Some(next) = open.pop() {
            for entry in std::fs::read_dir(next).unwrap().flatten() {
                let path = entry.path();
                let name = path
                    .strip_prefix(dir)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                if name.starts_with(".git")
                    || name.starts_with(".oleafly")
                    || name == "project.json"
                {
                    continue;
                }
                if path.is_dir() {
                    open.push(path);
                } else {
                    files.insert(name, std::fs::read(path).unwrap());
                }
            }
        }
        files
    }

    #[test]
    fn a_workspace_comes_back_with_its_folders_names_colors_and_every_byte() {
        let fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let (intro, intro_dir) = project(
            "Intro",
            &[
                ("main.tex", ARTICLE),
                ("figures/été 1.txt", "ete"),
                ("a b/c.bib", "@x{}"),
            ],
        );
        let (same, same_dir) = project("intro", &[("paper.tex", ARTICLE)]);
        std::fs::create_dir_all(intro_dir.join(".oleafly/build")).unwrap();
        std::fs::write(intro_dir.join(".oleafly/build/main.pdf"), "old").unwrap();
        std::fs::create_dir_all(intro_dir.join("empty")).unwrap();
        std::fs::write(intro_dir.join("scan.pdf"), vec![7_u8; 300_000]).unwrap();
        let (opened, opened_root) = fixture.link("opened");
        std::fs::write(opened_root.join("main.tex"), ARTICLE).unwrap();
        std::fs::write(opened_root.join("project.json"), "{\"not\": \"ours\"}").unwrap();
        let arranged = plan(
            vec![
                folder("Thesis", None),
                folder("Chapters", Some(0)),
                folder("", None),
            ],
            &[
                (&intro, "Intro", Some(1)),
                (&same, "intro", Some(1)),
                (&opened, "../Opened: here?", None),
            ],
        );
        let zip = out.path().join("Work.zip");
        assert_eq!(
            export(&zip, &arranged).unwrap(),
            ExportedLibrary {
                exported: 3,
                skipped: 0
            }
        );
        assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 1);

        let contents = contents_of(&zip).unwrap();
        assert_eq!(contents.arrangement.as_ref(), Some(&arranged.arrangement));
        let listed = contents
            .projects
            .iter()
            .map(|project| (project.path.as_str(), project.name.as_str(), project.folder))
            .collect::<Vec<_>>();
        assert_eq!(
            listed,
            [
                ("Thesis/Chapters/Intro", "Intro", Some(1)),
                ("Thesis/Chapters/intro 2", "intro", Some(1)),
                ("Opened here", "../Opened: here?", None),
            ]
        );

        let paths = listed.iter().map(|(path, _, _)| *path).collect::<Vec<_>>();
        let made = import(&zip, &paths);
        assert!(made.iter().all(|(_, renamed)| *renamed == 0));
        let dirs = made
            .iter()
            .map(|(id, _)| crate::paths::project_dir(id).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(files_in(&dirs[0]), files_in(&intro_dir));
        assert!(
            dirs[0].join("empty").is_dir() && !dirs[0].join(".oleafly/build/main.pdf").exists()
        );
        assert_eq!(files_in(&dirs[1]), files_in(&same_dir));
        let mut opened_files = files_in(&opened_root);
        opened_files.insert(
            "project.external.json".into(),
            std::fs::read(opened_root.join("project.json")).unwrap(),
        );
        assert_eq!(files_in(&dirs[2]), opened_files);
        let meta = crate::project::read_meta(&made[0].0).unwrap();
        assert_eq!(
            (meta.name.as_str(), meta.color.as_str()),
            ("Intro", "#b9fbc0")
        );
        assert!(
            !meta.hidden
                && meta.forked_from.is_none()
                && !meta.extra.contains_key("relatedProject")
        );
        assert_eq!(
            crate::project::read_meta(&made[2].0).unwrap().name,
            "../Opened: here?"
        );
    }

    fn annotations(comment: &str) -> String {
        serde_json::json!({
            "version": 1, "nextNumber": 8,
            "items": [{
                "id": comment, "number": 7, "kind": "comment", "comment": comment, "page": 1,
                "source": { "path": "main.tex", "startLine": 2, "endLine": 2, "excerpt": "Hi" },
                "boxes": [], "build": null, "origin": "pdf", "status": "draft",
                "createdAt": 1, "updatedAt": 2
            }]
        })
        .to_string()
    }

    fn annotate(id: &str, text: &str) -> PathBuf {
        let location = crate::project_location::locate(id).unwrap();
        let path = crate::paths::private_state_file(&location, crate::pdf_annotations::STATE_FILE)
            .unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }

    fn comments(id: &str) -> Option<String> {
        let location = crate::project_location::locate(id).unwrap();
        let bytes = crate::pdf_annotations::exported(&location).unwrap()?;
        let saved = serde_json::from_slice::<serde_json::Value>(&bytes).unwrap();
        Some(saved["items"][0]["comment"].as_str()?.to_string())
    }

    #[test]
    fn pdf_annotations_move_with_a_workspace_and_a_damaged_file_stops_nothing() {
        let fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let zip = out.path().join("Work.zip");
        let (noted, _) = project("Noted", &[("main.tex", ARTICLE)]);
        let (plain, _) = project("Plain", &[("main.tex", ARTICLE)]);
        let (damaged, _) = project("Damaged", &[("main.tex", ARTICLE)]);
        let (opened, opened_root) = fixture.link("opened");
        std::fs::write(opened_root.join("main.tex"), ARTICLE).unwrap();
        annotate(&noted, &annotations("one"));
        annotate(&opened, &annotations("two"));
        let broken = annotate(&damaged, "{ not json");
        let arranged = plan(
            vec![folder("Thesis", None)],
            &[
                (&noted, "Noted", Some(0)),
                (&plain, "Plain", None),
                (&damaged, "Damaged", None),
                (&opened, "Opened", None),
            ],
        );
        assert_eq!(export(&zip, &arranged).unwrap().exported, 4);
        assert_eq!(std::fs::read_to_string(broken).unwrap(), "{ not json");

        let made = import(&zip, &["Thesis/Noted", "Plain", "Damaged", "Opened"]);
        let found = made.iter().map(|(id, _)| comments(id)).collect::<Vec<_>>();
        assert_eq!(found, [Some("one".into()), None, None, Some("two".into())]);
        let dir = crate::paths::project_dir(&made[1].0).unwrap();
        assert!(!dir.join(".oleafly/pdf-annotations.json").exists());
    }

    #[test]
    fn annotations_in_a_zip_oleafly_did_not_make_are_ignored_and_bad_ones_stop_nothing() {
        let _fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let zip = out.path().join("in.zip");
        let write = |listed: bool, text: &str| {
            let mut writer = zip::ZipWriter::new(std::fs::File::create(&zip).unwrap());
            let entry = annotations_entry("One");
            let mut entries = vec![
                ("One/main.tex", ARTICLE),
                ("One/project.json", r#"{"main_doc":"main.tex"}"#),
                (entry.as_str(), text),
                ("One/.oleafly/build/main.pdf", "pdf"),
            ];
            if listed {
                entries.push((LIST_FILE, r#"{"format":1,"projects":[{"path":"One"}]}"#));
            }
            for (name, text) in entries {
                write_entry(&mut writer, name, text.as_bytes()).unwrap();
            }
            finish(writer).unwrap();
        };
        write(false, &annotations("one"));
        assert_eq!(comments(&import(&zip, &["One"])[0].0), None);
        write(true, "{ not json");
        assert_eq!(comments(&import(&zip, &["One"])[0].0), None);
        write(true, &annotations("one"));
        let (id, _) = &import(&zip, &["One"])[0];
        assert_eq!(comments(id).as_deref(), Some("one"));
        let dir = crate::paths::project_dir(id).unwrap();
        assert!(!dir.join(".oleafly/build/main.pdf").exists());
    }

    #[test]
    fn a_project_that_cannot_be_read_is_skipped_and_a_failed_export_leaves_no_file() {
        let fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let (kept, _) = project("Kept", &[("main.tex", ARTICLE)]);
        let (gone, gone_root) = fixture.link("gone");
        std::fs::remove_dir_all(gone_root).unwrap();
        let zip = out.path().join("Work.zip");
        let done = export(
            &zip,
            &plan(vec![], &[(&gone, "Gone", None), (&kept, "Kept", None)]),
        )
        .unwrap();
        assert_eq!(
            done,
            ExportedLibrary {
                exported: 1,
                skipped: 1
            }
        );
        assert_eq!(contents_of(&zip).unwrap().projects.len(), 1);

        let before = std::fs::read(&zip).unwrap();
        assert!(export(&zip, &plan(vec![], &[(&gone, "Gone", None)])).is_err());
        let cancel = AtomicBool::new(false);
        let stopped = write_archive(
            &zip.to_string_lossy(),
            plan(vec![], &[(&kept, "One", None), (&kept, "Two", None)]),
            &cancel,
            &mut |step| cancel.store(step.done == 1, Ordering::SeqCst),
        );
        assert!(stopped.unwrap_err().contains("project.copy_cancelled"));
        assert_eq!(std::fs::read(&zip).unwrap(), before);
        assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 1);
    }

    #[test]
    fn an_export_never_goes_inside_a_project_it_holds() {
        let _fixture = LinkedFixture::new();
        let (id, dir) = project("Paper", &[("main.tex", ARTICLE)]);
        let error =
            export(&dir.join("me.zip"), &plan(vec![], &[(&id, "Paper", None)])).unwrap_err();
        assert!(error.contains("export.inside_project"), "{error}");
        assert!(!dir.join("me.zip").exists());
    }

    #[test]
    fn a_list_that_lies_never_reaches_outside_its_projects() {
        let _fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let zip = out.path().join("bad.zip");
        let write = |list: &str| {
            let mut writer = zip::ZipWriter::new(std::fs::File::create(&zip).unwrap());
            for (name, text) in [
                ("One/main.tex", ARTICLE),
                ("One/project.json", "{\"main_doc\":\"main.tex\"}"),
                ("Two/main.tex", ARTICLE),
                (LIST_FILE, list),
            ] {
                write_entry(&mut writer, name, text.as_bytes()).unwrap();
            }
            finish(writer).unwrap();
        };
        write(
            r#"{"format":7,"kind":"folder","name":"Odd","future":true,
                "folders":[{"name":"A","parent":0},{"name":"B","parent":9},{"name":"C","parent":1}],
                "projects":[{"path":"One","folder":44},{"path":"One"},{"path":"../../etc","name":"x"},{"path":""}]}"#,
        );
        let contents = contents_of(&zip).unwrap();
        let arrangement = contents.arrangement.unwrap();
        assert_eq!(arrangement.kind, ArchiveKind::Folder);
        assert_eq!(
            arrangement
                .folders
                .iter()
                .map(|folder| folder.parent)
                .collect::<Vec<_>>(),
            [None, None, Some(1)]
        );
        assert_eq!(contents.projects.len(), 1);
        assert_eq!(contents.projects[0].folder, None);
        for broken in ["", "{", "[]", r#"{"format":1,"projects":[]}"#] {
            write(broken);
            let contents = contents_of(&zip).unwrap();
            assert!(contents.arrangement.is_none(), "{broken}");
            assert_eq!(contents.projects.len(), 2, "{broken}");
        }
    }

    #[test]
    fn a_project_that_fails_to_import_leaves_the_others_alone() {
        let _fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let zip = out.path().join("mixed.zip");
        let mut writer = zip::ZipWriter::new(std::fs::File::create(&zip).unwrap());
        for (name, text) in [
            ("Good/main.tex", ARTICLE),
            ("Empty/logo.png", "png"),
            ("Last/main.tex", ARTICLE),
        ] {
            write_entry(&mut writer, name, text.as_bytes()).unwrap();
        }
        finish(writer).unwrap();
        let live = Mutex::new(Vec::new());
        let chosen = ["Good", "Empty", "Last"].map(String::from);
        let outcome =
            import_projects(&zip, &chosen, &|step| live.lock().unwrap().push(step)).unwrap();
        assert!(matches!(outcome[0], ImportStep::Done { .. }));
        assert!(matches!(outcome[1], ImportStep::Failed { .. }));
        assert!(matches!(outcome[2], ImportStep::Done { .. }));
        assert_eq!(live.into_inner().unwrap().len(), 6);
    }

    fn write_zip(path: &Path, files: &[(&str, &[u8])]) {
        let mut writer = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        for (name, contents) in files {
            write_entry(&mut writer, name, contents).unwrap();
        }
        finish(writer).unwrap();
    }

    #[test]
    fn a_project_that_is_locked_or_half_restored_is_left_out() {
        let _fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let zip = out.path().join("Work.zip");
        let (kept, _) = project("Kept", &[("main.tex", ARTICLE)]);
        let (restoring, dir) = project("Restoring", &[("main.tex", ARTICLE)]);
        std::fs::create_dir_all(dir.join(LIBRARY_STATE_DIR)).unwrap();
        std::fs::write(
            dir.join(LIBRARY_STATE_DIR)
                .join(crate::worktree_lock::RESTORE_PENDING_FILE),
            "",
        )
        .unwrap();
        let arranged = plan(
            vec![],
            &[(&restoring, "Restoring", None), (&kept, "Kept", None)],
        );
        assert_eq!(
            export(&zip, &arranged).unwrap(),
            ExportedLibrary {
                exported: 1,
                skipped: 1
            }
        );
        assert_eq!(contents_of(&zip).unwrap().projects[0].name, "Kept");
    }

    #[test]
    fn an_export_without_projects_writes_no_file() {
        let _fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let zip = out.path().join("Empty.zip");
        let error = export(&zip, &plan(vec![folder("Thesis", None)], &[])).unwrap_err();
        assert!(error.contains("export.nothing_to_export"), "{error}");
        assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 0);
    }

    #[test]
    fn everything_an_export_writes_can_be_read_again() {
        let _fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let zip = out.path().join("Work.zip");
        let deep = format!("{}/data.csv", vec!["d"; 40].join("/"));
        let (junk, junk_dir) =
            project("__MACOSX", &[("main.tex", ARTICLE), (deep.as_str(), "1,2")]);
        std::fs::write(junk_dir.join("Thumbs.db"), "junk").unwrap();
        let arranged = plan(
            vec![folder("Thumbs.db", None)],
            &[(&junk, "__MACOSX", Some(0))],
        );
        assert_eq!(export(&zip, &arranged).unwrap().exported, 1);
        let archive = zip::ZipArchive::new(std::fs::File::open(&zip).unwrap()).unwrap();
        assert!(archive
            .file_names()
            .flatten()
            .all(|name| !name.ends_with("Thumbs.db")));

        let path = &contents_of(&zip).unwrap().projects[0].path;
        assert_eq!(path, "Thumbs.db_/__MACOSX_");
        let made = crate::paths::project_dir(&import(&zip, &[path])[0].0).unwrap();
        assert_eq!(std::fs::read_to_string(made.join(&deep)).unwrap(), "1,2");
    }

    #[test]
    fn a_list_only_brings_colors_and_names_the_app_can_show() {
        let _fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let zip = out.path().join("in.zip");
        let list = serde_json::json!({
            "format": 1, "kind": "folder", "name": "Root", "color": "url(https://oleafly.edu/x)",
            "folders": [{ "name": "A" }, { "name": "B", "color": "#A1B2C3" }, { "name": "C", "color": "red" }],
            "projects": [{ "path": "One", "name": "x".repeat(5000) }]
        })
        .to_string();
        write_zip(
            &zip,
            &[
                ("One/main.tex", ARTICLE.as_bytes()),
                ("One/project.json", br#"{"main_doc":"main.tex"}"#),
                (LIST_FILE, list.as_bytes()),
            ],
        );
        let contents = contents_of(&zip).unwrap();
        let arrangement = contents.arrangement.unwrap();
        let fallback = crate::library_layout::folder_color("");
        assert_eq!(arrangement.color, fallback);
        assert_eq!(
            arrangement
                .folders
                .iter()
                .map(|folder| folder.color.as_str())
                .collect::<Vec<_>>(),
            [fallback.as_str(), "#a1b2c3", fallback.as_str()]
        );
        assert_eq!(contents.projects[0].name.chars().count(), 200);
    }

    #[test]
    fn a_workspace_zipped_again_on_a_mac_keeps_every_project() {
        let _fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let zip = out.path().join("again.zip");
        let list =
            "{\"format\":1,\"projects\":[{\"path\":\"Th\u{e8}se\",\"name\":\"Th\u{e8}se\"}]}";
        write_zip(
            &zip,
            &[
                ("The\u{300}se/main.tex", ARTICLE.as_bytes()),
                ("The\u{300}se/project.json", br#"{"main_doc":"main.tex"}"#),
                (
                    "The\u{300}se/.oleafly/pdf-annotations.json",
                    annotations("one").as_bytes(),
                ),
                (LIST_FILE, list.as_bytes()),
            ],
        );
        let contents = contents_of(&zip).unwrap();
        assert!(contents.arrangement.is_some());
        let made = import(&zip, &[contents.projects[0].path.as_str()]);
        assert_eq!(comments(&made[0].0).as_deref(), Some("one"));
    }

    #[test]
    fn a_project_from_a_list_never_takes_its_main_document_from_outside() {
        let _fixture = LinkedFixture::new();
        let out = tempfile::tempdir().unwrap();
        let zip = out.path().join("in.zip");
        std::fs::write(out.path().join("secret.tex"), ARTICLE).unwrap();
        let outside = out.path().join("secret.tex");
        let manifest = serde_json::json!({ "main_doc": outside }).to_string();
        write_zip(
            &zip,
            &[
                ("One/project.json", manifest.as_bytes()),
                ("Two/project.json", br#"{"main_doc":"../One/main.tex"}"#),
                ("Two/main.tex", ARTICLE.as_bytes()),
                (
                    LIST_FILE,
                    br#"{"format":1,"projects":[{"path":"One"},{"path":"Two"}]}"#,
                ),
            ],
        );
        let chosen = ["One", "Two"].map(String::from);
        let steps = import_projects(&zip, &chosen, &|_| {}).unwrap();
        assert!(
            matches!(&steps[0], ImportStep::Failed { error, .. } if error.contains("import_no_main")),
            "{steps:?}"
        );
        let ImportStep::Done { project_id, .. } = &steps[1] else {
            panic!("{steps:?}");
        };
        let meta = crate::project::read_meta(project_id).unwrap();
        assert_eq!(meta.main_doc, "main.tex");
    }

    #[test]
    fn names_stay_apart_on_disks_that_ignore_case() {
        let mut names = TakenNames::default();
        let taken = [
            "Stra\u{df}e",
            "STRASSE",
            "Notes",
            "notes 2",
            "NOTES",
            "notes",
            "aux",
            "a/b: c?",
            "..",
            "x.",
        ]
        .map(|name| names.take("", name));
        assert_eq!(
            taken,
            [
                "Stra\u{df}e",
                "STRASSE 2",
                "Notes",
                "notes 2",
                "NOTES 3",
                "notes 4",
                "aux_",
                "a b c",
                "Untitled",
                "x"
            ]
        );
        assert_eq!(names.take("Notes", "notes"), "Notes/notes");
    }
}
