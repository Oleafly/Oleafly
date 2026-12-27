use oleafly_core::typst_toolchain::TYPST_FONT_PACKS_DIR;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use crate::template_packs::{checksum_matches, install_lock, DownloadProgress};

const FONT_CATALOG: &str = include_str!("../../../src-tauri/resources/font-packs.json");
const FONTS_DIR: &str = "fonts";
const FONT_PACK_STAGING_DIR: &str = ".font-pack-staging";
const FONT_FALLBACKS: &str = include_str!("../../../src-tauri/resources/font-pack-fallbacks.json");
const FONT_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const FONT_STALL_TIMEOUT: Duration = Duration::from_secs(30);
const FONT_SOURCE_ROUNDS: u32 = 2;
const FONT_RETRY_DELAY: Duration = Duration::from_secs(1);

#[derive(Deserialize, Serialize, Clone, Default)]
pub struct AssetLicense {
    #[serde(default)]
    pub spdx: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub url: String,
}

#[derive(Deserialize, Clone)]
pub struct AssetFile {
    pub name: String,
    pub url: String,
    #[serde(default)]
    pub sha256: Option<String>,
}

#[derive(Deserialize, Clone)]
pub struct FontPack {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub approx_bytes: u64,
    #[serde(default)]
    pub license: Option<AssetLicense>,
    pub files: Vec<AssetFile>,
    #[serde(default)]
    pub typst: bool,
    #[serde(default)]
    pub families: Vec<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum FontPackError {
    Download { file: String, detail: String },
    Save { file: String, detail: String },
}

type FontFallbacks = HashMap<String, HashMap<String, String>>;

enum FontFetchFailure {
    Source(String),
    Local(String),
}

fn font_fallbacks() -> &'static FontFallbacks {
    static FALLBACKS: OnceLock<FontFallbacks> = OnceLock::new();
    FALLBACKS.get_or_init(|| serde_json::from_str(FONT_FALLBACKS).unwrap_or_default())
}

fn file_sources<'a>(pack_id: &str, file: &'a AssetFile) -> Vec<&'a str> {
    let mut sources = vec![file.url.as_str()];
    if let Some(fallback) = font_fallbacks()
        .get(pack_id)
        .and_then(|files| files.get(&file.name))
    {
        sources.push(fallback.as_str());
    }
    sources
}

fn font_client() -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .connect_timeout(FONT_CONNECT_TIMEOUT)
        .read_timeout(FONT_STALL_TIMEOUT)
        .user_agent("Oleafly-fonts")
        .build()
}

fn verified_file(path: &Path, expected: Option<&str>) -> bool {
    if !holds_bytes(path) {
        return false;
    }
    let Some(expected) = expected else {
        return true;
    };
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut digest = Sha256::new();
    std::io::copy(&mut file, &mut digest).is_ok()
        && checksum_matches(Some(expected), &digest.finalize())
}

async fn file_is_complete(path: PathBuf, expected: Option<String>) -> bool {
    tokio::task::spawn_blocking(move || verified_file(&path, expected.as_deref()))
        .await
        .unwrap_or(false)
}

async fn pack_is_whole(pack: &FontPack, dir: &Path) -> bool {
    for file in &pack.files {
        if !file_is_complete(dir.join(&file.name), file.sha256.clone()).await {
            return false;
        }
    }
    !pack.files.is_empty()
}

fn prepare_staging(staging: &Path, names: &[String]) -> std::io::Result<()> {
    std::fs::create_dir_all(staging)?;
    for entry in std::fs::read_dir(staging)? {
        let entry = entry?;
        let listed = entry
            .file_name()
            .to_str()
            .is_some_and(|name| names.iter().any(|listed| listed == name));
        if !listed {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    Ok(())
}

async fn reuse_installed_file(installed: PathBuf, staged: PathBuf, file: &AssetFile) -> bool {
    if !file_is_complete(installed.clone(), file.sha256.clone()).await {
        return false;
    }
    tokio::task::spawn_blocking(move || {
        let _ = std::fs::remove_file(&staged);
        std::fs::hard_link(&installed, &staged).is_ok()
            || std::fs::copy(&installed, &staged).is_ok()
    })
    .await
    .unwrap_or(false)
}

async fn fetch_source(
    client: &reqwest::Client,
    url: &str,
    expected: Option<&str>,
    part: &Path,
    progress: &mut impl FnMut(u64, Option<u64>),
) -> Result<(), FontFetchFailure> {
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt as _;

    let source = |error: reqwest::Error| FontFetchFailure::Source(error.to_string());
    let local = |error: std::io::Error| FontFetchFailure::Local(error.to_string());
    let response = client
        .get(url)
        .send()
        .await
        .map_err(source)?
        .error_for_status()
        .map_err(source)?;
    let file_total = response.content_length();
    let mut out = tokio::fs::File::create(part).await.map_err(local)?;
    let mut stream = response.bytes_stream();
    let mut received: u64 = 0;
    let mut digest = Sha256::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(source)?;
        received += chunk.len() as u64;
        digest.update(&chunk);
        out.write_all(&chunk).await.map_err(local)?;
        progress(received, file_total);
    }
    out.flush().await.map_err(local)?;
    if let Some(total) = file_total.filter(|total| *total != received) {
        return Err(FontFetchFailure::Source(format!(
            "received {received} of {total} bytes"
        )));
    }
    if !checksum_matches(expected, &digest.finalize()) {
        return Err(FontFetchFailure::Source(
            "the file did not match its checksum".to_owned(),
        ));
    }
    Ok(())
}

fn save_error(file: &str, detail: impl ToString) -> FontPackError {
    FontPackError::Save {
        file: file.to_owned(),
        detail: detail.to_string(),
    }
}

async fn fetch_pack_file(
    client: &reqwest::Client,
    name: &str,
    expected: Option<&str>,
    sources: &[&str],
    dest: &Path,
    progress: &mut impl FnMut(u64, Option<u64>),
) -> Result<(), FontPackError> {
    let part = dest.with_file_name(format!("{name}.part"));
    let mut last_failure = String::new();
    for round in 0..FONT_SOURCE_ROUNDS {
        if round > 0 {
            tokio::time::sleep(FONT_RETRY_DELAY).await;
        }
        for source in sources {
            match fetch_source(client, source, expected, &part, progress).await {
                Ok(()) => {
                    let (from, to) = (part, dest.to_owned());
                    return tokio::task::spawn_blocking(move || {
                        oleafly_core::atomic::persist_with_retry(|| std::fs::rename(&from, &to))
                    })
                    .await
                    .map_err(|error| save_error(name, error))?
                    .map_err(|error| save_error(name, error));
                }
                Err(failure) => {
                    let _ = tokio::fs::remove_file(&part).await;
                    match failure {
                        FontFetchFailure::Local(detail) => {
                            return Err(save_error(name, detail));
                        }
                        FontFetchFailure::Source(detail) => last_failure = detail,
                    }
                }
            }
        }
    }
    Err(FontPackError::Download {
        file: name.to_owned(),
        detail: last_failure,
    })
}

fn publish_pack(staging: &Path, dir: &Path) -> std::io::Result<()> {
    if let Some(parent) = dir.parent() {
        std::fs::create_dir_all(parent)?;
    }
    oleafly_core::atomic::retry_tree_operation(|| match std::fs::remove_dir_all(dir) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    })?;
    oleafly_core::atomic::rename_tree_with_retry(staging, dir)
}

async fn install_pack_files(
    client: &reqwest::Client,
    pack: &FontPack,
    dir: &Path,
    staging: &Path,
    mut report: impl FnMut(DownloadProgress),
) -> Result<(), FontPackError> {
    if pack_is_whole(pack, dir).await {
        return Ok(());
    }
    let names: Vec<String> = pack.files.iter().map(|file| file.name.clone()).collect();
    let prepared = staging.to_owned();
    tokio::task::spawn_blocking(move || prepare_staging(&prepared, &names))
        .await
        .map_err(|error| save_error(&pack.label, error))?
        .map_err(|error| save_error(&pack.label, error))?;
    let total = pack.files.len();
    for (position, file) in pack.files.iter().enumerate() {
        let staged = staging.join(&file.name);
        if file_is_complete(staged.clone(), file.sha256.clone()).await
            || reuse_installed_file(dir.join(&file.name), staged.clone(), file).await
        {
            continue;
        }
        let mut progress = |received, file_total| {
            report(DownloadProgress {
                file: file.name.clone(),
                done: position + 1,
                total,
                received,
                file_total,
            });
        };
        let sources = match file.sha256 {
            Some(_) => oleafly_core::download_sources::arrange(&file_sources(&pack.id, file)),
            None => file_sources(&pack.id, file)
                .into_iter()
                .map(str::to_owned)
                .collect(),
        };
        fetch_pack_file(
            client,
            &file.name,
            file.sha256.as_deref(),
            &sources.iter().map(String::as_str).collect::<Vec<_>>(),
            &staged,
            &mut progress,
        )
        .await?;
    }
    let (from, to) = (staging.to_owned(), dir.to_owned());
    tokio::task::spawn_blocking(move || publish_pack(&from, &to))
        .await
        .map_err(|error| save_error(&pack.label, error))?
        .map_err(|error| save_error(&pack.label, error))
}

fn holds_bytes(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() > 0)
}

pub fn catalog() -> &'static [FontPack] {
    static CATALOG: OnceLock<Vec<FontPack>> = OnceLock::new();
    CATALOG.get_or_init(|| serde_json::from_str(FONT_CATALOG).unwrap_or_default())
}

pub fn known_packs(ids: &[String]) -> Vec<&'static FontPack> {
    ids.iter()
        .filter_map(|id| catalog().iter().find(|pack| &pack.id == id))
        .collect()
}

pub fn pack_dir(assets: &Path, pack: &FontPack) -> PathBuf {
    let cache = if pack.typst {
        TYPST_FONT_PACKS_DIR
    } else {
        FONTS_DIR
    };
    assets.join(cache).join(&pack.id)
}

pub fn pack_installed(assets: &Path, pack: &FontPack) -> bool {
    let dir = pack_dir(assets, pack);
    !pack.files.is_empty()
        && pack
            .files
            .iter()
            .all(|file| holds_bytes(&dir.join(&file.name)))
}

pub async fn install_font_pack(
    assets: &Path,
    pack: &FontPack,
    report: impl FnMut(DownloadProgress),
) -> Result<(), FontPackError> {
    let staging = assets.join(FONT_PACK_STAGING_DIR);
    let _one_pack_at_a_time = install_lock(&staging)
        .await
        .map_err(|error| save_error(&pack.label, error))?;
    let client = font_client().map_err(|error| FontPackError::Download {
        file: pack.label.clone(),
        detail: error.to_string(),
    })?;
    install_pack_files(
        &client,
        pack,
        &pack_dir(assets, pack),
        &staging.join(&pack.id),
        report,
    )
    .await
}

pub fn copy_into_project(
    assets: &Path,
    pack: &FontPack,
    project: &Path,
) -> Result<(), FontPackError> {
    let source = pack_dir(assets, pack);
    let fonts = project.join(FONTS_DIR);
    std::fs::create_dir_all(&fonts).map_err(|error| save_error(FONTS_DIR, error))?;
    for file in &pack.files {
        std::fs::copy(source.join(&file.name), fonts.join(&file.name))
            .map_err(|error| save_error(&file.name, error))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests;
