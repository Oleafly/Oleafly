use super::engine::{self, RoundEnv, RoundError, RoundOptions, SyncContext, SyncOutcome};
use super::layout;
use super::oauth::{
    authorize_url, bind_loopback, redirect_uri, LoopbackListener, LoopbackPages, OAuthClient,
    OAuthError, PkceFlow, TokenSet,
};
use super::provider::{AnyStore, ProviderConfig, ProviderInfo, ProviderKind};
use super::s3::{S3Config, S3Keys, S3Store};
use super::settings::{self, SettingsOutcome, SettingsRound};
use super::state::{self, EngineState, Hold, PendingDelete, ProjectState, SkippedFile};
use super::store::{CloudStore, DropboxStore, StoreError, TokenRefresher, WriteMode};
use crate::app_error::AppError;
use crate::secrets::SecretBackend;
use oleafly_core::ids::{DeviceId, ProjectId};
use serde::{Deserialize, Serialize, Serializer};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(600);
const ROUND_ATTEMPTS: usize = 3;
const MIN_FREE_BYTES: u64 = 1024 * 1024;
const MAX_CHANGED_PATHS: usize = 500;

#[derive(Clone, Deserialize, Serialize)]
struct ConnectedAccount {
    #[serde(default)]
    provider: ProviderKind,
    account_id: String,
    email: String,
    display_name: String,
    backend: SecretBackend,
    enabled: bool,
    #[serde(default)]
    revoked: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    config: Option<ProviderConfig>,
}

#[derive(Clone, Deserialize, Serialize)]
struct ConnectionFile {
    device_id: DeviceId,
    device_name: String,
    #[serde(default)]
    last_email: Option<String>,
    #[serde(default)]
    last_provider: Option<ProviderKind>,
    #[serde(default)]
    account: Option<ConnectedAccount>,
}

fn stamp_string<S: Serializer>(stamp: &u64, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&stamp.to_string())
}

fn parse_stamp(stamp: &str) -> Result<u64, String> {
    stamp.parse::<u64>().map_err(|_| {
        AppError::new("cloud.server")
            .detail("invalid settings stamp")
            .into()
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudSpaceView {
    used: u64,
    allocated: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudProjectView {
    local_id: Option<String>,
    cloud_id: String,
    name: String,
    mode: &'static str,
    last_synced_ms: u64,
    size_bytes: u64,
    error: Option<String>,
    conflicts: usize,
    skipped: usize,
    hold: Option<Hold>,
    recycled: bool,
    removed_by: Option<String>,
    skipped_files: Vec<SkippedFile>,
    conflict_copies: Vec<String>,
    pending_files: Option<u64>,
    uploading_from: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudStateView {
    status: &'static str,
    provider: Option<ProviderKind>,
    email: Option<String>,
    display_name: Option<String>,
    device_name: String,
    enabled: bool,
    last_email: Option<String>,
    last_provider: Option<ProviderKind>,
    last_synced_ms: u64,
    last_error: Option<String>,
    quota_full: bool,
    linked_count: usize,
    projects: Vec<CloudProjectView>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudDetailsView {
    space: Option<CloudSpaceView>,
    remote: Vec<CloudProjectView>,
    error: Option<String>,
}

fn disconnected_view(
    device_name: String,
    last_email: Option<String>,
    last_provider: Option<ProviderKind>,
) -> CloudStateView {
    CloudStateView {
        status: "disconnected",
        provider: None,
        email: None,
        display_name: None,
        device_name,
        enabled: false,
        last_email,
        last_provider,
        last_synced_ms: 0,
        last_error: None,
        quota_full: false,
        linked_count: 0,
        projects: Vec::new(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectBegin {
    flow_id: String,
    auth_url: String,
    paste: bool,
}

#[derive(Serialize)]
pub struct ConnectDone {
    email: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadDone {
    local_id: String,
    restored: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncProjectReport {
    local_id: String,
    uploaded: usize,
    downloaded: usize,
    deleted_remote: usize,
    deleted_local: usize,
    conflicts: usize,
    skipped: usize,
    held: bool,
    error: Option<String>,
    changed: Vec<String>,
    changed_truncated: bool,
}

impl SyncProjectReport {
    fn from_outcome(local_id: &str, outcome: &SyncOutcome, error: Option<String>) -> Self {
        Self {
            local_id: local_id.to_string(),
            uploaded: outcome.uploaded,
            downloaded: outcome.downloaded,
            deleted_remote: outcome.deleted_remote,
            deleted_local: outcome.deleted_local,
            conflicts: outcome.conflicts,
            skipped: outcome.skipped,
            held: outcome.held,
            error,
            changed: outcome
                .changed
                .iter()
                .take(MAX_CHANGED_PATHS)
                .cloned()
                .collect(),
            changed_truncated: outcome.changed.len() > MAX_CHANGED_PATHS,
        }
    }

    fn failed(local_id: &str, error: String) -> Self {
        Self::from_outcome(local_id, &SyncOutcome::default(), Some(error))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    projects: Vec<SyncProjectReport>,
    last_synced_ms: u64,
    error: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirtyFile {
    local_id: String,
    path: String,
}

#[derive(Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum SettingsSyncView {
    Current,
    Pushed,
    Apply {
        values: serde_json::Value,
        #[serde(serialize_with = "stamp_string")]
        stamp: u64,
    },
    Choose {
        values: serde_json::Value,
        #[serde(serialize_with = "stamp_string")]
        stamp: u64,
        deferred: bool,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsDownloadView {
    values: Option<serde_json::Value>,
    #[serde(serialize_with = "stamp_string")]
    stamp: u64,
}

struct Flow {
    provider: ProviderKind,
    pkce: PkceFlow,
    redirect: Option<String>,
    listener: Option<LoopbackListener>,
    shutdown: Option<Arc<tokio::sync::Notify>>,
}

fn stop_flow(flow: Flow) {
    if let Some(listener) = flow.listener {
        listener.cancel();
    } else if let Some(shutdown) = flow.shutdown {
        shutdown.notify_one();
    }
}

struct TokenCache {
    access_token: String,
    expires_at_ms: u64,
}

fn flows() -> &'static Mutex<HashMap<String, Flow>> {
    static FLOWS: OnceLock<Mutex<HashMap<String, Flow>>> = OnceLock::new();
    FLOWS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn token_cache() -> &'static Mutex<Option<TokenCache>> {
    static CACHE: OnceLock<Mutex<Option<TokenCache>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn clear_token_cache() {
    *token_cache()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = None;
}

fn refresh_gate() -> &'static tokio::sync::Mutex<()> {
    static GATE: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    GATE.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn sync_gate() -> &'static tokio::sync::Mutex<()> {
    static GATE: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    GATE.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn preempt_flag() -> &'static Arc<AtomicBool> {
    static FLAG: OnceLock<Arc<AtomicBool>> = OnceLock::new();
    FLAG.get_or_init(|| Arc::new(AtomicBool::new(false)))
}

fn waiting_actions() -> &'static std::sync::atomic::AtomicUsize {
    static WAITING: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    &WAITING
}

struct ActionWait;

impl ActionWait {
    fn begin() -> Self {
        waiting_actions().fetch_add(1, Ordering::SeqCst);
        preempt_flag().store(true, Ordering::SeqCst);
        Self
    }
}

impl Drop for ActionWait {
    fn drop(&mut self) {
        if waiting_actions().fetch_sub(1, Ordering::SeqCst) == 1 {
            preempt_flag().store(false, Ordering::SeqCst);
        }
    }
}

async fn action_gate() -> tokio::sync::MutexGuard<'static, ()> {
    let _wait = ActionWait::begin();
    sync_gate().lock().await
}

fn preempted() -> bool {
    preempt_flag().load(Ordering::SeqCst)
}

fn details_cache() -> &'static Mutex<DetailsCache> {
    static CACHE: OnceLock<Mutex<DetailsCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(DetailsCache::default()))
}

#[derive(Default)]
struct DetailsCache {
    account: String,
    cursor: Option<String>,
    projects: BTreeMap<ProjectId, engine::RemoteProject>,
}

fn settings_gate() -> &'static tokio::sync::Mutex<()> {
    static GATE: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    GATE.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn now_ms() -> u64 {
    engine::now_ms()
}

fn app_error(error: &OAuthError) -> String {
    let code = match error.key() {
        "sign_in_cancelled" => "cloud.sign_in_cancelled",
        "sign_in_timeout" => "cloud.sign_in_timeout",
        "code_invalid" => "cloud.code_invalid",
        "revoked" => "cloud.revoked",
        _ => "cloud.network",
    };
    AppError::new(code).into()
}

fn plain_error(message: impl Into<String>) -> String {
    AppError::new("cloud.local_io")
        .detail(message.into())
        .into()
}

fn not_connected() -> String {
    AppError::new("cloud.not_connected").into()
}

fn connection_path() -> Result<PathBuf, String> {
    Ok(crate::paths::oleafly_root()?
        .join("cloud")
        .join("connection.json"))
}

fn read_connection_at(path: &Path) -> Result<Option<ConnectionFile>, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(plain_error(error.to_string())),
    };
    let parsed = (bytes.len() <= 1024 * 1024)
        .then(|| serde_json::from_slice(&bytes).ok())
        .flatten();
    if parsed.is_none() {
        state::set_aside(path);
    }
    Ok(parsed)
}

fn write_connection_at(path: &Path, file: &ConnectionFile) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| plain_error("cloud connection path has no parent"))?;
    std::fs::create_dir_all(parent).map_err(|error| plain_error(error.to_string()))?;
    let bytes = serde_json::to_vec_pretty(file).map_err(|error| plain_error(error.to_string()))?;
    crate::sandbox::atomic_write(path, &bytes)
}

fn connection_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn read_connection() -> Result<Option<ConnectionFile>, String> {
    let _guard = connection_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    read_connection_at(&connection_path()?)
}

fn update_connection<T>(
    change: impl FnOnce(&mut ConnectionFile) -> Result<T, String>,
) -> Result<T, String> {
    let _guard = connection_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let path = connection_path()?;
    let mut file = read_connection_at(&path)?.unwrap_or_else(new_connection);
    let value = change(&mut file)?;
    write_connection_at(&path, &file)?;
    Ok(value)
}

fn new_connection() -> ConnectionFile {
    ConnectionFile {
        device_id: DeviceId::new(),
        device_name: computer_name(),
        last_email: None,
        last_provider: None,
        account: None,
    }
}

fn mark_revoked(account_id: &str) {
    let _ = update_connection(|file| {
        if let Some(account) = file
            .account
            .as_mut()
            .filter(|account| account.account_id == account_id)
        {
            account.revoked = true;
            clear_token_cache();
        }
        Ok(())
    });
}

#[cfg(unix)]
fn computer_name() -> String {
    let mut buffer = vec![0_u8; 256];
    let result = unsafe { libc::gethostname(buffer.as_mut_ptr().cast(), buffer.len()) };
    if result != 0 {
        return "This computer".into();
    }
    let end = buffer
        .iter()
        .position(|byte| *byte == 0)
        .unwrap_or(buffer.len());
    let name = String::from_utf8_lossy(&buffer[..end]).trim().to_string();
    let name = name.strip_suffix(".local").unwrap_or(&name).to_string();
    let name = engine::sanitize_label(&name);
    if name.is_empty() || name == "conflict" {
        "This computer".into()
    } else {
        name
    }
}

#[cfg(not(unix))]
fn computer_name() -> String {
    std::env::var("COMPUTERNAME")
        .map(|name| engine::sanitize_label(name.trim()))
        .ok()
        .filter(|name| !name.is_empty() && name != "conflict")
        .unwrap_or_else(|| "This computer".into())
}

fn validate_device_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::new("cloud.device_name_empty").into());
    }
    if name.chars().count() > 32
        || name.ends_with('.')
        || name.chars().any(|c| {
            c.is_control()
                || oleafly_core::portable::is_ignorable_code_point(c)
                || matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
    {
        return Err(AppError::new("cloud.device_name_invalid").into());
    }
    Ok(name.to_string())
}

fn extract_pasted_code(pasted: &str, expected_state: &str) -> Result<String, OAuthError> {
    let pasted = pasted.trim();
    if pasted.is_empty() {
        return Err(OAuthError::CodeInvalid);
    }
    let looks_like_url = pasted.starts_with("http://") || pasted.starts_with("https://");
    if !looks_like_url && !pasted.contains("code=") {
        if pasted.chars().any(char::is_whitespace) || pasted.contains('/') || pasted.len() > 512 {
            return Err(OAuthError::CodeInvalid);
        }
        return Ok(pasted.to_string());
    }
    let parsed = reqwest::Url::parse(pasted).map_err(|_| OAuthError::CodeInvalid)?;
    let mut code = None;
    let mut state = None;
    for (key, value) in parsed.query_pairs() {
        match key.as_ref() {
            "code" => code = Some(value.into_owned()),
            "state" => state = Some(value.into_owned()),
            _ => {}
        }
    }
    if state
        .as_deref()
        .is_some_and(|value| value != expected_state)
    {
        return Err(OAuthError::CodeInvalid);
    }
    code.filter(|value| !value.is_empty())
        .ok_or(OAuthError::CodeInvalid)
}

fn auth_client(provider: ProviderKind) -> Result<OAuthClient, String> {
    provider.oauth().map(OAuthClient::new).ok_or_else(|| {
        AppError::new("cloud.server")
            .detail("this provider doesn't sign in through the browser")
            .into()
    })
}

fn cache_tokens(tokens: &TokenSet) {
    *token_cache()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(TokenCache {
        access_token: tokens.access_token.clone(),
        expires_at_ms: now_ms().saturating_add(tokens.expires_in.saturating_mul(1_000)),
    });
}

fn signed_in_store(provider: ProviderKind, access_token: String) -> Result<AnyStore, String> {
    match provider {
        ProviderKind::Dropbox => Ok(AnyStore::Dropbox(DropboxStore::new(access_token, None))),
        ProviderKind::GoogleDrive => Ok(AnyStore::Drive(super::drive::DriveStore::new(
            access_token,
            None,
        ))),
        ProviderKind::S3 => Err(AppError::new("cloud.server")
            .detail("this provider doesn't sign in through the browser")
            .into()),
    }
}

async fn finish_connect(provider: ProviderKind, tokens: TokenSet) -> Result<ConnectDone, String> {
    let account = signed_in_store(provider, tokens.access_token.clone())?
        .account()
        .await
        .map_err(|error| error.to_app_error())?;
    let account_id = provider.account_key(&account.account_id);
    let refresh = tokens
        .refresh_token
        .clone()
        .ok_or_else(|| AppError::new("cloud.code_invalid").to_string())?;
    let _stopped = stop_sweep().await;
    let previous = read_connection()?.and_then(|file| file.account);
    let secret = provider.secret_account();
    let choice = crate::secrets::set_cloud_secret(secret, &refresh)?;
    if let Some(previous) = previous {
        let old_secret = previous.provider.secret_account();
        if old_secret != secret || previous.backend != choice.backend {
            let _ = crate::secrets::delete_cloud_secret(old_secret, previous.backend);
        }
    }
    update_connection(|file| {
        file.last_email = Some(account.email.clone());
        file.last_provider = Some(provider);
        file.account = Some(ConnectedAccount {
            provider,
            account_id: account_id.clone(),
            email: account.email.clone(),
            display_name: account.display_name.clone(),
            backend: choice.backend,
            enabled: true,
            revoked: false,
            config: None,
        });
        Ok(())
    })?;
    state::update(|state| state.adopt_account(&account_id))?;
    cache_tokens(&tokens);
    Ok(ConnectDone {
        email: account.email,
    })
}

fn account_changed() -> String {
    AppError::new("cloud.network")
        .detail("the cloud account changed")
        .into()
}

async fn refresh_access_token(expected: &str) -> Result<String, String> {
    let file = read_connection()?.ok_or_else(not_connected)?;
    let account = file.account.ok_or_else(not_connected)?;
    if expected != account.account_id {
        return Err(account_changed());
    }
    let Some(refresh) =
        crate::secrets::get_cloud_secret(account.provider.secret_account(), account.backend)?
    else {
        mark_revoked(&account.account_id);
        return Err(AppError::new("cloud.revoked").into());
    };
    let tokens = match auth_client(account.provider)?.refresh(&refresh).await {
        Ok(tokens) => tokens,
        Err(OAuthError::Revoked) => {
            mark_revoked(&account.account_id);
            return Err(AppError::new("cloud.revoked").into());
        }
        Err(error) => return Err(app_error(&error)),
    };
    if !connected_to(expected) {
        return Err(account_changed());
    }
    cache_tokens(&tokens);
    Ok(tokens.access_token)
}

fn cached_token() -> Option<String> {
    token_cache()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .as_ref()
        .filter(|cached| cached.expires_at_ms > now_ms().saturating_add(60_000))
        .map(|cached| cached.access_token.clone())
}

async fn access_token(account_id: &str) -> Result<String, String> {
    let _gate = refresh_gate().lock().await;
    match cached_token() {
        Some(token) if connected_to(account_id) => Ok(token),
        Some(_) => Err(account_changed()),
        None => refresh_access_token(account_id).await,
    }
}

fn connected_to(account_id: &str) -> bool {
    read_connection()
        .ok()
        .flatten()
        .and_then(|file| file.account)
        .is_some_and(|account| account.account_id == account_id && !account.revoked)
}

async fn forced_refresh(expected: String, stale: String) -> Result<String, StoreError> {
    let _gate = refresh_gate().lock().await;
    if let Some(token) = cached_token().filter(|token| *token != stale) {
        if connected_to(&expected) {
            return Ok(token);
        }
    }
    clear_token_cache();
    refresh_access_token(&expected).await.map_err(|error| {
        if error.contains("cloud.revoked") {
            StoreError::Revoked
        } else {
            StoreError::Network("the cloud sign-in could not be renewed".into())
        }
    })
}

pub(crate) fn refresher(account_id: &str) -> TokenRefresher {
    let account_id = account_id.to_string();
    Arc::new(move |stale| Box::pin(forced_refresh(account_id.clone(), stale)))
}

async fn active_store(account: &ConnectedAccount) -> Result<AnyStore, String> {
    match account.provider {
        ProviderKind::Dropbox => {
            let token = access_token(&account.account_id).await?;
            Ok(AnyStore::Dropbox(DropboxStore::new(
                token,
                Some(refresher(&account.account_id)),
            )))
        }
        ProviderKind::GoogleDrive => {
            let token = access_token(&account.account_id).await?;
            Ok(AnyStore::Drive(super::drive::DriveStore::new(
                token,
                Some(refresher(&account.account_id)),
            )))
        }
        ProviderKind::S3 => {
            let Some(ProviderConfig::S3(config)) = account.config.clone() else {
                return Err(AppError::new("cloud.server")
                    .detail("the storage settings are missing")
                    .into());
            };
            let keys = crate::secrets::get_cloud_secret(
                account.provider.secret_account(),
                account.backend,
            )?
            .and_then(|stored| serde_json::from_str::<S3Keys>(&stored).ok());
            let Some(keys) = keys else {
                mark_revoked(&account.account_id);
                return Err(AppError::new("cloud.revoked").into());
            };
            S3Store::new(config, keys)
                .map(AnyStore::S3)
                .map_err(|error| error.to_app_error())
        }
    }
}

pub(crate) struct BackupTarget {
    pub(crate) store: AnyStore,
    pub(crate) device: String,
    pub(crate) device_name: String,
    pub(crate) account_id: String,
}

pub(crate) async fn backup_target() -> Result<BackupTarget, String> {
    let (file, account) = require_reachable()?;
    let store = active_store(&account).await?;
    Ok(BackupTarget {
        store,
        device: file.device_id.to_string(),
        device_name: file.device_name,
        account_id: account.account_id,
    })
}

fn connected_account() -> Result<(ConnectionFile, ConnectedAccount), String> {
    let file = read_connection()?.ok_or_else(not_connected)?;
    let account = file.account.clone().ok_or_else(not_connected)?;
    Ok((file, account))
}

fn require_reachable() -> Result<(ConnectionFile, ConnectedAccount), String> {
    let (file, account) = connected_account()?;
    if account.revoked {
        return Err(AppError::new("cloud.revoked").into());
    }
    Ok((file, account))
}

fn require_usable() -> Result<(ConnectionFile, ConnectedAccount), String> {
    let (file, account) = require_reachable()?;
    if !account.enabled {
        return Err(AppError::new("cloud.disabled").into());
    }
    Ok((file, account))
}

pub(crate) fn in_use(account_id: &str) -> bool {
    require_usable().is_ok_and(|(_, current)| current.account_id == account_id)
}

pub(crate) fn note_error(error: &RoundError, account_id: &str) {
    if matches!(error, RoundError::Store(StoreError::Revoked)) {
        mark_revoked(account_id);
    }
}

fn cloud_dirs() -> Result<(PathBuf, PathBuf), String> {
    let root = crate::paths::oleafly_root()?.join("cloud");
    Ok((root.join("staging"), root.join("trash")))
}

#[tauri::command]
pub fn cloud_providers() -> Vec<ProviderInfo> {
    super::provider::providers()
}

#[tauri::command]
pub async fn cloud_connect_credentials(
    provider: ProviderKind,
    config: S3Config,
    access_key_id: String,
    secret_access_key: String,
) -> Result<ConnectDone, String> {
    if provider != ProviderKind::S3 {
        return Err(AppError::new("cloud.server")
            .detail("this provider signs in through the browser")
            .into());
    }
    let keys = S3Keys {
        access_key_id: access_key_id.trim().to_string(),
        secret_access_key,
    };
    let store = S3Store::new(config.clone(), keys.clone()).map_err(|error| error.to_app_error())?;
    store.probe().await.map_err(|error| error.to_app_error())?;
    let account = store
        .account()
        .await
        .map_err(|error| error.to_app_error())?;
    let stored = serde_json::to_string(&keys).map_err(|error| error.to_string())?;
    let _stopped = stop_sweep().await;
    let previous = read_connection()?.and_then(|file| file.account);
    let secret = provider.secret_account();
    let choice = crate::secrets::set_cloud_secret(secret, &stored)?;
    if let Some(previous) = previous {
        let old_secret = previous.provider.secret_account();
        if old_secret != secret || previous.backend != choice.backend {
            let _ = crate::secrets::delete_cloud_secret(old_secret, previous.backend);
        }
    }
    clear_token_cache();
    update_connection(|file| {
        file.last_email = Some(account.email.clone());
        file.last_provider = Some(provider);
        file.account = Some(ConnectedAccount {
            provider,
            account_id: account.account_id.clone(),
            email: account.email.clone(),
            display_name: account.display_name.clone(),
            backend: choice.backend,
            enabled: true,
            revoked: false,
            config: Some(ProviderConfig::S3(config)),
        });
        Ok(())
    })?;
    state::update(|state| state.adopt_account(&account.account_id))?;
    crate::app_usage::feature_event(
        "sync.connect",
        "sync.connect",
        "sync",
        Some(true),
        None,
        &[],
    );
    Ok(ConnectDone {
        email: account.email,
    })
}

#[tauri::command]
pub async fn cloud_connect_begin(
    provider: Option<ProviderKind>,
    paste: bool,
) -> Result<ConnectBegin, String> {
    let provider = provider.unwrap_or_default();
    let config = provider.oauth().ok_or_else(|| {
        AppError::new("cloud.server")
            .detail("this provider doesn't sign in through the browser")
            .to_string()
    })?;
    {
        let mut live = flows()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        for (_, flow) in live.drain() {
            stop_flow(flow);
        }
    }
    let pkce = PkceFlow::generate();
    let locale = crate::i18n::current();
    let locale = (locale != "en").then(|| locale.replace('-', "_"));
    let (redirect, listener, paste) = if paste && config.paste {
        (None, None, true)
    } else {
        let pages = LoopbackPages {
            lang: crate::i18n::current().into(),
            success: crate::i18n::t("cloud.connectedPage"),
            failure: crate::i18n::t("cloud.failedPage"),
        };
        match bind_loopback(config.callback, pkce.state.clone(), pages).await {
            Ok(listener) => (
                Some(redirect_uri(&config, listener.port)),
                Some(listener),
                false,
            ),
            Err(OAuthError::NoPort) if config.paste => (None, None, true),
            Err(error) => return Err(app_error(&error)),
        }
    };
    let auth_url = authorize_url(&config, &pkce, redirect.as_deref(), locale.as_deref());
    let flow_id = pkce.state.clone();
    let shutdown = listener.as_ref().map(LoopbackListener::shutdown_handle);
    flows()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .insert(
            flow_id.clone(),
            Flow {
                provider,
                pkce,
                redirect,
                listener,
                shutdown,
            },
        );
    crate::app_usage::feature_event(
        "sync.connect",
        "sync.connect",
        "sync",
        Some(true),
        None,
        &[],
    );
    Ok(ConnectBegin {
        flow_id,
        auth_url,
        paste,
    })
}

#[tauri::command]
pub async fn cloud_connect_wait(flow_id: String) -> Result<ConnectDone, String> {
    let listener = {
        let mut live = flows()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let flow = live
            .get_mut(&flow_id)
            .ok_or_else(|| AppError::new("cloud.sign_in_cancelled").to_string())?;
        flow.listener
            .take()
            .ok_or_else(|| AppError::new("cloud.sign_in_cancelled").to_string())?
    };
    let mut listener = listener;
    let code = match listener.wait(CONNECT_TIMEOUT).await {
        Ok(code) => code,
        Err(error) => {
            listener.finish(false).await;
            flows()
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .remove(&flow_id);
            return Err(app_error(&error));
        }
    };
    let connected = async {
        let flow = flows()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&flow_id)
            .ok_or_else(|| AppError::new("cloud.sign_in_cancelled").to_string())?;
        let tokens = auth_client(flow.provider)?
            .exchange_code(&code, flow.pkce.verifier(), flow.redirect.as_deref())
            .await
            .map_err(|error| app_error(&error))?;
        finish_connect(flow.provider, tokens).await
    }
    .await;
    listener.finish(connected.is_ok()).await;
    connected
}

#[tauri::command]
pub async fn cloud_connect_paste(flow_id: String, code: String) -> Result<ConnectDone, String> {
    let flow = flows()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .remove(&flow_id)
        .ok_or_else(|| AppError::new("cloud.code_invalid").to_string())?;
    if flow.listener.is_some() || flow.redirect.is_some() {
        stop_flow(flow);
        return Err(AppError::new("cloud.code_invalid").into());
    }
    let code = match extract_pasted_code(&code, &flow.pkce.state) {
        Ok(code) => code,
        Err(error) => {
            flows()
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .insert(flow_id, flow);
            return Err(app_error(&error));
        }
    };
    let client = match auth_client(flow.provider) {
        Ok(client) => client,
        Err(error) => {
            stop_flow(flow);
            return Err(error);
        }
    };
    let tokens = match client
        .exchange_code(&code, flow.pkce.verifier(), None)
        .await
    {
        Ok(tokens) => tokens,
        Err(error) => {
            flows()
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .insert(flow_id, flow);
            return Err(app_error(&error));
        }
    };
    finish_connect(flow.provider, tokens).await
}

#[tauri::command]
pub fn cloud_connect_cancel(flow_id: String) {
    let flow = flows()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .remove(&flow_id);
    if let Some(flow) = flow {
        stop_flow(flow);
    }
}

async fn library_projects() -> Vec<crate::project::ProjectInfo> {
    tauri::async_runtime::spawn_blocking(|| {
        crate::project::list_projects_blocking().unwrap_or_default()
    })
    .await
    .unwrap_or_default()
}

fn split_library(
    projects: Vec<crate::project::ProjectInfo>,
) -> (Vec<crate::project::ProjectInfo>, usize) {
    let mut library = Vec::new();
    let mut linked = 0;
    for project in projects {
        match project.location {
            crate::project_availability::ProjectLocationInfo::Library
                if !project.recovery_pending =>
            {
                library.push(project);
            }
            crate::project_availability::ProjectLocationInfo::Library => {}
            crate::project_availability::ProjectLocationInfo::Linked { .. } => linked += 1,
        }
    }
    (library, linked)
}

fn project_mode(entry: Option<&ProjectState>) -> &'static str {
    match entry {
        Some(entry) if entry.removed_by.is_some() => "removed",
        Some(entry) if entry.paused => "pause",
        Some(entry) if entry.hold.is_some() => "held",
        _ => "sync",
    }
}

fn local_view(
    project: &crate::project::ProjectInfo,
    entry: Option<&ProjectState>,
    cloud: Option<ProjectId>,
) -> CloudProjectView {
    CloudProjectView {
        local_id: Some(project.id.clone()),
        cloud_id: cloud.map(|id| id.to_string()).unwrap_or_default(),
        name: project.name.clone(),
        mode: project_mode(entry),
        last_synced_ms: entry.map_or(0, |entry| entry.last_synced_ms),
        size_bytes: entry.map_or(0, |entry| entry.base.values().map(|base| base.size).sum()),
        error: entry.and_then(|entry| entry.last_error.clone()),
        conflicts: entry.map_or(0, |entry| entry.conflicts),
        skipped: entry.map_or(0, |entry| entry.skipped),
        hold: entry.and_then(|entry| entry.hold),
        recycled: false,
        removed_by: entry.and_then(|entry| entry.removed_by.clone()),
        skipped_files: entry.map_or_else(Vec::new, |entry| entry.skipped_files.clone()),
        conflict_copies: entry.map_or_else(Vec::new, |entry| entry.conflict_copies.clone()),
        pending_files: None,
        uploading_from: None,
    }
}

#[tauri::command]
pub async fn cloud_state() -> Result<CloudStateView, String> {
    let Some(file) = read_connection()? else {
        return Ok(disconnected_view(computer_name(), None, None));
    };
    let Some(account) = file.account.clone() else {
        // Records written before last_provider was kept: the sync state still
        // names the account that synced last.
        let last_provider = file.last_provider.or_else(|| {
            state::read(|engine_state| {
                engine_state
                    .account
                    .as_deref()
                    .and_then(ProviderKind::of_account_key)
            })
            .ok()
            .flatten()
        });
        return Ok(disconnected_view(
            file.device_name,
            file.last_email,
            last_provider,
        ));
    };
    let (library, linked_count) = split_library(library_projects().await);
    let bindings = crate::project_ids::all_bindings().unwrap_or_default();
    let (projects, last_synced_ms, last_error, quota_full) = state::read(|engine_state| {
        let projects: Vec<CloudProjectView> = library
            .iter()
            .map(|project| {
                let entry = engine_state.projects.get(&project.id);
                let cloud = entry.and_then(|entry| entry.cloud).or_else(|| {
                    bindings.get(&project.id).map(|binding| {
                        binding
                            .cloud
                            .get(&account.account_id)
                            .copied()
                            .unwrap_or(binding.project)
                    })
                });
                local_view(project, entry, cloud)
            })
            .collect();
        (
            projects,
            engine_state.last_synced_ms,
            engine_state.last_error.clone(),
            engine_state.quota_full,
        )
    })
    .unwrap_or_else(|_| {
        (
            library
                .iter()
                .map(|project| local_view(project, None, None))
                .collect(),
            0,
            None,
            false,
        )
    });
    Ok(CloudStateView {
        provider: Some(account.provider),
        status: if account.revoked {
            "revoked"
        } else {
            "connected"
        },
        email: Some(account.email),
        display_name: Some(account.display_name),
        device_name: file.device_name,
        enabled: account.enabled,
        last_email: file.last_email,
        last_provider: file.last_provider,
        last_synced_ms,
        last_error,
        quota_full,
        linked_count,
        projects,
    })
}

fn known_cloud_ids(
    engine_state: &EngineState,
    bindings: &BTreeMap<String, crate::project_ids::ProjectBinding>,
    library: &[crate::project::ProjectInfo],
    account_id: &str,
) -> BTreeSet<ProjectId> {
    let mut known: BTreeSet<ProjectId> = BTreeSet::new();
    for project in library {
        if let Some(cloud) = engine_state
            .projects
            .get(&project.id)
            .and_then(|entry| entry.cloud)
        {
            known.insert(cloud);
        }
        if let Some(binding) = bindings.get(&project.id) {
            known.insert(
                binding
                    .cloud
                    .get(account_id)
                    .copied()
                    .unwrap_or(binding.project),
            );
        }
    }
    known
}

async fn remote_listing(
    store: &AnyStore,
    account_id: &str,
    known: &BTreeSet<ProjectId>,
) -> Result<Vec<engine::RemoteProject>, RoundError> {
    let (mut cache, cursor) = {
        let mut held = details_cache()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if held.account != account_id {
            *held = DetailsCache {
                account: account_id.to_string(),
                ..DetailsCache::default()
            };
        }
        (std::mem::take(&mut held.projects), held.cursor.take())
    };
    let next = match cursor {
        Some(cursor) => match store.changes(&cursor).await {
            Ok(changes) => {
                for cloud in changed_clouds(&changes.paths) {
                    cache.remove(&cloud);
                }
                Some(changes.cursor)
            }
            Err(_) => {
                cache.clear();
                store.latest_cursor("/projects").await.ok().flatten()
            }
        },
        None => match store.latest_cursor("/projects").await {
            Ok(Some(cursor)) => {
                cache.clear();
                Some(cursor)
            }
            Ok(None) => {
                engine::drop_changed_projects(store, &mut cache).await;
                None
            }
            Err(_) => {
                cache.clear();
                None
            }
        },
    };
    let listed = engine::list_remote_projects(store, known, &mut cache).await;
    let mut held = details_cache()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if held.account == account_id {
        held.projects = cache;
        held.cursor = if listed.is_ok() { next } else { None };
    }
    listed
}

fn remote_view(
    project: engine::RemoteProject,
    bindings: &BTreeMap<String, crate::project_ids::ProjectBinding>,
    recycled: &BTreeSet<String>,
) -> CloudProjectView {
    let bound = bindings.iter().find(|(_, binding)| {
        binding.project == project.cloud
            || binding.cloud.values().any(|cloud| *cloud == project.cloud)
    });
    CloudProjectView {
        local_id: None,
        cloud_id: project.cloud.to_string(),
        name: project.name,
        mode: "download",
        last_synced_ms: project.stamp_ms,
        size_bytes: project.size,
        error: None,
        conflicts: 0,
        skipped: 0,
        hold: None,
        recycled: bound.is_some_and(|(local_id, _)| recycled.contains(local_id)),
        removed_by: None,
        skipped_files: Vec::new(),
        conflict_copies: Vec::new(),
        pending_files: project.pending,
        uploading_from: project.pending.and(project.device),
    }
}

#[tauri::command]
pub async fn cloud_details() -> Result<CloudDetailsView, String> {
    let (_, account) = connected_account()?;
    if account.revoked {
        return Ok(CloudDetailsView {
            space: None,
            remote: Vec::new(),
            error: Some(AppError::new("cloud.revoked").into()),
        });
    }
    let store = match active_store(&account).await {
        Ok(store) => store,
        Err(error) => {
            return Ok(CloudDetailsView {
                space: None,
                remote: Vec::new(),
                error: Some(error),
            })
        }
    };
    let space = store
        .space()
        .await
        .ok()
        .flatten()
        .map(|space| CloudSpaceView {
            used: space.used,
            allocated: space.allocated,
        });
    let engine_state = state::snapshot().unwrap_or_default();
    let (library, _) = split_library(library_projects().await);
    let bindings = crate::project_ids::all_bindings().unwrap_or_default();
    let known = known_cloud_ids(&engine_state, &bindings, &library, &account.account_id);
    let recycled: BTreeSet<String> = crate::storage::list_recycled_projects()
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|entry| entry.project_id)
        .collect();
    let (remote, error) = match remote_listing(&store, &account.account_id, &known).await {
        Ok(remote) => (remote, None),
        Err(error) => {
            note_error(&error, &account.account_id);
            (Vec::new(), Some(error.to_app_error()))
        }
    };
    Ok(CloudDetailsView {
        space,
        remote: remote
            .into_iter()
            .map(|project| remote_view(project, &bindings, &recycled))
            .collect(),
        error,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisconnectDone {
    remote_revoked: bool,
}

#[tauri::command]
pub async fn cloud_disconnect() -> Result<DisconnectDone, String> {
    let _gate = tokio::time::timeout(Duration::from_secs(30), action_gate())
        .await
        .ok();
    let Some(file) = read_connection()? else {
        return Ok(DisconnectDone {
            remote_revoked: true,
        });
    };
    let mut remote_revoked = true;
    if let Some(account) = file.account.clone() {
        if !account.revoked && account.provider.oauth().is_some() {
            let token = access_token(&account.account_id).await;
            remote_revoked = match (token, auth_client(account.provider)) {
                (Ok(token), Ok(client)) => client.revoke(&token).await.is_ok(),
                _ => false,
            };
        }
        let secret = account.provider.secret_account();
        let current = crate::secrets::cloud_secret_backend().backend;
        let _ = crate::secrets::delete_cloud_secret(secret, account.backend);
        if current != account.backend {
            let _ = crate::secrets::delete_cloud_secret(secret, current);
        }
    }
    clear_token_cache();
    update_connection(|file| {
        if let Some(account) = file.account.take() {
            file.last_email = Some(account.email);
            file.last_provider = Some(account.provider);
        }
        Ok(())
    })?;
    Ok(DisconnectDone { remote_revoked })
}

async fn stop_sweep() -> Option<tokio::sync::MutexGuard<'static, ()>> {
    tokio::time::timeout(Duration::from_secs(30), action_gate())
        .await
        .ok()
}

#[tauri::command]
pub async fn cloud_set_enabled(on: bool) -> Result<(), String> {
    let _gate = if on { None } else { stop_sweep().await };
    update_connection(|file| {
        let account = file.account.as_mut().ok_or_else(not_connected)?;
        account.enabled = on;
        Ok(())
    })
}

#[tauri::command]
pub fn cloud_set_device_name(name: String) -> Result<(), String> {
    let name = validate_device_name(&name)?;
    update_connection(|file| {
        file.device_name = name;
        Ok(())
    })
}

fn cloud_id_for(local_id: &str, root: &Path, account_id: &str) -> Result<ProjectId, String> {
    let binding = crate::project_ids::ensure(local_id, root)?;
    if let Some(cloud) = binding.cloud.get(account_id) {
        return Ok(*cloud);
    }
    crate::project_ids::set_cloud(local_id, account_id, Some(binding.project))?;
    Ok(binding.project)
}

async fn cloud_id_off_thread(
    local_id: &str,
    root: &Path,
    account_id: &str,
) -> Result<ProjectId, String> {
    let local_id = local_id.to_string();
    let root = root.to_path_buf();
    let account_id = account_id.to_string();
    tauri::async_runtime::spawn_blocking(move || cloud_id_for(&local_id, &root, &account_id))
        .await
        .map_err(|error| plain_error(error.to_string()))?
}

fn library_root(local_id: &str) -> Result<PathBuf, String> {
    if !library_has(local_id) {
        return Err(AppError::new("cloud.not_found").into());
    }
    crate::paths::project_dir(local_id)
}

struct ProjectRun {
    outcome: SyncOutcome,
    error: Option<RoundError>,
}

struct RunTarget<'a> {
    account_id: &'a str,
    local_id: &'a str,
    root: PathBuf,
    cloud: ProjectId,
}

fn same_account(state: &EngineState, account_id: &str) -> bool {
    state.account.as_deref() == Some(account_id)
}

fn pending_hook(account_id: &str, local_id: &str) -> engine::PendingHook {
    let account_id = account_id.to_string();
    let local_id = local_id.to_string();
    Arc::new(move |pending: &[PendingDelete]| {
        let _ = state::update(|state| {
            if !same_account(state, &account_id) {
                return;
            }
            let entry = state.projects.entry(local_id.clone()).or_default();
            for delete in pending {
                if !entry
                    .pending_deletes
                    .iter()
                    .any(|known| known.path == delete.path)
                {
                    entry.pending_deletes.push(delete.clone());
                }
            }
        });
    })
}

fn base_hook(account_id: &str, local_id: &str) -> engine::BaseHook {
    let account_id = account_id.to_string();
    let local_id = local_id.to_string();
    Arc::new(move |changes: &[(String, Option<state::BaseEntry>)]| {
        let _ = state::update(|state| {
            if !same_account(state, &account_id) {
                return;
            }
            let entry = state.projects.entry(local_id.clone()).or_default();
            for (path, agreed) in changes {
                let folded = oleafly_core::portable::fold(path);
                entry
                    .base
                    .retain(|known, _| oleafly_core::portable::fold(known) != folded);
                if let Some(agreed) = agreed {
                    entry.base.insert(path.clone(), agreed.clone());
                }
            }
        });
    })
}

fn store_round(
    target: &RunTarget<'_>,
    result: &engine::RoundResult,
    error_text: Option<String>,
) -> Result<(), String> {
    state::update(|state| {
        if !same_account(state, target.account_id) {
            return;
        }
        state.hlc = state.hlc.max(result.hlc);
        let entry = state
            .projects
            .entry(target.local_id.to_string())
            .or_default();
        let paused = entry.paused || result.project.paused;
        *entry = ProjectState {
            paused,
            last_error: error_text,
            ..result.project.clone()
        };
    })
}

async fn run_project<S: CloudStore>(
    store: &S,
    context: &SyncContext,
    target: RunTarget<'_>,
    options: &RoundOptions,
) -> Result<ProjectRun, String> {
    let (staging, trash) = cloud_dirs()?;
    let env = RoundEnv {
        root: target.root.clone(),
        staging,
        trash,
        lock_id: Some(target.local_id.to_string()),
        persist_pending: Some(pending_hook(target.account_id, target.local_id)),
        persist_base: Some(base_hook(target.account_id, target.local_id)),
    };
    for attempt in 1..=ROUND_ATTEMPTS {
        let (ours, previous, hlc) = state::read(|state| {
            (
                same_account(state, target.account_id),
                state
                    .projects
                    .get(target.local_id)
                    .cloned()
                    .unwrap_or_default(),
                state.hlc,
            )
        })?;
        if !ours {
            return Ok(ProjectRun {
                outcome: SyncOutcome::default(),
                error: Some(RoundError::Store(StoreError::Network(
                    "the cloud account changed".into(),
                ))),
            });
        }
        match engine::sync_project(store, &env, context, target.cloud, &previous, hlc, options)
            .await
        {
            Ok(result) => {
                let conflict =
                    matches!(result.error, Some(RoundError::Store(StoreError::Conflict)));
                let retry = conflict && attempt < ROUND_ATTEMPTS;
                let error_text = if retry {
                    None
                } else {
                    result
                        .error
                        .as_ref()
                        .map(RoundError::to_app_error)
                        .or_else(|| {
                            result
                                .outcome
                                .quota_hit
                                .then(|| AppError::new("cloud.quota_full").into())
                        })
                };
                store_round(&target, &result, error_text)?;
                if retry {
                    continue;
                }
                if let Some(error) = &result.error {
                    note_error(error, target.account_id);
                }
                return Ok(ProjectRun {
                    outcome: result.outcome,
                    error: result.error,
                });
            }
            Err(error) => {
                note_error(&error, target.account_id);
                let text = error.to_app_error();
                state::update(|state| {
                    if !same_account(state, target.account_id) {
                        return;
                    }
                    let entry = state
                        .projects
                        .entry(target.local_id.to_string())
                        .or_default();
                    entry.last_error = Some(text.clone());
                    entry.remote_dirty = true;
                })?;
                return Ok(ProjectRun {
                    outcome: SyncOutcome::default(),
                    error: Some(error),
                });
            }
        }
    }
    Ok(ProjectRun {
        outcome: SyncOutcome::default(),
        error: Some(RoundError::Store(StoreError::Conflict)),
    })
}

fn dirty_keys(dirty: Option<Vec<DirtyFile>>) -> BTreeMap<String, BTreeSet<String>> {
    let mut grouped: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for file in dirty.unwrap_or_default().into_iter().take(10_000) {
        let path = file.path.trim_start_matches('/').replace('\\', "/");
        grouped
            .entry(file.local_id)
            .or_default()
            .insert(oleafly_core::portable::fold(&path));
    }
    grouped
}

fn changed_clouds(paths: &[String]) -> BTreeSet<ProjectId> {
    paths
        .iter()
        .filter_map(|path| path.strip_prefix("/projects/"))
        .filter_map(|rest| rest.split('/').next())
        .filter_map(|id| ProjectId::parse(id).ok())
        .collect()
}

async fn mark_remote_changes<S: CloudStore>(
    store: &S,
    account_id: &str,
    cursor: Option<String>,
) -> Result<(), RoundError> {
    let mut layout_changed = false;
    let (all, changed, next) = match cursor {
        Some(cursor) => match store.changes(&cursor).await {
            Ok(changes) => {
                layout_changed = changes
                    .paths
                    .iter()
                    .any(|path| path.eq_ignore_ascii_case(layout::LAYOUT_REMOTE));
                (false, changed_clouds(&changes.paths), Some(changes.cursor))
            }
            Err(StoreError::Reset) => (
                true,
                BTreeSet::new(),
                store.latest_cursor("/projects").await?,
            ),
            Err(error) => return Err(error.into()),
        },
        None => (
            true,
            BTreeSet::new(),
            store.latest_cursor("/projects").await?,
        ),
    };
    state::update(|state| {
        if !same_account(state, account_id) {
            return;
        }
        if next.is_some() || all {
            state.cursor = next;
        }
        if all || layout_changed {
            state.layout.changes += 1;
        }
        for project in state.projects.values_mut() {
            if all || project.cloud.is_some_and(|cloud| changed.contains(&cloud)) {
                project.remote_dirty = true;
            }
        }
    })
    .map_err(RoundError::Local)
}

async fn free_space<S: CloudStore>(store: &S, quota_full: bool) -> Option<u64> {
    if !quota_full {
        return None;
    }
    let space = store.space().await.ok()??;
    (space.allocated > 0).then(|| space.allocated.saturating_sub(space.used))
}

async fn retry_removals<S: CloudStore>(store: &S, account_id: &str) {
    let pending: Vec<(String, ProjectId)> = state::read(|state| {
        state
            .projects
            .iter()
            .filter(|(_, entry)| entry.remove_pending)
            .filter_map(|(local_id, entry)| entry.cloud.map(|cloud| (local_id.clone(), cloud)))
            .collect()
    })
    .unwrap_or_default();
    for (local_id, cloud) in pending {
        if engine::delete_project_folder(store, cloud).await.is_ok() {
            let _ = state::update(|state| {
                if !same_account(state, account_id) {
                    return;
                }
                if let Some(entry) = state.projects.get_mut(&local_id) {
                    entry.remove_pending = false;
                }
            });
        }
    }
}

struct Sweep {
    reports: Vec<SyncProjectReport>,
    checked: Vec<String>,
    error: Option<RoundError>,
    quota_hit: bool,
}

async fn sweep_library(
    store: &AnyStore,
    file: &ConnectionFile,
    account: &ConnectedAccount,
    dirty: &BTreeMap<String, BTreeSet<String>>,
    free_bytes: Option<u64>,
) -> Result<Sweep, String> {
    let mut allow_uploads = free_bytes.is_none_or(|free| free > MIN_FREE_BYTES);
    let (library, _) = split_library(library_projects().await);
    let mut sweep = Sweep {
        reports: Vec::new(),
        checked: Vec::new(),
        error: None,
        quota_hit: !allow_uploads,
    };
    for project in library {
        if preempted() || !in_use(&account.account_id) {
            break;
        }
        let skip = state::read(|state| {
            state
                .projects
                .get(&project.id)
                .is_some_and(|entry| entry.paused || entry.removed_by.is_some())
        })?;
        if skip {
            continue;
        }
        let root = match crate::paths::project_dir(&project.id) {
            Ok(root) => root,
            Err(error) => {
                sweep
                    .reports
                    .push(SyncProjectReport::failed(&project.id, plain_error(error)));
                continue;
            }
        };
        let cloud = match cloud_id_off_thread(&project.id, &root, &account.account_id).await {
            Ok(cloud) => cloud,
            Err(error) => {
                sweep
                    .reports
                    .push(SyncProjectReport::failed(&project.id, plain_error(error)));
                continue;
            }
        };
        let context = SyncContext {
            device: file.device_id,
            device_name: file.device_name.clone(),
            fallback_name: project.name.clone(),
        };
        let options = RoundOptions {
            allow_uploads,
            free_bytes: free_bytes.filter(|_| allow_uploads),
            dirty: dirty.get(&project.id).cloned().unwrap_or_default(),
            cancel: Some(preempt_flag().clone()),
            ..RoundOptions::default()
        };
        let target = RunTarget {
            account_id: &account.account_id,
            local_id: &project.id,
            root,
            cloud,
        };
        let run = run_project(store, &context, target, &options).await?;
        if run.outcome.quota_hit {
            sweep.quota_hit = true;
            allow_uploads = false;
        }
        if run.outcome.unchanged && run.error.is_none() {
            sweep.checked.push(project.id.clone());
            continue;
        }
        if run.error.is_none() {
            sweep.checked.push(project.id.clone());
        }
        let ends = run.error.as_ref().is_some_and(RoundError::ends_round);
        sweep.reports.push(SyncProjectReport::from_outcome(
            &project.id,
            &run.outcome,
            run.error.as_ref().map(RoundError::to_app_error),
        ));
        if ends {
            sweep.error = run.error;
            break;
        }
    }
    Ok(sweep)
}

#[tauri::command]
pub async fn cloud_sync_now(dirty: Option<Vec<DirtyFile>>) -> Result<SyncReport, String> {
    let _gate = sync_gate().lock().await;
    let (file, account) = require_usable()?;
    state::update(|state| state.adopt_account(&account.account_id))?;
    let store = match active_store(&account).await {
        Ok(store) => store,
        Err(error) => {
            state::update(|state| state.last_error = Some(error.clone()))?;
            return Ok(SyncReport {
                projects: Vec::new(),
                last_synced_ms: 0,
                error: Some(error),
            });
        }
    };
    if let Ok((staging, trash)) = cloud_dirs() {
        let _ = tauri::async_runtime::spawn_blocking(move || {
            engine::sweep_staging(&staging);
            engine::sweep_trash(&trash);
        })
        .await;
    }
    let (cursor, quota_full) = state::read(|state| (state.cursor.clone(), state.quota_full))?;
    if let Err(error) = mark_remote_changes(&store, &account.account_id, cursor).await {
        if error.ends_round() {
            note_error(&error, &account.account_id);
            let text = error.to_app_error();
            state::update(|state| state.last_error = Some(text.clone()))?;
            return Ok(SyncReport {
                projects: Vec::new(),
                last_synced_ms: 0,
                error: Some(text),
            });
        }
        state::update(|state| {
            state.cursor = None;
            state.layout.changes += 1;
            for project in state.projects.values_mut() {
                project.remote_dirty = true;
            }
        })?;
    }
    layout::sync(&store, &account.account_id).await;
    retry_removals(&store, &account.account_id).await;
    let free_bytes = free_space(&store, quota_full).await;
    let dirty = dirty_keys(dirty);
    let sweep = sweep_library(&store, &file, &account, &dirty, free_bytes).await?;
    if sweep.error.is_none() {
        layout::sync(&store, &account.account_id).await;
    }
    let bound = crate::project_ids::all_bindings().ok();
    let finished = now_ms();
    let round_text = sweep
        .error
        .as_ref()
        .map(RoundError::to_app_error)
        .or_else(|| {
            sweep
                .quota_hit
                .then(|| AppError::new("cloud.quota_full").into())
        });
    state::update(|state| {
        if !same_account(state, &account.account_id) {
            return;
        }
        state.quota_full = sweep.quota_hit;
        state.last_error = round_text.clone();
        if sweep.error.is_none() {
            state.last_synced_ms = finished;
        }
        for local_id in &sweep.checked {
            if let Some(entry) = state.projects.get_mut(local_id) {
                entry.last_synced_ms = finished;
            }
        }
        if let Some(bound) = &bound {
            state
                .projects
                .retain(|local_id, _| bound.contains_key(local_id));
        }
    })?;
    if sweep.error.is_none() {
        crate::app_usage::feature("sync.run");
    }
    Ok(SyncReport {
        projects: sweep.reports,
        last_synced_ms: if sweep.error.is_none() { finished } else { 0 },
        error: round_text,
    })
}

#[tauri::command]
pub async fn cloud_project_set_mode(local_id: String, mode: String) -> Result<(), String> {
    let paused = match mode.as_str() {
        "sync" => false,
        "pause" => true,
        _ => {
            return Err(AppError::new("cloud.server")
                .detail("unknown sync mode")
                .into())
        }
    };
    let removed = state::read(|state| {
        state
            .projects
            .get(&local_id)
            .is_some_and(|entry| entry.removed_by.is_some())
    })?;
    let _stopped = if paused { stop_sweep().await } else { None };
    if !paused && removed {
        let _gate = action_gate().await;
        let (_, account) = require_usable()?;
        let root = library_root(&local_id)?;
        let cloud = cloud_id_off_thread(&local_id, &root, &account.account_id).await?;
        let store = active_store(&account).await?;
        store
            .delete(&engine::tombstone_remote(cloud), None)
            .await
            .map_err(|error| error.to_app_error())?;
    }
    state::update(|state| {
        let entry = state.projects.entry(local_id).or_default();
        entry.paused = paused;
        if !paused {
            entry.removed_by = None;
            entry.remove_pending = false;
            entry.remote_dirty = true;
            entry.last_error = None;
        }
    })
}

async fn forced_round(
    local_id: &str,
    dirty: Option<Vec<DirtyFile>>,
    options: RoundOptions,
) -> Result<SyncProjectReport, String> {
    let _gate = action_gate().await;
    let (file, account) = require_usable()?;
    state::update(|state| state.adopt_account(&account.account_id))?;
    let root = library_root(local_id)?;
    let cloud = cloud_id_off_thread(local_id, &root, &account.account_id).await?;
    let store = active_store(&account).await?;
    let context = SyncContext {
        device: file.device_id,
        device_name: file.device_name.clone(),
        fallback_name: local_id.to_string(),
    };
    let options = RoundOptions {
        allow_uploads: true,
        dirty: dirty_keys(dirty).remove(local_id).unwrap_or_default(),
        ..options
    };
    let target = RunTarget {
        account_id: &account.account_id,
        local_id,
        root,
        cloud,
    };
    let run = run_project(&store, &context, target, &options).await?;
    Ok(SyncProjectReport::from_outcome(
        local_id,
        &run.outcome,
        run.error.as_ref().map(RoundError::to_app_error),
    ))
}

#[tauri::command]
pub async fn cloud_project_resolve_hold(
    local_id: String,
    choice: String,
    dirty: Option<Vec<DirtyFile>>,
) -> Result<SyncProjectReport, String> {
    let (allow_mass_delete, restore_deleted) = match choice.as_str() {
        "restore" => (false, true),
        "delete" => (true, false),
        _ => {
            return Err(AppError::new("cloud.server")
                .detail("unknown choice")
                .into())
        }
    };
    forced_round(
        &local_id,
        dirty,
        RoundOptions {
            allow_mass_delete,
            restore_deleted,
            ..RoundOptions::default()
        },
    )
    .await
}

#[tauri::command]
pub async fn cloud_project_replace_remote(
    local_id: String,
    dirty: Option<Vec<DirtyFile>>,
) -> Result<SyncProjectReport, String> {
    forced_round(
        &local_id,
        dirty,
        RoundOptions {
            replace_remote: true,
            ..RoundOptions::default()
        },
    )
    .await
}

#[tauri::command]
pub fn cloud_project_dismiss_conflicts(local_id: String) -> Result<(), String> {
    state::update(|state| {
        if let Some(entry) = state.projects.get_mut(&local_id) {
            entry.conflict_copies.clear();
            entry.conflicts = 0;
        }
    })
}

async fn write_tombstone(
    store: &AnyStore,
    cloud: ProjectId,
    device_name: &str,
) -> Result<(), String> {
    let tombstone = engine::Tombstone {
        device: device_name.to_string(),
        at_ms: now_ms(),
    };
    let bytes = serde_json::to_vec(&tombstone).map_err(|error| plain_error(error.to_string()))?;
    store
        .put(
            &engine::tombstone_remote(cloud),
            bytes,
            WriteMode::Overwrite,
        )
        .await
        .map(|_| ())
        .map_err(|error| error.to_app_error())
}

#[tauri::command]
pub async fn cloud_project_remove(local_id: String) -> Result<(), String> {
    let _gate = action_gate().await;
    let (file, account) = require_usable()?;
    let root = library_root(&local_id)?;
    let cloud = cloud_id_off_thread(&local_id, &root, &account.account_id).await?;
    let store = active_store(&account).await?;
    write_tombstone(&store, cloud, &file.device_name).await?;
    state::update(|state| {
        let entry = state.projects.entry(local_id.clone()).or_default();
        *entry = ProjectState {
            cloud: Some(cloud),
            paused: true,
            removed_by: Some(file.device_name.clone()),
            remote_dirty: false,
            remove_pending: true,
            ..ProjectState::default()
        };
    })?;
    if engine::delete_project_folder(&store, cloud).await.is_ok() {
        state::update(|state| {
            if let Some(entry) = state.projects.get_mut(&local_id) {
                entry.remove_pending = false;
            }
        })?;
    }
    Ok(())
}

#[tauri::command]
pub async fn cloud_remove_remote(cloud_id: String) -> Result<(), String> {
    let _gate = action_gate().await;
    let (file, account) = require_usable()?;
    let cloud =
        ProjectId::parse(&cloud_id).map_err(|_| AppError::new("cloud.not_found").to_string())?;
    let local = crate::project_ids::bound_local_id(cloud)?.filter(|local_id| library_has(local_id));
    if local.is_some() {
        return Err(AppError::new("cloud.server")
            .detail("this project is on this computer")
            .into());
    }
    let store = active_store(&account).await?;
    write_tombstone(&store, cloud, &file.device_name).await?;
    engine::delete_project_folder(&store, cloud)
        .await
        .map_err(|error| error.to_app_error())?;
    details_cache()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .projects
        .remove(&cloud);
    Ok(())
}

pub(crate) fn library_has(local_id: &str) -> bool {
    crate::paths::projects_root()
        .map(|root| root.join(local_id).join("project.json").is_file())
        .unwrap_or(false)
        && crate::project_location::locate(local_id)
            .is_ok_and(|location| location.kind == crate::project_location::ProjectKind::Library)
}

async fn restore_from_recycle_bin(
    local_id: &str,
    app_state: tauri::State<'_, crate::state::AppState>,
) -> Result<Option<String>, String> {
    let recycled = crate::storage::list_recycled_projects()
        .await
        .unwrap_or_default()
        .into_iter()
        .filter(|entry| entry.project_id == local_id)
        .max_by_key(|entry| entry.deleted_at);
    let Some(entry) = recycled else {
        return Ok(None);
    };
    let restored = crate::storage::restore_recycled_project(entry.id, app_state).await?;
    state::update(|state| {
        let project = state.projects.entry(restored.clone()).or_default();
        project.remote_dirty = true;
        project.paused = false;
        project.removed_by = None;
    })?;
    Ok(Some(restored))
}

fn download_error(cloud: ProjectId, account_id: &str, error: RoundError) -> String {
    note_error(&error, account_id);
    let _ = crate::project::append_app_log(format!("cloud download of {cloud} stopped: {error}"));
    match error {
        RoundError::Store(StoreError::Verify(detail)) => AppError::new("cloud.download_missing")
            .detail(detail)
            .into(),
        other => other.to_app_error(),
    }
}

#[tauri::command]
pub async fn cloud_download_project(
    cloud_id: String,
    app_state: tauri::State<'_, crate::state::AppState>,
) -> Result<DownloadDone, String> {
    let _gate = action_gate().await;
    let (_, account) = require_usable()?;
    let cloud =
        ProjectId::parse(&cloud_id).map_err(|_| AppError::new("cloud.not_found").to_string())?;
    if let Some(local_id) = crate::project_ids::bound_local_id(cloud)? {
        if library_has(&local_id) {
            return Ok(DownloadDone {
                local_id,
                restored: false,
            });
        }
        if let Some(restored) = restore_from_recycle_bin(&local_id, app_state).await? {
            return Ok(DownloadDone {
                local_id: restored,
                restored: true,
            });
        }
        let linked = crate::project_location::locate(&local_id)
            .is_ok_and(|location| location.kind != crate::project_location::ProjectKind::Library);
        if !linked {
            crate::project_ids::forget(&local_id)?;
            state::update(|state| {
                state.projects.remove(&local_id);
            })?;
        }
    }
    let store = active_store(&account).await?;
    let (staging, _) = cloud_dirs()?;
    let projects_root = crate::paths::projects_root()?;
    let reservation =
        crate::project::reserve_unique_project_directory_adopting(&projects_root, cloud)?;
    crate::trust::mark_library_restricted(reservation.project_id())?;
    let downloaded = match engine::download_into(&store, cloud, reservation.path(), &staging).await
    {
        Ok(Some(downloaded)) => downloaded,
        Ok(None) => {
            drop(reservation);
            return Err(AppError::new("cloud.not_found").into());
        }
        Err(error) => {
            drop(reservation);
            return Err(download_error(cloud, &account.account_id, error));
        }
    };
    let local_id = tauri::async_runtime::spawn_blocking(move || reservation.commit())
        .await
        .map_err(|error| plain_error(error.to_string()))??;
    crate::project_ids::set_cloud(&local_id, &account.account_id, Some(cloud))?;
    let meta_base = engine::read_meta_value(&projects_root.join(&local_id))
        .map(|value| super::merge::portable_meta(&value));
    state::update(|state| {
        state.hlc = state
            .hlc
            .max(engine::plausible_hlc(downloaded.version.stamp.hlc.raw()));
        let entry = state.projects.entry(local_id.clone()).or_default();
        *entry = ProjectState {
            cloud: Some(cloud),
            base: downloaded.base.clone(),
            meta_base: meta_base.clone(),
            remote_rev: (!downloaded.stale).then(|| downloaded.rev.clone()),
            remote_dirty: downloaded.stale,
            last_synced_ms: now_ms(),
            skipped: downloaded.skipped,
            ..ProjectState::default()
        };
    })?;
    layout::sync(&store, &account.account_id).await;
    Ok(DownloadDone {
        local_id,
        restored: false,
    })
}

#[tauri::command]
pub async fn cloud_layout_sync(look: bool) -> Result<(), String> {
    let (_, account) = require_usable()?;
    state::update(|state| {
        if in_use(&account.account_id) {
            state.adopt_account(&account.account_id);
            state.layout.changes += u64::from(look);
        }
    })?;
    let store = active_store(&account).await?;
    layout::sync(&store, &account.account_id).await;
    Ok(())
}

struct SettingsContext {
    store: AnyStore,
    file: ConnectionFile,
    account_id: String,
    hlc: u64,
    settings: state::SettingsState,
}

async fn settings_context() -> Result<SettingsContext, String> {
    let (file, account) = require_usable()?;
    state::update(|state| {
        if in_use(&account.account_id) {
            state.adopt_account(&account.account_id);
        }
    })?;
    let store = active_store(&account).await?;
    let (hlc, settings) = state::read(|state| (state.hlc, state.settings.clone()))?;
    Ok(SettingsContext {
        store,
        file,
        account_id: account.account_id,
        hlc,
        settings,
    })
}

fn settings_finish<T>(
    context: &SettingsContext,
    result: Result<T, RoundError>,
) -> Result<T, String> {
    if let Err(error) = &result {
        note_error(error, &context.account_id);
    }
    state::update(|state| {
        if !same_account(state, &context.account_id) {
            return;
        }
        state.hlc = state.hlc.max(context.hlc);
        state.settings = context.settings.clone();
    })?;
    result.map_err(|error| error.to_app_error())
}

#[tauri::command]
pub async fn cloud_settings_sync(values: serde_json::Value) -> Result<SettingsSyncView, String> {
    let _gate = settings_gate().lock().await;
    let mut context = settings_context().await?;
    let result = settings::sync_settings(
        &context.store,
        SettingsRound {
            device: context.file.device_id,
            device_name: &context.file.device_name,
            hlc: &mut context.hlc,
            state: &mut context.settings,
        },
        values,
    )
    .await;
    Ok(match settings_finish(&context, result)? {
        SettingsOutcome::Current => SettingsSyncView::Current,
        SettingsOutcome::Pushed => SettingsSyncView::Pushed,
        SettingsOutcome::Apply { values, stamp } => SettingsSyncView::Apply { values, stamp },
        SettingsOutcome::Choose {
            values,
            stamp,
            deferred,
        } => SettingsSyncView::Choose {
            values,
            stamp,
            deferred,
        },
    })
}

#[tauri::command]
pub async fn cloud_settings_download() -> Result<SettingsDownloadView, String> {
    let _gate = settings_gate().lock().await;
    let mut context = settings_context().await?;
    let result = settings::download(&context.store, &mut context.settings).await;
    Ok(match settings_finish(&context, result)? {
        Some((values, stamp)) => SettingsDownloadView {
            values: Some(values),
            stamp,
        },
        None => SettingsDownloadView {
            values: None,
            stamp: 0,
        },
    })
}

#[tauri::command]
pub fn cloud_settings_applied(stamp: String, values: serde_json::Value) -> Result<(), String> {
    let stamp = parse_stamp(&stamp)?;
    state::update(|state| {
        settings::applied(&mut state.settings, stamp, values);
        state.hlc = state.hlc.max(engine::plausible_hlc(state.settings.stamp));
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudWait {
    changes: bool,
    retry_after_ms: Option<u64>,
}

const LONGPOLL_SECS: u64 = 120;
const NO_CURSOR_RETRY_MS: u64 = 60_000;
const NO_FEED_RETRY_MS: u64 = 15 * 60_000;

#[tauri::command]
pub async fn cloud_wait_for_changes() -> Result<CloudWait, String> {
    let (_, account) = require_usable()?;
    let cursor = state::read(|state| {
        if same_account(state, &account.account_id) {
            state.cursor.clone()
        } else {
            None
        }
    })?;
    let Some(cursor) = cursor else {
        return Ok(CloudWait {
            changes: false,
            retry_after_ms: Some(NO_CURSOR_RETRY_MS),
        });
    };
    let store = active_store(&account).await?;
    match store.wait_for_changes(&cursor, LONGPOLL_SECS).await {
        Ok(None) => Ok(CloudWait {
            changes: false,
            retry_after_ms: Some(NO_FEED_RETRY_MS),
        }),
        Ok(Some(waited)) => Ok(CloudWait {
            changes: waited.changes,
            retry_after_ms: waited
                .backoff
                .map(|backoff| u64::try_from(backoff.as_millis()).unwrap_or(u64::MAX)),
        }),
        Err(StoreError::Reset) => Ok(CloudWait {
            changes: true,
            retry_after_ms: None,
        }),
        Err(error) => Err(RoundError::Store(error).to_app_error()),
    }
}

#[tauri::command]
pub fn cloud_settings_defer(stamp: String) -> Result<(), String> {
    let stamp = parse_stamp(&stamp)?;
    state::update(|state| {
        settings::defer(&mut state.settings, stamp);
    })
}

#[tauri::command]
pub async fn cloud_settings_keep_local(values: serde_json::Value) -> Result<(), String> {
    let _gate = settings_gate().lock().await;
    let mut context = settings_context().await?;
    let result = settings::keep_local(
        &context.store,
        SettingsRound {
            device: context.file.device_id,
            device_name: &context.file.device_name,
            hlc: &mut context.hlc,
            state: &mut context.settings,
        },
        values,
    )
    .await;
    settings_finish(&context, result)
}

#[cfg(test)]
mod tests {
    use super::{
        changed_clouds, dirty_keys, extract_pasted_code, read_connection_at, validate_device_name,
        write_connection_at, ConnectionFile, DirtyFile, ProviderKind, SettingsSyncView,
    };
    use oleafly_core::ids::{DeviceId, ProjectId};

    #[test]
    fn state_views_always_serialize_projects() {
        let view = super::disconnected_view("Desk".into(), None, Some(ProviderKind::S3));
        let value = serde_json::to_value(view).unwrap();
        assert_eq!(value["projects"], serde_json::json!([]));
        assert_eq!(value["lastProvider"], "s3");
        assert_eq!(value["deviceName"], "Desk");
        assert_eq!(value["status"], "disconnected");
    }

    #[test]
    fn settings_stamps_travel_as_strings_so_javascript_keeps_every_bit() {
        let stamp = (1_790_000_000_123_u64 << 16) | 7;
        let value = serde_json::to_value(SettingsSyncView::Apply {
            values: serde_json::json!({}),
            stamp,
        })
        .unwrap();
        assert_eq!(value["outcome"], "apply");
        assert_eq!(value["stamp"], stamp.to_string());
        assert_eq!(super::parse_stamp(&stamp.to_string()).unwrap(), stamp);
        assert!(super::parse_stamp("1.5e17").is_err());
    }

    #[test]
    fn pasted_codes_accept_bare_codes_and_full_redirect_urls() {
        assert_eq!(extract_pasted_code(" abc123 ", "s1").unwrap(), "abc123");
        assert_eq!(
            extract_pasted_code(
                "http://127.0.0.1:53171/oauth/dropbox?state=s1&code=xyz",
                "s1"
            )
            .unwrap(),
            "xyz"
        );
        assert!(extract_pasted_code(
            "http://127.0.0.1:53171/oauth/dropbox?state=other&code=xyz",
            "s1"
        )
        .is_err());
        assert!(extract_pasted_code("", "s1").is_err());
        assert!(extract_pasted_code("two words", "s1").is_err());
        assert!(extract_pasted_code(&"x".repeat(600), "s1").is_err());
        assert!(extract_pasted_code("https://example.com/?error=access_denied", "s1").is_err());
    }

    #[test]
    fn device_names_follow_the_rules() {
        assert_eq!(
            validate_device_name("  Ada's MacBook Air  ").unwrap(),
            "Ada's MacBook Air"
        );
        assert!(validate_device_name("").is_err());
        assert!(validate_device_name("bad/name").is_err());
        assert!(validate_device_name("bad:name").is_err());
        assert!(validate_device_name("bad\u{0}name").is_err());
        assert!(validate_device_name("tab\tname").is_err());
        assert!(validate_device_name("ends with dot.").is_err());
        assert!(validate_device_name(&"x".repeat(33)).is_err());
        assert!(validate_device_name(&"x".repeat(32)).is_ok());
    }

    #[test]
    fn connection_records_round_trip_without_tokens() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("cloud/connection.json");
        let file = ConnectionFile {
            device_id: DeviceId::new(),
            device_name: "Desk".into(),
            last_email: Some("ada@example.org".into()),
            last_provider: Some(ProviderKind::GoogleDrive),
            account: None,
        };
        write_connection_at(&path, &file).unwrap();
        let read = read_connection_at(&path).unwrap().unwrap();
        assert_eq!(read.device_id, file.device_id);
        assert_eq!(read.device_name, "Desk");
        assert_eq!(read.last_email.as_deref(), Some("ada@example.org"));
        assert_eq!(read.last_provider, Some(ProviderKind::GoogleDrive));
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(!text.contains("refresh"));
        assert!(!text.contains("token"));
    }

    #[test]
    fn dirty_files_group_by_project_with_folded_paths() {
        let grouped = dirty_keys(Some(vec![
            DirtyFile {
                local_id: "thesis".into(),
                path: "/Chapters/Intro.tex".into(),
            },
            DirtyFile {
                local_id: "thesis".into(),
                path: "main.tex".into(),
            },
        ]));
        assert!(grouped["thesis"].contains("chapters/intro.tex"));
        assert!(grouped["thesis"].contains("main.tex"));
        assert!(dirty_keys(None).is_empty());
    }

    #[test]
    fn a_round_begun_for_an_account_that_was_replaced_neither_runs_nor_revokes() {
        use super::{
            note_error, read_connection, run_project, update_connection, ConnectedAccount,
            ProviderKind, RunTarget,
        };
        use crate::cloud::engine::{RoundError, RoundOptions, SyncContext};
        use crate::cloud::store::StoreError;
        use crate::cloud::tests::memory::MemoryStore;
        let _env = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        update_connection(|file| {
            file.account = Some(ConnectedAccount {
                provider: ProviderKind::GoogleDrive,
                account_id: "gdrive:new".into(),
                email: "ada@example.org".into(),
                display_name: "Ada".into(),
                backend: crate::secrets::cloud_secret_backend().backend,
                enabled: true,
                revoked: false,
                config: None,
            });
            Ok(())
        })
        .unwrap();
        crate::cloud::state::update(|state| state.adopt_account("gdrive:new")).unwrap();
        let root = directory.path().join("thesis");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("main.tex"), "one").unwrap();

        let old_store = MemoryStore::default();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let run = runtime
            .block_on(run_project(
                &old_store,
                &SyncContext {
                    device: DeviceId::new(),
                    device_name: "Desk".into(),
                    fallback_name: "Thesis".into(),
                },
                RunTarget {
                    account_id: "dbid:old",
                    local_id: "thesis",
                    root,
                    cloud: ProjectId::new(),
                },
                &RoundOptions {
                    allow_uploads: true,
                    ..RoundOptions::default()
                },
            ))
            .unwrap();
        assert!(
            matches!(run.error, Some(RoundError::Store(StoreError::Network(_)))),
            "{:?}",
            run.error
        );
        assert_eq!(old_store.with(|inner| inner.calls), 0);

        note_error(&RoundError::Store(StoreError::Revoked), "dbid:old");
        let revoked = || {
            read_connection()
                .unwrap()
                .and_then(|file| file.account)
                .is_some_and(|account| account.revoked)
        };
        assert!(!revoked());
        note_error(&RoundError::Store(StoreError::Revoked), "gdrive:new");
        assert!(revoked());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    fn connect_to(account_id: &str, enabled: bool) {
        let provider = if account_id.starts_with("dbid:") {
            ProviderKind::Dropbox
        } else {
            ProviderKind::S3
        };
        super::update_connection(|file| {
            file.account = Some(super::ConnectedAccount {
                provider,
                account_id: account_id.into(),
                email: "ada@example.org".into(),
                display_name: "Ada".into(),
                backend: crate::secrets::cloud_secret_backend().backend,
                enabled,
                revoked: false,
                config: None,
            });
            Ok(())
        })
        .unwrap();
        crate::cloud::state::update(|state| state.adopt_account(account_id)).unwrap();
    }

    fn sync_layout(store: &crate::cloud::tests::memory::MemoryStore, account_id: &str) {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(crate::cloud::layout::sync(store, account_id));
    }

    #[tokio::test]
    #[allow(clippy::await_holding_lock)]
    async fn a_sign_in_renewed_for_an_account_that_was_replaced_is_not_kept() {
        use crate::cloud::tests::fake_dropbox::{point_at, FakeDropbox};
        let _env = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let fake = FakeDropbox::start().await;
        let _pointed = point_at(fake.endpoints());
        let refresh = fake.with(|dropbox| dropbox.mint_refresh());
        crate::secrets::set_cloud_secret(ProviderKind::Dropbox.secret_account(), &refresh).unwrap();
        super::clear_token_cache();
        connect_to("dbid:old", true);
        let account = super::connected_account().unwrap().1;
        fake.with(|dropbox| {
            dropbox.during_token = Some(Box::new(|| connect_to("dbid:new", true)));
        });
        assert!(super::active_store(&account).await.is_err());
        assert!(super::cached_token().is_none());
        assert!(super::active_store(&super::connected_account().unwrap().1)
            .await
            .is_ok());
        assert!(super::active_store(&account).await.is_err());
        super::clear_token_cache();
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn an_arrangement_still_on_its_way_when_the_account_goes_is_dropped() {
        use crate::cloud::layout::LAYOUT_REMOTE;
        use crate::cloud::tests::memory::MemoryStore;
        let _env = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let store = MemoryStore::default();
        store.overwrite(
            LAYOUT_REMOTE,
            br#"{"version":1,"workspaces":[{"id":"main","name":"Old account"}]}"#,
        );
        let workspace = || {
            let layout = crate::library_layout::load().unwrap().layout;
            layout.workspaces[0].name.clone()
        };
        let goes: [fn(); 3] = [
            || connect_to("s3:new", true),
            || connect_to("s3:old", false),
            || {
                super::update_connection(|file| {
                    file.account = None;
                    Ok(())
                })
                .unwrap();
            },
        ];
        for go in goes {
            connect_to("s3:old", true);
            store.with(|inner| inner.during_get = Some(Box::new(go)));
            sync_layout(&store, "s3:old");
            assert_eq!(workspace(), "");
            let kept = crate::cloud::state::snapshot().unwrap().layout;
            assert_eq!((kept.base, kept.checked), (None, None));
        }
        connect_to("s3:old", true);
        sync_layout(&store, "s3:old");
        assert_eq!(workspace(), "Old account");
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_refused_arrangement_sync_marks_the_account_as_signed_out() {
        let _env = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        connect_to("s3:old", true);
        let store = crate::cloud::tests::memory::MemoryStore::default();
        store.with(|inner| inner.revoked = true);
        sync_layout(&store, "s3:old");
        let account = super::read_connection().unwrap().unwrap().account.unwrap();
        assert!(account.revoked);
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn change_paths_name_only_valid_project_folders() {
        let cloud = ProjectId::new();
        let changed = changed_clouds(&[
            format!("/projects/{cloud}/version.json"),
            format!("/projects/{cloud}/files/main.tex"),
            "/projects/not-an-id/version.json".into(),
            "/settings/settings.json".into(),
        ]);
        assert_eq!(changed.len(), 1);
        assert!(changed.contains(&cloud));
    }
}
