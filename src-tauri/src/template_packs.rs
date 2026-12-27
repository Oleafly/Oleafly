use std::path::PathBuf;
use tauri::{AppHandle, Manager, Runtime};

pub(crate) use oleafly_downloads::template_packs::*;

use crate::paths;

fn bundled_catalog_path(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(p) = app.path().resolve(
        "resources/template-packs.json",
        tauri::path::BaseDirectory::Resource,
    ) {
        if p.is_file() {
            return Some(p);
        }
    }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("template-packs.json");
    dev.is_file().then_some(dev)
}

pub(crate) fn catalog(app: &AppHandle) -> Result<Vec<CatalogPack>, String> {
    let root = paths::templates_data_root().ok();
    catalog_from(
        root.as_deref(),
        bundled_catalog_path(app).as_deref(),
        &packs_base_url(),
    )
}

pub(crate) fn pack_install_dir(id: &str) -> Result<PathBuf, String> {
    pack_install_dir_in(&paths::templates_data_root()?, id)
}

#[tauri::command]
pub async fn list_template_packs(app: AppHandle) -> Result<Vec<PackInfo>, String> {
    blocking(move || {
        let packs = catalog(&app)?;
        let root = paths::templates_data_root()?.join("packs");
        Ok(packs
            .iter()
            .map(|pack| pack_info(pack, &root.join(&pack.id)))
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn refresh_pack_catalog(force: Option<bool>) -> Result<bool, String> {
    let root = paths::templates_data_root()?;
    refresh_catalog(&root, force.unwrap_or(false)).await
}

async fn find_pack(app: &AppHandle, id: &str) -> Result<CatalogPack, String> {
    let app = app.clone();
    let id = id.to_string();
    blocking(move || find_pack_in(catalog(&app)?, &id)).await
}

async fn pack_templates(pack: &CatalogPack, force: bool) -> Result<Vec<PackTemplate>, String> {
    pack_templates_in(&paths::templates_data_root()?, pack, force).await
}

#[tauri::command]
pub async fn pack_index(
    app: AppHandle,
    pack_id: String,
    force: Option<bool>,
) -> Result<PackIndexInfo, String> {
    let pack = find_pack(&app, &pack_id).await?;
    let templates = pack_templates(&pack, force.unwrap_or(false)).await?;
    let dir = pack_install_dir(&pack.id)?;
    let version = match pack.source {
        PackSource::Index(_) => 2,
        PackSource::Files(_) => 1,
    };
    blocking(move || {
        Ok(PackIndexInfo {
            pack_id: pack.id,
            version,
            templates: mark_installed(&dir, templates),
        })
    })
    .await
}

async fn install_templates<R: Runtime>(
    app: &AppHandle<R>,
    pack: &CatalogPack,
    templates: Vec<PackTemplate>,
) -> Result<(), String> {
    use tauri::Emitter;
    let emit = |progress: DownloadProgress| {
        let _ = app.emit(
            "asset-progress",
            crate::assets::AssetProgress::of(&pack.id, &pack.label, progress),
        );
    };
    let requested = templates.len();
    let unusable =
        install_templates_in(&paths::templates_data_root()?, pack, templates, &emit).await?;
    for reason in &unusable {
        let _ = crate::project::append_app_log(format!(
            "a template in the {} pack can't be used: {reason}",
            pack.id
        ));
    }
    match unusable.into_iter().next() {
        Some(reason) if requested == 1 => Err(reason),
        _ => Ok(()),
    }
}

#[tauri::command]
pub async fn install_template_pack(app: AppHandle, id: String) -> Result<(), String> {
    let pack = find_pack(&app, &id).await?;
    let templates = pack_templates(&pack, false).await?;
    install_templates(&app, &pack, templates).await
}

#[tauri::command]
pub async fn install_pack_template(
    app: AppHandle,
    pack_id: String,
    template_id: String,
) -> Result<(), String> {
    if !is_valid_id(&template_id) {
        return Err(format!("illegal template id: {template_id}"));
    }
    let pack = find_pack(&app, &pack_id).await?;
    let templates: Vec<PackTemplate> = pack_templates(&pack, false)
        .await?
        .into_iter()
        .filter(|template| template.info.id == template_id)
        .collect();
    if templates.is_empty() {
        return Err(format!("unknown template: {template_id}"));
    }
    install_templates(&app, &pack, templates).await
}

#[tauri::command]
pub fn remove_template_pack(id: String) -> Result<(), String> {
    let dir = pack_install_dir(&id)?;
    if dir.is_dir() {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_download_that_cannot_be_used_is_reported_and_logged() {
        let _env_guard = paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let pack = CatalogPack {
            id: "university-pl".into(),
            label: "Poland".into(),
            description: String::new(),
            category: String::new(),
            group: "university".into(),
            count: 2,
            bytes: 0,
            license_summary: String::new(),
            covers: Vec::new(),
            institutions: Vec::new(),
            source: PackSource::Files(Vec::new()),
        };
        let template = |id: &str| PackTemplate {
            info: PackTemplateInfo {
                id: id.into(),
                name: id.into(),
                description: String::new(),
                category: String::new(),
                engine: String::new(),
                license: PackTemplateLicense {
                    spdx: None,
                    label: String::new(),
                },
                credit: None,
                thumb_url: None,
                preview_url: None,
                kind: None,
                languages: Vec::new(),
                country: None,
                institution: None,
                bytes: 0,
                file_count: 0,
                installed: false,
            },
            files: Vec::new(),
        };
        let app = tauri::test::mock_app();
        let install = |templates| {
            tauri::async_runtime::block_on(install_templates(app.handle(), &pack, templates))
        };

        let reason = install(vec![template("one")]).unwrap_err();
        let log = crate::project::read_app_log(64 * 1024).unwrap();
        assert!(
            log.contains("university-pl") && log.contains(&reason),
            "{reason} in {log}"
        );
        assert_eq!(install(vec![template("one"), template("two")]), Ok(()));
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }
}
