use std::path::{Path, PathBuf};

use oleafly_downloads::toolchain::{ArchiveKind, DownloadTimeouts, ToolchainInstallRequest};
use serde::{Deserialize, Serialize};

const REPOSITORY: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve";
const REVISION: &str = "5359861c739e955e79d9a303bcbc70fb988958b1";

pub const ALLOWED_HOSTS: [&str; 8] = [
    "huggingface.co",
    "us.aws.cdn.hf.co",
    "eu.aws.cdn.hf.co",
    "ap.aws.cdn.hf.co",
    "cas-bridge.xethub.hf.co",
    "cdn-lfs.hf.co",
    "cdn-lfs-us-1.hf.co",
    "cdn-lfs-eu-1.hf.co",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ModelId {
    #[serde(rename = "base")]
    Base,
    #[serde(rename = "small")]
    Small,
    #[serde(rename = "large-v3-turbo")]
    LargeV3Turbo,
}

impl ModelId {
    pub const DEFAULT: Self = Self::Base;

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Base => "base",
            Self::Small => "small",
            Self::LargeV3Turbo => "large-v3-turbo",
        }
    }

    pub fn spec(self) -> &'static ModelSpec {
        match self {
            Self::Base => &MODELS[0],
            Self::Small => &MODELS[1],
            Self::LargeV3Turbo => &MODELS[2],
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct ModelSpec {
    pub id: ModelId,
    pub file: &'static str,
    pub bytes: u64,
    pub sha256: &'static str,
}

pub const MODELS: [ModelSpec; 3] = [
    ModelSpec {
        id: ModelId::Base,
        file: "ggml-base-q5_1.bin",
        bytes: 59_707_625,
        sha256: "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
    },
    ModelSpec {
        id: ModelId::Small,
        file: "ggml-small-q5_1.bin",
        bytes: 190_085_487,
        sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
    },
    ModelSpec {
        id: ModelId::LargeV3Turbo,
        file: "ggml-large-v3-turbo-q5_0.bin",
        bytes: 574_041_195,
        sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
    },
];

impl ModelSpec {
    pub fn url(&self) -> String {
        format!("{REPOSITORY}/{REVISION}/{}", self.file)
    }

    pub fn dir(&self, root: &Path) -> PathBuf {
        root.join(self.id.as_str())
    }

    pub fn path(&self, root: &Path) -> PathBuf {
        self.dir(root).join(self.file)
    }

    pub fn present(&self, root: &Path) -> bool {
        std::fs::symlink_metadata(self.path(root))
            .is_ok_and(|metadata| metadata.is_file() && metadata.len() == self.bytes)
    }

    pub fn install_request(&self, root: &Path) -> ToolchainInstallRequest {
        ToolchainInstallRequest {
            urls: vec![self.url()],
            allowed_hosts: ALLOWED_HOSTS.iter().map(ToString::to_string).collect(),
            archive_kind: ArchiveKind::Binary,
            archive_size: self.bytes,
            archive_sha256: self.sha256.to_string(),
            archive_member: None,
            binary_size: self.bytes,
            binary_sha256: self.sha256.to_string(),
            install_dir: self.dir(root),
            binary_name: self.file.to_string(),
            timeouts: DownloadTimeouts::default(),
        }
    }

    pub fn remove(&self, root: &Path) -> std::io::Result<()> {
        match std::fs::remove_dir_all(self.dir(root)) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use oleafly_downloads::toolchain::{install_toolchain, CancelToken, ToolchainInstallErrorKind};

    #[test]
    fn the_registry_lists_the_three_multilingual_models_in_size_order() {
        let ids: Vec<&str> = MODELS.iter().map(|spec| spec.id.as_str()).collect();
        assert_eq!(ids, ["base", "small", "large-v3-turbo"]);
        assert!(MODELS.windows(2).all(|pair| pair[0].bytes < pair[1].bytes));
        assert_eq!(ModelId::DEFAULT, ModelId::Base);
        for spec in &MODELS {
            assert_eq!(spec.id.spec(), spec);
            assert!(!spec.file.contains(".en"), "{} is English only", spec.file);
        }
    }

    #[test]
    fn every_pin_is_a_lowercase_sha256() {
        for spec in &MODELS {
            assert_eq!(spec.sha256.len(), 64, "{}", spec.file);
            assert!(spec
                .sha256
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)));
        }
        let unique: std::collections::HashSet<&str> =
            MODELS.iter().map(|spec| spec.sha256).collect();
        assert_eq!(unique.len(), MODELS.len());
    }

    #[test]
    fn downloads_come_from_one_pinned_revision_over_https() {
        for spec in &MODELS {
            let url = spec.url();
            assert!(url.starts_with("https://huggingface.co/"));
            assert!(url.contains(REVISION), "{url}");
            assert!(url.ends_with(spec.file));
        }
    }

    #[test]
    fn ids_round_trip_through_their_wire_names() {
        for spec in &MODELS {
            let text = serde_json::to_string(&spec.id).unwrap();
            assert_eq!(text, format!("\"{}\"", spec.id.as_str()));
            assert_eq!(serde_json::from_str::<ModelId>(&text).unwrap(), spec.id);
        }
        assert!(serde_json::from_str::<ModelId>("\"tiny\"").is_err());
    }

    #[test]
    fn a_model_is_present_only_at_its_pinned_size() {
        let root = tempfile::tempdir().unwrap();
        let spec = ModelId::Base.spec();
        assert!(!spec.present(root.path()));
        std::fs::create_dir_all(spec.dir(root.path())).unwrap();
        std::fs::write(spec.path(root.path()), b"short").unwrap();
        assert!(!spec.present(root.path()));
        let file = std::fs::File::create(spec.path(root.path())).unwrap();
        file.set_len(spec.bytes).unwrap();
        assert!(spec.present(root.path()));
        spec.remove(root.path()).unwrap();
        assert!(!spec.present(root.path()));
        spec.remove(root.path()).unwrap();
    }

    #[test]
    fn install_requests_pin_size_and_digest_for_a_bare_file() {
        let root = Path::new("/data/dictation");
        let spec = ModelId::Small.spec();
        let request = spec.install_request(root);
        assert_eq!(request.archive_kind, ArchiveKind::Binary);
        assert_eq!(request.archive_size, spec.bytes);
        assert_eq!(request.binary_size, spec.bytes);
        assert_eq!(request.archive_sha256, spec.sha256);
        assert_eq!(request.binary_sha256, spec.sha256);
        assert_eq!(request.install_dir, root.join("small"));
        assert_eq!(request.binary_name, spec.file);
        assert_eq!(request.urls, [spec.url()]);
        assert!(request
            .allowed_hosts
            .contains(&"huggingface.co".to_string()));
    }

    async fn checked_by_the_downloader(id: ModelId) -> ToolchainInstallErrorKind {
        let root = tempfile::tempdir().unwrap();
        let cancel = CancelToken::new();
        cancel.cancel();
        let request = id.spec().install_request(root.path());
        install_toolchain(request, cancel, |_| {})
            .await
            .unwrap_err()
            .kind()
    }

    #[tokio::test]
    async fn the_downloader_accepts_the_base_and_small_requests() {
        for id in [ModelId::Base, ModelId::Small] {
            assert_eq!(
                checked_by_the_downloader(id).await,
                ToolchainInstallErrorKind::Cancelled,
                "{}",
                id.as_str()
            );
        }
    }

    #[tokio::test]
    async fn the_downloader_accepts_the_large_request() {
        assert_eq!(
            checked_by_the_downloader(ModelId::LargeV3Turbo).await,
            ToolchainInstallErrorKind::Cancelled
        );
    }
}
