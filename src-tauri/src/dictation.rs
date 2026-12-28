use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};

use oleafly_dictation::capture::CpalMicrophone;
use oleafly_dictation::engine::ModelCache;
use oleafly_dictation::session::EventSink;
use oleafly_dictation::whisper::{
    known_language, supported, unsupported, Unsupported, WhisperEngine,
};
use oleafly_dictation::{
    DictationEvent, DictationFailure, InputDevice, ModelId, Session, StartRequest, MODELS,
};
use serde::Serialize;
use serde_json::json;
use tauri::ipc::Channel;
use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{Runtime, Webview};

use crate::toolchain_download::{
    install_toolchain, CancelToken, InstallProgress, ToolchainInstallErrorKind,
};

struct Service {
    session: Session,
    downloads: Mutex<BTreeMap<&'static str, CancelToken>>,
}

static SERVICE: OnceLock<Service> = OnceLock::new();

fn models_root() -> Result<PathBuf, String> {
    Ok(crate::paths::oleafly_root()?
        .join("dictation")
        .join("models"))
}

fn service() -> Result<&'static Service, String> {
    if let Some(service) = SERVICE.get() {
        return Ok(service);
    }
    let root = models_root()?;
    Ok(SERVICE.get_or_init(|| Service {
        session: Session::new(
            root,
            Arc::new(CpalMicrophone),
            ModelCache::new(Box::new(WhisperEngine)),
        ),
        downloads: Mutex::new(BTreeMap::new()),
    }))
}

pub(crate) fn release_window(label: &str) {
    if let Some(service) = SERVICE.get() {
        let label = label.to_owned();
        tauri::async_runtime::spawn_blocking(move || service.session.cancel_started_by(&label));
    }
}

pub(crate) fn on_page_load<R: Runtime>(webview: &Webview<R>, payload: &PageLoadPayload<'_>) {
    if matches!(payload.event(), PageLoadEvent::Started) {
        release_window(webview.label());
    }
}

fn downloads(service: &Service) -> MutexGuard<'_, BTreeMap<&'static str, CancelToken>> {
    service
        .downloads
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

async fn blocking<T, F>(work: F) -> Result<T, DictationFailure>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, DictationFailure> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| DictationFailure::failed(format!("Dictation stopped: {error}")))?
}

fn logged<T>(action: &str, result: Result<T, DictationFailure>) -> Result<T, DictationFailure> {
    if let Err(failure) = &result {
        let message = format!("dictation: {action} failed: {failure}");
        match failure {
            DictationFailure::Cancelled | DictationFailure::NotRecording => {}
            DictationFailure::Failed { .. } => {
                crate::logsafe::error(&message, json!({}), json!({}))
            }
            _ => crate::logsafe::warning(&message, json!({}), json!({})),
        }
    }
    result
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum ModelState {
    Missing,
    Downloading,
    Ready,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictationModelInfo {
    id: ModelId,
    bytes: u64,
    state: ModelState,
}

fn model_list(root: &Path, downloading: &[&str]) -> Vec<DictationModelInfo> {
    MODELS
        .iter()
        .map(|spec| DictationModelInfo {
            id: spec.id,
            bytes: spec.bytes,
            state: if downloading.contains(&spec.id.as_str()) {
                ModelState::Downloading
            } else if spec.present(root) {
                ModelState::Ready
            } else {
                ModelState::Missing
            },
        })
        .collect()
}

fn start_request(
    owner: &str,
    model: ModelId,
    device: Option<String>,
    language: Option<String>,
    fallback: Option<String>,
) -> Result<StartRequest, DictationFailure> {
    let language = language.filter(|code| !code.is_empty());
    if let Some(code) = language.as_deref() {
        if !known_language(code) {
            return Err(DictationFailure::failed(format!(
                "Whisper does not know the language {code}."
            )));
        }
    }
    Ok(StartRequest {
        owner: owner.to_owned(),
        model,
        device: device.filter(|id| !id.is_empty()),
        language,
        fallback_language: fallback.filter(|code| known_language(code)),
    })
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictationStatus {
    supported: bool,
    unsupported: Option<Unsupported>,
    privacy_settings: bool,
}

#[tauri::command]
pub fn dictation_status() -> DictationStatus {
    DictationStatus {
        supported: supported(),
        unsupported: unsupported(),
        privacy_settings: oleafly_dictation::privacy_settings_url().is_some(),
    }
}

#[tauri::command]
pub async fn dictation_models() -> Result<Vec<DictationModelInfo>, String> {
    let service = service()?;
    let downloading: Vec<&'static str> = downloads(service).keys().copied().collect();
    let root = service.session.models().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || model_list(&root, &downloading))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn dictation_download_model(
    model: ModelId,
    on_progress: Channel<InstallProgress>,
) -> Result<bool, String> {
    let service = service()?;
    let spec = model.spec();
    let cancel = CancelToken::new();
    {
        let mut active = downloads(service);
        if active.contains_key(spec.id.as_str()) {
            return Err("This dictation model is already downloading.".into());
        }
        active.insert(spec.id.as_str(), cancel.clone());
    }
    let request = spec.install_request(service.session.models());
    let outcome = install_toolchain(request, cancel, move |progress| {
        let _ = on_progress.send(progress);
    })
    .await;
    downloads(service).remove(spec.id.as_str());
    match outcome {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == ToolchainInstallErrorKind::Cancelled => Ok(false),
        Err(error) => {
            crate::logsafe::error(
                &format!("dictation: model download failed: {}", error.message()),
                json!({ "model": spec.id.as_str() }),
                json!({}),
            );
            Err(error.message().to_string())
        }
    }
}

#[tauri::command]
pub fn dictation_cancel_download(model: ModelId) -> Result<(), String> {
    if let Some(cancel) = downloads(service()?).get(model.as_str()) {
        cancel.cancel();
    }
    Ok(())
}

#[tauri::command]
pub async fn dictation_remove_model(model: ModelId) -> Result<(), String> {
    let service = service()?;
    if downloads(service).contains_key(model.as_str()) {
        return Err("This dictation model is downloading.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let spec = model.spec();
        let root = service.session.models();
        service.session.cache().unload(Some(&spec.path(root)));
        spec.remove(root)
            .map_err(|error| format!("The dictation model could not be removed: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn dictation_devices() -> Result<Vec<InputDevice>, DictationFailure> {
    let service = service().map_err(DictationFailure::failed)?;
    logged(
        "listing microphones",
        blocking(move || service.session.devices()).await,
    )
}

#[tauri::command]
pub async fn dictation_start<R: Runtime>(
    webview: Webview<R>,
    model: ModelId,
    device: Option<String>,
    language: Option<String>,
    fallback_language: Option<String>,
    on_event: Channel<DictationEvent>,
) -> Result<(), DictationFailure> {
    let service = service().map_err(DictationFailure::failed)?;
    let request = logged(
        "start",
        start_request(webview.label(), model, device, language, fallback_language),
    )?;
    let events: EventSink = Arc::new(move |event| {
        if let DictationEvent::Interrupted { message } = &event {
            crate::logsafe::warning(
                &format!("dictation: recording interrupted: {message}"),
                json!({}),
                json!({}),
            );
        }
        let _ = on_event.send(event);
    });
    logged(
        "start",
        blocking(move || service.session.start(request, events)).await,
    )
}

#[tauri::command]
pub async fn dictation_stop() -> Result<String, DictationFailure> {
    let service = service().map_err(DictationFailure::failed)?;
    let started = std::time::Instant::now();
    let text = logged(
        "transcription",
        blocking(move || service.session.stop()).await,
    )?;
    if text.trim().is_empty() {
        crate::logsafe::warning(
            "dictation: no speech was heard",
            json!({ "duration_ms": started.elapsed().as_millis() as u64 }),
            json!({}),
        );
        return Ok(text);
    }
    let duration_ms = started.elapsed().as_millis() as u64;
    crate::app_usage::feature_event(
        "ai.dictation",
        "ai.dictation",
        "ai",
        Some(true),
        Some(duration_ms),
        &[],
    );
    crate::logsafe::info(
        "dictation transcribed",
        json!({ "characters": text.chars().count(), "duration_ms": duration_ms }),
        json!({}),
    );
    Ok(text)
}

#[tauri::command]
pub async fn dictation_cancel() -> Result<(), DictationFailure> {
    let service = service().map_err(DictationFailure::failed)?;
    blocking(move || {
        service.session.cancel();
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn dictation_open_privacy_settings() -> Result<(), String> {
    let url = oleafly_dictation::privacy_settings_url()
        .ok_or_else(|| "This system has no microphone privacy page to open.".to_string())?;
    open::that_detached(url).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_model_list_reports_each_download_state() {
        let root = tempfile::tempdir().unwrap();
        let small = ModelId::Small.spec();
        std::fs::create_dir_all(small.dir(root.path())).unwrap();
        std::fs::File::create(small.path(root.path()))
            .unwrap()
            .set_len(small.bytes)
            .unwrap();
        let list = model_list(root.path(), &["large-v3-turbo"]);
        let states: Vec<(ModelId, ModelState)> =
            list.iter().map(|info| (info.id, info.state)).collect();
        assert_eq!(
            states,
            [
                (ModelId::Base, ModelState::Missing),
                (ModelId::Small, ModelState::Ready),
                (ModelId::LargeV3Turbo, ModelState::Downloading),
            ]
        );
        assert_eq!(
            serde_json::to_value(&list[1]).unwrap(),
            serde_json::json!({ "id": "small", "bytes": small.bytes, "state": "ready" })
        );
    }

    #[test]
    fn the_status_names_what_this_system_offers() {
        assert_eq!(
            serde_json::to_value(dictation_status()).unwrap(),
            serde_json::json!({
                "supported": true,
                "unsupported": null,
                "privacySettings": cfg!(any(target_os = "macos", windows)),
            })
        );
    }

    #[test]
    fn start_requests_drop_empty_choices_and_refuse_unknown_languages() {
        let request = start_request(
            "main",
            ModelId::Base,
            Some(String::new()),
            Some(String::new()),
            Some("klingon".into()),
        )
        .unwrap();
        assert_eq!(request.owner, "main");
        assert_eq!(request.device, None);
        assert_eq!(request.language, None);
        assert_eq!(request.fallback_language, None);
        let request = start_request(
            "main",
            ModelId::Small,
            Some("mic".into()),
            Some("de".into()),
            Some("ja".into()),
        )
        .unwrap();
        assert_eq!(request.device.as_deref(), Some("mic"));
        assert_eq!(request.language.as_deref(), Some("de"));
        assert_eq!(request.fallback_language.as_deref(), Some("ja"));
        assert!(matches!(
            start_request("main", ModelId::Base, None, Some("klingon".into()), None),
            Err(DictationFailure::Failed { .. })
        ));
    }
}
