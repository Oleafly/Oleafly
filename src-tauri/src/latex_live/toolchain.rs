use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock, PoisonError};

use serde::{Deserialize, Serialize};

use crate::app_error::AppError;
use crate::toolchain_download::{
    ArchiveKind, CancelToken, DownloadTimeouts, InstallPhase, InstallProgress,
    ToolchainInstallError, ToolchainInstallErrorKind, TreeInstallRequest,
};

const MANIFEST_JSON: &str = include_str!("../../resources/latex-live.json");
const INSTALL_FOLDER: &str = "texyon";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    name: String,
    version: String,
    license: String,
    source: String,
    allowed_download_hosts: Vec<String>,
    pack: String,
    targets: BTreeMap<String, Artifact>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Artifact {
    archive_sha256: String,
    archive_size: u64,
    executable: String,
    url: String,
}

fn manifest() -> &'static Manifest {
    static MANIFEST: OnceLock<Manifest> = OnceLock::new();
    MANIFEST.get_or_init(|| {
        serde_json::from_str(MANIFEST_JSON).expect("the bundled live preview manifest is valid")
    })
}

fn artifact() -> Option<&'static Artifact> {
    manifest()
        .targets
        .get(oleafly_core::typst_toolchain::host_target()?)
}

fn install_root() -> Result<PathBuf, String> {
    Ok(
        oleafly_core::typst_toolchain::toolchains_root(&crate::paths::oleafly_root()?)
            .join(INSTALL_FOLDER),
    )
}

fn install_dir() -> Result<PathBuf, String> {
    Ok(install_root()?.join(&manifest().version))
}

pub(super) struct Installed {
    pub(super) program: PathBuf,
    pub(super) pack: PathBuf,
}

pub(super) fn installed() -> Option<Installed> {
    let artifact = artifact()?;
    let directory = install_dir().ok()?;
    let candidates = crate::toolchain_download::tree_executable_candidates(std::slice::from_ref(
        &artifact.executable,
    ));
    let program = crate::toolchain_download::installed_tree(
        &directory,
        &artifact.archive_sha256,
        &candidates,
    )?;
    Some(Installed {
        program,
        pack: directory.join(&manifest().pack),
    })
}

/// Where the engine keeps the packages it downloads.
pub(super) fn cache_dir() -> Result<PathBuf, String> {
    Ok(install_root()?.join("cache"))
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatexLiveStatus {
    /// There is an engine for this computer.
    offered: bool,
    installed: bool,
    name: String,
    version: String,
    license: String,
    source: String,
    download_bytes: Option<u64>,
}

fn status() -> LatexLiveStatus {
    let manifest = manifest();
    LatexLiveStatus {
        offered: artifact().is_some(),
        installed: installed().is_some(),
        name: manifest.name.clone(),
        version: manifest.version.clone(),
        license: manifest.license.clone(),
        source: manifest.source.clone(),
        download_bytes: artifact().map(|artifact| artifact.archive_size),
    }
}

fn coded(code: &'static str) -> AppError {
    AppError::new(code).param("tool", &manifest().name)
}

fn install_request() -> Result<TreeInstallRequest, String> {
    let artifact = artifact().ok_or_else(|| String::from(coded("notebook.not_offered")))?;
    Ok(TreeInstallRequest {
        urls: vec![artifact.url.clone()],
        allowed_hosts: manifest().allowed_download_hosts.clone(),
        archive_kind: ArchiveKind::Zip,
        archive_size: artifact.archive_size,
        archive_sha256: artifact.archive_sha256.clone(),
        install_dir: install_dir()?,
        executables: vec![artifact.executable.clone()],
        timeouts: DownloadTimeouts::default(),
    })
}

fn install_failure(error: &ToolchainInstallError) -> String {
    match error.kind() {
        ToolchainInstallErrorKind::AlreadyInstalling => coded("notebook.busy").into(),
        ToolchainInstallErrorKind::IntegrityFailure => coded("notebook.install_unverified").into(),
        _ if error.digest_mismatch() => coded("notebook.install_unverified").into(),
        ToolchainInstallErrorKind::DownloadFailed => coded("notebook.download_failed")
            .detail(error.message())
            .into(),
        _ => coded("notebook.install_failed")
            .detail(error.message())
            .into(),
    }
}

fn whole_percent(progress: InstallProgress) -> (InstallPhase, Option<u64>) {
    let percent = (progress.total_bytes > 0)
        .then(|| progress.received_bytes.min(progress.total_bytes) * 100 / progress.total_bytes);
    (progress.phase, percent)
}

async fn blocking<T, F>(work: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| format!("the live preview setup stopped: {error}"))?
}

fn remove_other_versions() {
    let Ok(entries) =
        install_root().and_then(|root| std::fs::read_dir(root).map_err(|error| error.to_string()))
    else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let kept = [manifest().version.as_str(), "cache"]
            .iter()
            .any(|kept| name == *kept)
            || name.to_string_lossy().starts_with('.');
        if !kept && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

fn remove() -> Result<LatexLiveStatus, String> {
    let root = install_root()?;
    if root.exists() {
        std::fs::remove_dir_all(&root)
            .map_err(|error| String::from(coded("notebook.remove_failed").detail(error)))?;
    }
    Ok(status())
}

#[tauri::command]
pub async fn latex_live_status() -> Result<LatexLiveStatus, String> {
    blocking(|| Ok(status())).await
}

#[tauri::command]
pub async fn latex_live_install(
    on_progress: tauri::ipc::Channel<InstallProgress>,
) -> Result<LatexLiveStatus, String> {
    let request = blocking(install_request).await?;
    let cancel = CancelToken::new();
    let stop = cancel.clone();
    let last = Mutex::new(None);
    let progress = move |progress: InstallProgress| {
        let mark = whole_percent(progress);
        let repeated = last
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .replace(mark)
            == Some(mark);
        if !repeated && on_progress.send(progress).is_err() {
            stop.cancel();
        }
    };
    crate::toolchain_download::install_tree(request, cancel, progress)
        .await
        .map_err(|error| install_failure(&error))?;
    blocking(|| {
        remove_other_versions();
        Ok(status())
    })
    .await
}

#[tauri::command]
pub async fn latex_live_remove() -> Result<LatexLiveStatus, String> {
    super::stop_all().await;
    blocking(remove).await
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    #[test]
    fn every_offered_engine_is_a_pinned_file_from_an_allowed_host() {
        let manifest = manifest();
        assert!(!manifest.targets.is_empty());
        for (target, artifact) in &manifest.targets {
            assert_eq!(artifact.archive_sha256.len(), 64, "{target}");
            assert!(artifact.archive_size > 1024 * 1024, "{target}");
            let host = artifact
                .url
                .strip_prefix("https://")
                .and_then(|rest| rest.split('/').next());
            assert!(
                host.is_some_and(|host| manifest
                    .allowed_download_hosts
                    .iter()
                    .any(|allowed| allowed == host)),
                "{target}"
            );
            assert!(
                artifact.url.contains(&format!("v{}", manifest.version)),
                "{target}"
            );
            assert_eq!(
                artifact.executable.ends_with(".exe"),
                target.contains("windows")
            );
        }
        assert!(manifest.source.ends_with(&manifest.version));
    }

    struct DataDir {
        _directory: tempfile::TempDir,
        _env: std::sync::MutexGuard<'static, ()>,
    }

    impl DataDir {
        fn new() -> Self {
            let env = crate::paths::data_dir_env_lock();
            let directory = tempfile::tempdir().unwrap();
            std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
            Self {
                _directory: directory,
                _env: env,
            }
        }
    }

    impl Drop for DataDir {
        fn drop(&mut self) {
            std::env::remove_var("OLEAFLY_DATA_DIR");
        }
    }

    /// Leaves the files a finished download leaves.
    fn set_up(artifact: &Artifact) -> PathBuf {
        let directory = install_dir().unwrap();
        let program = directory.join(&artifact.executable);
        std::fs::create_dir_all(program.parent().unwrap()).unwrap();
        std::fs::write(&program, "engine").unwrap();
        std::fs::write(
            directory.join(crate::toolchain_download::TREE_RECEIPT),
            &artifact.archive_sha256,
        )
        .unwrap();
        program
    }

    /// Where the engine's program goes, set up like a finished download.
    #[cfg(target_os = "linux")]
    pub(in crate::latex_live) fn set_up_program() -> Option<PathBuf> {
        artifact().map(set_up)
    }

    #[test]
    fn an_engine_counts_as_installed_once_its_download_is_whole() {
        let _data = DataDir::new();
        let Some(artifact) = artifact() else {
            assert!(!status().offered);
            return;
        };
        let before = status();
        assert_eq!((before.offered, before.installed), (true, false));
        assert_eq!(before.download_bytes, Some(artifact.archive_size));

        let program = set_up(artifact);
        let found = installed().unwrap();
        assert_eq!(found.program, program);
        assert_eq!(found.pack, install_dir().unwrap().join(&manifest().pack));
        assert!(status().installed);

        std::fs::write(
            install_dir()
                .unwrap()
                .join(crate::toolchain_download::TREE_RECEIPT),
            "another archive",
        )
        .unwrap();
        assert!(!status().installed);
    }

    #[test]
    fn an_update_drops_older_engines_and_keeps_the_downloaded_packages() {
        let _data = DataDir::new();
        let Some(artifact) = artifact() else { return };
        remove_other_versions();
        set_up(artifact);
        let root = install_root().unwrap();
        for folder in ["0.1.0", "cache", ".staging"] {
            std::fs::create_dir_all(root.join(folder)).unwrap();
        }
        std::fs::write(root.join("note.txt"), "").unwrap();
        remove_other_versions();
        let mut left: Vec<String> = std::fs::read_dir(&root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        left.sort();
        let mut kept = vec![".staging", "cache", "note.txt", &manifest().version];
        kept.sort_unstable();
        assert_eq!(left, kept);
        assert_eq!(cache_dir().unwrap(), root.join("cache"));
    }

    #[test]
    fn removing_the_engine_takes_its_packages_along_and_can_be_repeated() {
        let _data = DataDir::new();
        let Some(artifact) = artifact() else { return };
        set_up(artifact);
        std::fs::create_dir_all(cache_dir().unwrap()).unwrap();
        assert!(
            tauri::async_runtime::block_on(latex_live_status())
                .unwrap()
                .installed
        );
        for _ in 0..2 {
            let status = tauri::async_runtime::block_on(latex_live_remove()).unwrap();
            assert!(!status.installed);
            assert!(!install_root().unwrap().exists());
        }
    }

    #[test]
    fn the_download_is_the_pinned_archive_for_this_computer() {
        let _data = DataDir::new();
        let Some(artifact) = artifact() else {
            assert_eq!(
                crate::app_error::code(&install_request().err().unwrap()).as_deref(),
                Some("notebook.not_offered")
            );
            return;
        };
        let request = install_request().unwrap();
        assert_eq!(request.urls, [artifact.url.as_str()]);
        assert_eq!(request.archive_sha256, artifact.archive_sha256);
        assert_eq!(request.archive_size, artifact.archive_size);
        assert_eq!(request.executables, [artifact.executable.as_str()]);
        assert_eq!(request.install_dir, install_dir().unwrap());
        assert!(request.allowed_hosts.contains(&"github.com".to_owned()));
    }

    #[test]
    fn a_download_reports_whole_percents_so_the_window_isnt_flooded() {
        let at = |received_bytes, total_bytes| {
            whole_percent(InstallProgress {
                phase: InstallPhase::Downloading,
                received_bytes,
                total_bytes,
            })
        };
        assert_eq!(at(0, 0), (InstallPhase::Downloading, None));
        assert_eq!(at(1, 200).1, Some(0));
        assert_eq!(at(199, 200).1, Some(99));
        assert_eq!(at(300, 200).1, Some(100));
    }

    #[test]
    fn a_failed_install_keeps_what_went_wrong() {
        let _data = DataDir::new();
        let Ok(mut request) = install_request() else {
            return;
        };
        request.executables.clear();
        let error = tauri::async_runtime::block_on(crate::toolchain_download::install_tree(
            request,
            CancelToken::new(),
            |_| {},
        ))
        .unwrap_err();
        let text = install_failure(&error);
        assert_eq!(
            crate::app_error::code(&text).as_deref(),
            Some("notebook.install_failed")
        );
        let (params, detail) = crate::app_error::parts(&text).unwrap();
        assert_eq!(params["tool"], "TeXyoN");
        assert_eq!(detail.as_deref(), Some(error.message()));
    }

    #[test]
    fn a_failed_check_and_a_failed_download_say_which_program_it_was() {
        let text = String::from(coded("notebook.download_failed"));
        assert_eq!(
            crate::app_error::code(&text).as_deref(),
            Some("notebook.download_failed")
        );
        let (params, _) = crate::app_error::parts(&text).unwrap();
        assert_eq!(params["tool"], "TeXyoN");
    }
}
