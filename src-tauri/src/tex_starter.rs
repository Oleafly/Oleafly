use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use oleafly_core::atomic::{persist_with_retry, rename_tree_with_retry, write_atomic};
use oleafly_core::engine_spec::{shipped_bundle_urls, tectonic_cache_name};

#[cfg(test)]
mod tests;

const PACK: &str = "resources/tex-starter/tex-starter.tar.zst";
const MARKER: &str = "oleafly-starter";

static PACK_PATH: OnceLock<PathBuf> = OnceLock::new();

pub fn locate(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Ok(path) = app
        .path()
        .resolve(PACK, tauri::path::BaseDirectory::Resource)
    {
        let _ = PACK_PATH.set(path);
    }
}

pub fn seed(bundles: &Path) -> io::Result<()> {
    match PACK_PATH.get().filter(|path| path.is_file()) {
        Some(pack) => unpack(pack, bundles, &shipped_bundle_urls()),
        None => Ok(()),
    }
}

fn unpack(pack: &Path, bundles: &Path, urls: &[String]) -> io::Result<()> {
    let data = bundles.join("data");
    let marker = data.join(MARKER);
    let size = fs::metadata(pack)?.len().to_string();
    if fs::read_to_string(&marker).is_ok_and(|seen| seen == size) {
        return Ok(());
    }
    fs::create_dir_all(&data)?;
    let staging = tempfile::Builder::new()
        .prefix(".oleafly-starter-")
        .tempdir_in(bundles)?;
    let mut archive = tar::Archive::new(zstd::stream::read::Decoder::new(fs::File::open(pack)?)?);
    archive.set_preserve_mtime(false);
    archive.unpack(staging.path())?;
    io::copy(&mut archive.into_inner(), &mut io::sink())?;

    let digest = fs::read_to_string(staging.path().join("SHA256SUM"))?;
    let digest = digest.trim();
    add_missing_files(&staging.path().join("files"), &data.join(digest))?;
    move_if_missing(
        &staging.path().join("index"),
        &data.join(format!("{digest}.index")),
    )?;
    name_bundle(&bundles.join("hashes"), digest, urls)?;
    write_atomic(&marker, size.as_bytes())
}

fn add_missing_files(from: &Path, to: &Path) -> io::Result<()> {
    if !to.exists() && rename_tree_with_retry(from, to).is_ok() {
        return Ok(());
    }
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        move_if_missing(&entry.path(), &to.join(entry.file_name()))?;
    }
    Ok(())
}

fn move_if_missing(from: &Path, to: &Path) -> io::Result<()> {
    if to.exists() {
        return Ok(());
    }
    persist_with_retry(|| fs::rename(from, to))
}

fn name_bundle(hashes: &Path, digest: &str, urls: &[String]) -> io::Result<()> {
    fs::create_dir_all(hashes)?;
    let checked = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs());
    for url in urls {
        let hash = hashes.join(tectonic_cache_name(url));
        if !hash.exists() {
            write_atomic(&hash.with_extension("lock"), checked.to_string().as_bytes())?;
            write_atomic(&hash, digest.as_bytes())?;
        }
    }
    Ok(())
}
