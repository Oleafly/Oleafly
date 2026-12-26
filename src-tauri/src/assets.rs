use oleafly_downloads::font_packs::{
    catalog, copy_into_project, install_font_pack, known_packs, pack_dir, pack_installed,
    AssetLicense, FontPack, FontPackError,
};
use oleafly_downloads::template_packs::DownloadProgress;
use serde::Serialize;
use std::path::Path;
use tauri::{AppHandle, Runtime};

use crate::app_error::AppError;
use crate::paths;
use crate::templates::TemplateManifest;

#[derive(Serialize)]
pub struct ComponentInfo {
    pub id: String,
    pub label: String,
    pub description: String,
    pub approx_bytes: u64,
    pub license: Option<AssetLicense>,
    pub installed: bool,
    pub kind: String,
    pub families: Vec<String>,
}

#[derive(Serialize)]
pub struct Prerequisite {
    pub id: String,
    pub label: String,
    pub approx_bytes: u64,
    pub installed: bool,
}

#[derive(Serialize, Clone)]
pub(crate) struct AssetProgress {
    pub(crate) component: String,
    pub(crate) label: String,
    pub(crate) file: String,
    pub(crate) index: usize,
    pub(crate) total: usize,
    pub(crate) received: u64,
    pub(crate) file_total: Option<u64>,
}

impl AssetProgress {
    pub(crate) fn of(component: &str, label: &str, progress: DownloadProgress) -> Self {
        Self {
            component: component.to_owned(),
            label: label.to_owned(),
            file: progress.file,
            index: progress.done,
            total: progress.total,
            received: progress.received,
            file_total: progress.file_total,
        }
    }
}

fn find_pack(id: &str) -> Result<&'static FontPack, String> {
    catalog()
        .iter()
        .find(|pack| pack.id == id)
        .ok_or_else(|| format!("unknown font pack: {id}"))
}

fn font_error(error: FontPackError) -> String {
    let (code, file, detail) = match error {
        FontPackError::Download { file, detail } => ("font_pack.download_failed", file, detail),
        FontPackError::Save { file, detail } => ("font_pack.save_failed", file, detail),
    };
    AppError::new(code)
        .param("file", file)
        .detail(detail)
        .into()
}

pub fn fonts_ready(font_ids: &[String]) -> bool {
    let packs = known_packs(font_ids);
    packs.is_empty()
        || paths::assets_root()
            .is_ok_and(|assets| packs.iter().all(|pack| pack_installed(&assets, pack)))
}

async fn download_pack<R: Runtime>(app: &AppHandle<R>, pack: &FontPack) -> Result<(), String> {
    use tauri::Emitter;
    install_font_pack(&paths::assets_root()?, pack, |progress| {
        let _ = app.emit(
            "asset-progress",
            AssetProgress::of(&pack.id, &pack.label, progress),
        );
    })
    .await
    .map_err(font_error)
}

fn is_simple_filename(name: &str) -> bool {
    !name.is_empty()
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
        && Path::new(name)
            .file_name()
            .map(|f| f == name)
            .unwrap_or(false)
}

#[tauri::command]
pub fn list_font_components() -> Result<Vec<ComponentInfo>, String> {
    let assets = paths::assets_root()?;
    Ok(catalog()
        .iter()
        .map(|pack| ComponentInfo {
            kind: if pack.typst { "typst-font" } else { "font" }.to_string(),
            id: pack.id.clone(),
            label: pack.label.clone(),
            description: pack.description.clone(),
            approx_bytes: pack.approx_bytes,
            license: pack.license.clone(),
            installed: pack_installed(&assets, pack),
            families: pack.families.clone(),
        })
        .collect())
}

#[tauri::command]
pub async fn install_font_component<R: Runtime>(
    app: AppHandle<R>,
    id: String,
) -> Result<(), String> {
    download_pack(&app, find_pack(&id)?).await
}

#[tauri::command]
pub fn remove_font_component(id: String) -> Result<(), String> {
    let dir = pack_dir(&paths::assets_root()?, find_pack(&id)?);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

async fn download_missing_packs<R: Runtime>(
    app: &AppHandle<R>,
    packs: Vec<&'static FontPack>,
) -> Result<(), String> {
    let assets = paths::assets_root()?;
    for pack in packs {
        if !pack_installed(&assets, pack) {
            download_pack(app, pack).await?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn download_all_fonts<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    download_missing_packs(&app, catalog().iter().filter(|pack| !pack.typst).collect()).await
}

fn template_font_packs<R: Runtime>(
    app: &AppHandle<R>,
    template_id: &str,
) -> Result<Vec<&'static FontPack>, String> {
    let dir = crate::templates::template_dir(app, template_id)?;
    let manifest = crate::templates::read_manifest(&dir)?;
    Ok(known_packs(&manifest.requires.fonts))
}

#[tauri::command]
pub fn template_prerequisites<R: Runtime>(
    app: AppHandle<R>,
    template_id: String,
) -> Result<Vec<Prerequisite>, String> {
    let assets = paths::assets_root()?;
    Ok(template_font_packs(&app, &template_id)?
        .into_iter()
        .map(|pack| Prerequisite {
            id: pack.id.clone(),
            label: pack.label.clone(),
            approx_bytes: pack.approx_bytes,
            installed: pack_installed(&assets, pack),
        })
        .collect())
}

#[tauri::command]
pub async fn ensure_template_assets<R: Runtime>(
    app: AppHandle<R>,
    template_id: String,
) -> Result<(), String> {
    download_missing_packs(&app, template_font_packs(&app, &template_id)?).await
}

pub fn stage_template_fonts(manifest: &TemplateManifest, project_dir: &Path) -> Result<(), String> {
    let assets = paths::assets_root()?;
    for pack in known_packs(&manifest.requires.fonts) {
        if !pack_installed(&assets, pack) {
            return Err(format!(
                "Font pack '{}' is not installed. Download it first.",
                pack.id
            ));
        }
        copy_into_project(&assets, pack, project_dir).map_err(font_error)?;
    }
    Ok(())
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct AddedFontPack {
    pub family: String,
    pub copied: Vec<String>,
    pub fontspec: Option<String>,
}

const FONTSPEC_STYLES: [(&str, &str); 4] = [
    ("UprightFont", "-Regular"),
    ("BoldFont", "-Bold"),
    ("ItalicFont", "-Italic"),
    ("BoldItalicFont", "-BoldItalic"),
];

fn is_font_file(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .is_some_and(|extension| {
            ["ttf", "otf", "ttc"]
                .iter()
                .any(|font| extension.eq_ignore_ascii_case(font))
        })
}

// fontspec inputs `<family without spaces>.fontspec` when it exists, so this file
// lets `\setmainfont{PT Serif}` find the copies in fonts/ with no options.
fn fontspec_shim(family: &str, files: &[&str]) -> Option<String> {
    let mut extension = None;
    let mut styles = Vec::new();
    for (key, suffix) in FONTSPEC_STYLES {
        let (stem, found) = files.iter().find_map(|name| {
            let path = Path::new(name);
            let stem = path.file_stem()?.to_str()?;
            let found = path.extension()?.to_str()?;
            stem.ends_with(suffix).then_some((stem, found))
        })?;
        if extension.is_some_and(|known| known != found) {
            return None;
        }
        extension = Some(found);
        styles.push(format!("  {key}={stem}"));
    }
    Some(format!(
        "% Added by Oleafly so \\setmainfont{{{family}}} finds the font files in fonts/.\n\
         \\defaultfontfeatures[{family}]{{\n  Path=./fonts/,\n  Extension=.{},\n{}\n}}\n",
        extension?,
        styles.join(",\n")
    ))
}

struct PackFiles {
    family: String,
    files: Vec<(String, Vec<u8>)>,
}

// The project files one pack becomes: its fonts under fonts/, its licence renamed
// so packs don't clash, and for LaTeX the .fontspec file at the root.
fn pack_project_files(pack: &FontPack, source: &Path, latex: bool) -> Result<PackFiles, String> {
    let [family] = pack.families.as_slice() else {
        return Err(format!("font pack '{}' does not name one family", pack.id));
    };
    if family
        .chars()
        .any(|c| matches!(c, '{' | '}' | '\\' | '%') || c.is_control())
    {
        return Err(format!("illegal font family name: {family}"));
    }
    let stem: String = family.chars().filter(|c| !c.is_whitespace()).collect();
    let mut files = Vec::new();
    let mut font_files = Vec::new();
    for file in &pack.files {
        if !is_simple_filename(&file.name) {
            return Err(format!("illegal font file name: {}", file.name));
        }
        let name = if is_font_file(&file.name) {
            font_files.push(file.name.as_str());
            file.name.clone()
        } else {
            format!("{stem}-{}", file.name)
        };
        let bytes = std::fs::read(source.join(&file.name))
            .map_err(|e| format!("failed to read {}: {e}", file.name))?;
        files.push((format!("fonts/{name}"), bytes));
    }
    let shim_name = format!("{stem}.fontspec");
    if latex && is_simple_filename(&shim_name) {
        if let Some(text) = fontspec_shim(family, &font_files) {
            files.push((shim_name, text.into_bytes()));
        }
    }
    Ok(PackFiles {
        family: family.clone(),
        files,
    })
}

// On a case-insensitive disk an existing Fonts/ would take the files while the
// .fontspec file names fonts/, which breaks the project on Linux.
fn fonts_folder_case_variant(root: &Path) -> Option<String> {
    std::fs::read_dir(root)
        .ok()?
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .find(|name| name != "fonts" && name.eq_ignore_ascii_case("fonts"))
}

fn is_latex_project(project_id: &str) -> Result<bool, String> {
    use crate::document_engine::DocumentEngineId;
    let meta = crate::project::read_meta(project_id)?;
    Ok(
        crate::document_engine::engine_for(&meta.engine, &meta.main_doc).is_ok_and(|engine| {
            matches!(
                engine.id(),
                DocumentEngineId::Latex | DocumentEngineId::Latexmk
            )
        }),
    )
}

#[tauri::command]
pub async fn add_font_pack_to_project(
    project_id: String,
    id: String,
) -> Result<AddedFontPack, String> {
    crate::collab::settings::refuse_server_viewer(&project_id)?;
    let pack = find_pack(&id)?;
    if pack.typst {
        return Err(format!("font pack '{id}' is for Typst"));
    }
    let assets = paths::assets_root()?;
    if !pack_installed(&assets, pack) {
        return Err(format!(
            "Font pack '{id}' is not installed. Download it first."
        ));
    }
    let source = pack_dir(&assets, pack);
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::project_location::locate(&project_id)?.root;
        if let Some(name) = fonts_folder_case_variant(&root) {
            return Err(format!(
                "This project has a folder named {name}. Rename it to fonts, then try again."
            ));
        }
        let planned = pack_project_files(pack, &source, is_latex_project(&project_id)?)?;
        let written = crate::project::add_missing_project_files(&project_id, &planned.files)?;
        let (fontspec, copied): (Vec<String>, Vec<String>) = written
            .into_iter()
            .partition(|path| path.ends_with(".fontspec"));
        Ok(AddedFontPack {
            family: planned.family,
            copied,
            fontspec: fontspec.into_iter().next(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use oleafly_core::templates::is_valid_id;
    use oleafly_downloads::font_packs::AssetFile;

    #[test]
    fn catalog_parses_and_ids_are_safe() {
        let packs = catalog();
        assert!(!packs.is_empty());
        for p in packs {
            assert!(is_valid_id(&p.id), "pack id is a safe slug: {}", p.id);
            assert!(!p.files.is_empty());
            for f in &p.files {
                assert!(is_simple_filename(&f.name), "safe filename: {}", f.name);
                assert!(f.url.starts_with("https://"), "https url: {}", f.url);
            }
        }
    }

    #[test]
    fn typst_packs_name_the_families_they_provide() {
        let packs = catalog();
        assert!(packs.iter().any(|p| p.typst));
        for p in packs.iter().filter(|p| p.typst) {
            assert!(!p.families.is_empty(), "families listed: {}", p.id);
            assert!(p.id.starts_with("typst-"), "typst pack id: {}", p.id);
        }
    }

    #[test]
    fn template_packs_name_one_family_with_all_four_styles() {
        for p in catalog().iter().filter(|p| !p.typst) {
            assert_eq!(p.families.len(), 1, "one family: {}", p.id);
            let files: Vec<&str> = p
                .files
                .iter()
                .map(|f| f.name.as_str())
                .filter(|name| is_font_file(name))
                .collect();
            assert!(
                fontspec_shim(&p.families[0], &files).is_some(),
                "fontspec file for {}",
                p.id
            );
        }
    }

    fn template_pack() -> FontPack {
        let file = |name: &str| AssetFile {
            name: name.into(),
            url: format!("https://example.invalid/{name}"),
            sha256: None,
        };
        FontPack {
            id: "ptserif".into(),
            label: "PT Serif".into(),
            description: String::new(),
            approx_bytes: 0,
            license: None,
            files: vec![
                file("PTSerif-Regular.ttf"),
                file("PTSerif-Bold.ttf"),
                file("PTSerif-Italic.ttf"),
                file("PTSerif-BoldItalic.ttf"),
                file("OFL.txt"),
            ],
            typst: false,
            families: vec!["PT Serif".into()],
        }
    }

    fn installed(pack: &FontPack) -> tempfile::TempDir {
        let source = tempfile::tempdir().unwrap();
        for f in &pack.files {
            std::fs::write(source.path().join(&f.name), f.name.as_bytes()).unwrap();
        }
        source
    }

    fn planned_paths(planned: &PackFiles) -> Vec<&str> {
        planned
            .files
            .iter()
            .map(|(path, _)| path.as_str())
            .collect()
    }

    #[test]
    fn a_pack_becomes_its_fonts_a_renamed_licence_and_a_fontspec_file() {
        let pack = template_pack();
        let source = installed(&pack);
        let planned = pack_project_files(&pack, source.path(), true).unwrap();
        assert_eq!(planned.family, "PT Serif");
        assert_eq!(
            planned_paths(&planned),
            [
                "fonts/PTSerif-Regular.ttf",
                "fonts/PTSerif-Bold.ttf",
                "fonts/PTSerif-Italic.ttf",
                "fonts/PTSerif-BoldItalic.ttf",
                "fonts/PTSerif-OFL.txt",
                "PTSerif.fontspec",
            ]
        );
        assert_eq!(planned.files[4].1, b"OFL.txt");
        let shim = String::from_utf8(planned.files[5].1.clone()).unwrap();
        assert!(shim.contains("\\defaultfontfeatures[PT Serif]{"));
        for line in [
            "Path=./fonts/,",
            "Extension=.ttf,",
            "UprightFont=PTSerif-Regular,",
            "BoldFont=PTSerif-Bold,",
            "ItalicFont=PTSerif-Italic,",
            "BoldItalicFont=PTSerif-BoldItalic\n}",
        ] {
            assert!(shim.contains(line), "{line} in {shim}");
        }
    }

    #[test]
    fn a_typst_project_gets_the_fonts_without_a_fontspec_file() {
        let pack = template_pack();
        let source = installed(&pack);
        let planned = pack_project_files(&pack, source.path(), false).unwrap();
        assert!(planned_paths(&planned)
            .iter()
            .all(|path| path.starts_with("fonts/")));
    }

    #[test]
    fn a_pack_without_all_four_styles_gets_no_fontspec_file() {
        let mut pack = template_pack();
        pack.files.retain(|f| f.name != "PTSerif-BoldItalic.ttf");
        let source = installed(&pack);
        let planned = pack_project_files(&pack, source.path(), true).unwrap();
        assert!(planned_paths(&planned).contains(&"fonts/PTSerif-Regular.ttf"));
        assert!(!planned_paths(&planned).contains(&"PTSerif.fontspec"));
    }

    #[test]
    fn family_names_that_would_break_the_fontspec_file_are_refused() {
        let mut pack = template_pack();
        pack.families = vec!["PT} Serif".into()];
        let source = installed(&pack);
        assert!(pack_project_files(&pack, source.path(), true).is_err());
    }

    #[test]
    fn a_missing_pack_file_fails_before_anything_is_written() {
        let pack = template_pack();
        let source = installed(&pack);
        std::fs::remove_file(source.path().join("PTSerif-Bold.ttf")).unwrap();
        assert!(pack_project_files(&pack, source.path(), true).is_err());
    }

    #[test]
    fn a_fonts_folder_in_another_case_is_reported() {
        let project = tempfile::tempdir().unwrap();
        assert_eq!(fonts_folder_case_variant(project.path()), None);
        std::fs::create_dir(project.path().join("fonts")).unwrap();
        assert_eq!(fonts_folder_case_variant(project.path()), None);
        let other = tempfile::tempdir().unwrap();
        std::fs::create_dir(other.path().join("Fonts")).unwrap();
        assert_eq!(
            fonts_folder_case_variant(other.path()).as_deref(),
            Some("Fonts")
        );
    }

    fn put_in_cache(assets: &Path, pack: &FontPack) {
        let dir = pack_dir(assets, pack);
        std::fs::create_dir_all(&dir).unwrap();
        for file in &pack.files {
            std::fs::write(dir.join(&file.name), "font").unwrap();
        }
    }

    #[test]
    fn font_components_follow_what_is_in_the_data_folder() {
        let _env_guard = paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let lato = find_pack("lato").unwrap();
        let wanted = [String::from("lato")];
        let installed = || -> Vec<String> {
            list_font_components()
                .unwrap()
                .into_iter()
                .filter(|component| component.installed)
                .map(|component| format!("{} {}", component.kind, component.id))
                .collect()
        };

        assert_eq!(list_font_components().unwrap().len(), catalog().len());
        assert!(installed().is_empty());
        assert!(!fonts_ready(&wanted));

        put_in_cache(&paths::assets_root().unwrap(), lato);
        assert_eq!(installed(), ["font lato"]);
        assert!(fonts_ready(&wanted));
        assert!(fonts_ready(&[]));

        remove_font_component("lato".into()).unwrap();
        assert!(installed().is_empty());
        assert!(remove_font_component("no-such-pack".into()).is_err());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_template_gets_its_font_packs_from_the_data_folder() {
        let _env_guard = paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let template = data.path().join("templates/custom/cv");
        std::fs::create_dir_all(&template).unwrap();
        std::fs::write(
            template.join("template.json"),
            r#"{"id":"cv","name":"CV","requires":{"fonts":["Fandol","lato"]}}"#,
        )
        .unwrap();
        std::fs::write(template.join("main.tex"), "\\documentclass{article}").unwrap();
        let app = tauri::test::mock_app();
        let handle = app.handle();
        let needed = || -> Vec<(String, bool)> {
            template_prerequisites(handle.clone(), "cv".into())
                .unwrap()
                .into_iter()
                .map(|pack| (pack.id, pack.installed))
                .collect()
        };
        let manifest = crate::templates::read_manifest(&template).unwrap();

        assert_eq!(needed(), [("lato".to_owned(), false)]);
        let missing = stage_template_fonts(&manifest, project.path()).unwrap_err();
        assert!(missing.contains("'lato' is not installed"), "{missing}");

        let assets = paths::assets_root().unwrap();
        for pack in catalog() {
            put_in_cache(&assets, pack);
        }
        assert_eq!(needed(), [("lato".to_owned(), true)]);
        tauri::async_runtime::block_on(async {
            ensure_template_assets(handle.clone(), "cv".into())
                .await
                .unwrap();
            download_all_fonts(handle.clone()).await.unwrap();
            assert!(
                install_font_component(handle.clone(), "no-such-pack".into())
                    .await
                    .is_err()
            );
        });
        stage_template_fonts(&manifest, project.path()).unwrap();
        for file in &find_pack("lato").unwrap().files {
            assert!(project.path().join("fonts").join(&file.name).is_file());
        }
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_font_failure_reaches_the_app_with_its_code_file_and_reason() {
        let (file, detail) = (String::from("Lato.ttf"), String::from("no route"));
        let download = font_error(FontPackError::Download {
            file: file.clone(),
            detail: detail.clone(),
        });
        let save = font_error(FontPackError::Save { file, detail });
        assert!(download.contains("font_pack.download_failed"), "{download}");
        assert!(save.contains("font_pack.save_failed"), "{save}");
        for text in [download, save] {
            assert!(
                text.contains("Lato.ttf") && text.contains("no route"),
                "{text}"
            );
        }
    }

    #[test]
    fn progress_names_the_pack_and_the_file_being_fetched() {
        let progress = AssetProgress::of(
            "lato",
            "Lato",
            DownloadProgress {
                file: "Lato-Bold.ttf".into(),
                done: 2,
                total: 5,
                received: 10,
                file_total: Some(40),
            },
        );
        assert_eq!(
            serde_json::to_value(progress).unwrap(),
            serde_json::json!({
                "component": "lato", "label": "Lato", "file": "Lato-Bold.ttf",
                "index": 2, "total": 5, "received": 10, "file_total": 40,
            })
        );
    }

    #[test]
    fn filename_guard_rejects_traversal() {
        assert!(!is_simple_filename("../evil.ttf"));
        assert!(!is_simple_filename("sub/dir.ttf"));
        assert!(!is_simple_filename(""));
        assert!(is_simple_filename("Lato-Regular.ttf"));
    }
}
