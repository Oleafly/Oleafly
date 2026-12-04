//! Agent program setup: the Test check, the program picker and the saved
//! program a user chose for an agent (issue #84).

use super::{
    catalog::{self, Plan, ProgramRole, VendorCli},
    AgentCheck, AgentDefinition,
};
use crate::app_error::AppError;
use crate::program_locator::{self as locator, Located, ProgramKind, RejectReason};
use oleafly_acp::{AcpClient, ClientHost, ErrorKind, IncomingRequest, InitializeError, NullHost};
use serde_json::Value;
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::watch;

/// How long `<cli> --version` may take (a first start of a large native CLI
/// can be slow while antivirus scans it).
const VERSION_LIMIT: Duration = Duration::from_secs(15);
const INITIALIZE_LIMIT: Duration = Duration::from_secs(20);
/// Pi's CLI needs this Node.js when it runs as a script.
const PI_NODE: (u32, u32, u32) = (22, 19, 0);
const NAME_CHARS: usize = 80;

#[derive(Clone, Copy, Debug)]
pub(crate) struct CheckLimits {
    pub version: Duration,
    pub initialize: Duration,
    pub auth_status: Duration,
}

impl Default for CheckLimits {
    fn default() -> Self {
        Self {
            version: VERSION_LIMIT,
            initialize: INITIALIZE_LIMIT,
            auth_status: AUTH_STATUS_LIMIT,
        }
    }
}

static CHECKING: Mutex<Option<HashSet<String>>> = Mutex::new(None);

pub(crate) struct CheckFlight(String);

impl CheckFlight {
    pub(crate) fn enter(id: &str) -> Result<Self, String> {
        let mut checking = CHECKING
            .lock()
            .map_err(|_| "The agent check is unavailable.".to_string())?;
        if !checking
            .get_or_insert_with(HashSet::new)
            .insert(id.to_string())
        {
            return Err(AppError::new("acp.program.check_running").into());
        }
        Ok(Self(id.to_string()))
    }
}

impl Drop for CheckFlight {
    fn drop(&mut self) {
        if let Ok(mut checking) = CHECKING.lock() {
            if let Some(checking) = checking.as_mut() {
                checking.remove(&self.0);
            }
        }
    }
}

static PICKED: Mutex<Vec<(String, PathBuf)>> = Mutex::new(Vec::new());
const PICKED_LIMIT: usize = 64;

pub(crate) fn remember_pick(agent_id: &str, path: &Path) {
    if let Ok(mut picked) = PICKED.lock() {
        if picked.len() >= PICKED_LIMIT {
            picked.remove(0);
        }
        picked.push((agent_id.to_string(), path.to_path_buf()));
    }
}

pub(crate) fn was_picked(agent_id: &str, path: &Path) -> bool {
    PICKED.lock().is_ok_and(|picked| {
        picked
            .iter()
            .any(|(id, known)| id == agent_id && known == path)
    })
}

pub(crate) fn program_error(code: &str) -> AppError {
    AppError::new(match code {
        "not_found" => "acp.program.not_found",
        "is_directory" => "acp.program.is_directory",
        "not_executable" => "acp.program.not_executable",
        "unsupported_script" => "acp.program.unsupported_script",
        "gui_program" => "acp.program.gui_program",
        "interpreter" => "acp.program.interpreter",
        "network_path" => "acp.program.network_path",
        "needs_exe" => "acp.program.needs_exe",
        "declined" => "acp.program.declined",
        "unknown_agent" => "acp.program.unknown_agent",
        _ => "acp.program.not_found",
    })
}

pub(crate) fn require_project_window(label: &str) -> Result<(), String> {
    if crate::project_windows::is_project_window(label) {
        Ok(())
    } else {
        Err(AppError::new("acp.program.main_window").into())
    }
}

/// A bridge that cannot start a Windows script (Claude Code's SDK) accepts a
/// `.cmd` only when it is a shim Oleafly can turn into its script.
pub(crate) fn handoff_refused(definition: &AgentDefinition, located: &Located) -> bool {
    let Some(vendor) = catalog::vendor_cli(definition) else {
        return false;
    };
    catalog::program_role(definition) == ProgramRole::Cli
        && !vendor.cli_env_accepts_script
        && located.kind == ProgramKind::Script
        && locator::npm_shim_target(&located.path).is_none()
}

pub(crate) fn inspect_choice(
    definition: &AgentDefinition,
    path: &Path,
) -> Result<Located, &'static str> {
    let located = locator::inspect(path).map_err(RejectReason::code)?;
    if handoff_refused(definition, &located) {
        return Err("needs_exe");
    }
    Ok(located)
}

fn refused_script_detail(vendor: Option<&VendorCli>) -> Option<String> {
    vendor.map(|vendor| format!("Choose {}.exe.", vendor.command))
}

fn failed(code: &str, detail: Option<String>, program: Option<&Path>) -> AgentCheck {
    AgentCheck {
        ok: false,
        code: code.into(),
        detail,
        program: program.map(|path| path.to_string_lossy().into_owned()),
        ..AgentCheck::default()
    }
}

const SESSION_CHECK_LIMIT: Duration = Duration::from_secs(20);
/// Claude Code's own limit on the `claude auth status` behind its first push is 5 seconds.
const AUTH_STATUS_LIMIT: Duration = Duration::from_secs(6);

fn plain_text(value: &Value) -> Option<String> {
    let text: String = value
        .as_str()?
        .chars()
        .filter(|character| !character.is_control())
        .take(NAME_CHARS)
        .collect();
    let text = text.trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// A Node.js script the CLI runs through `node` (a `.cmd` launcher on
/// Windows, a `#!…node` file elsewhere).
fn runs_on_node(located: &Located) -> bool {
    if located.kind == ProgramKind::Script {
        return true;
    }
    use std::io::Read;
    let mut header = [0u8; 128];
    let count = std::fs::File::open(&located.path)
        .and_then(|mut file| file.read(&mut header))
        .unwrap_or(0);
    String::from_utf8_lossy(&header[..count])
        .lines()
        .next()
        .is_some_and(|line| line.starts_with("#!") && line.contains("node"))
}

fn node_text((major, minor, patch): catalog::NodeVersion) -> String {
    format!("{major}.{minor}.{patch}")
}

pub(crate) async fn check_agent(
    root: &Path,
    definition: &AgentDefinition,
    candidate: Option<PathBuf>,
    saved: Option<String>,
) -> AgentCheck {
    check_agent_within(root, definition, candidate, saved, CheckLimits::default()).await
}

pub(crate) async fn check_agent_within(
    root: &Path,
    definition: &AgentDefinition,
    candidate: Option<PathBuf>,
    saved: Option<String>,
    limits: CheckLimits,
) -> AgentCheck {
    let program = match candidate {
        Some(path) => {
            let checked = {
                let definition = definition.clone();
                let path = path.clone();
                catalog::blocking(move || inspect_choice(&definition, &path)).await
            };
            match checked {
                Ok(Ok(located)) => Some(located.path),
                Ok(Err("needs_exe")) => {
                    return failed(
                        "unsupported_script",
                        refused_script_detail(catalog::vendor_cli(definition).as_ref()),
                        Some(&path),
                    );
                }
                Ok(Err(code)) => return failed(code, None, Some(&path)),
                Err(error) => return failed("start_failed", Some(error), Some(&path)),
            }
        }
        None => saved.map(PathBuf::from),
    };
    let plan = {
        let root = root.to_path_buf();
        let definition = definition.clone();
        let program = program.clone();
        catalog::blocking(move || catalog::plan(&root, &definition, program.as_deref())).await
    };
    let plan = match plan {
        Ok(plan) => plan,
        Err(error) => return failed("start_failed", Some(error), program.as_deref()),
    };
    check_plan(root, definition, program, plan, limits).await
}

async fn vendor_cli_version(
    root: &Path,
    vendor: Option<&VendorCli>,
    plan: &Plan,
    env: &[(String, std::ffi::OsString)],
    limits: CheckLimits,
    shown: Option<&Path>,
) -> Result<Option<String>, Box<AgentCheck>> {
    let fail = |code: &str, detail: Option<String>| Box::new(failed(code, detail, shown));
    let Some(vendor) = vendor else {
        return Ok(None);
    };
    let Some(cli) = &plan.cli else {
        if !vendor.bridge_needs_cli {
            return Ok(None);
        }
        let detail = plan
            .cli_rejected
            .iter()
            .map(|entry| entry.path.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("\n");
        return Err(fail("cli_missing", (!detail.is_empty()).then_some(detail)));
    };
    // A CLI that runs on Node.js fails its own `--version` when
    // Node.js is missing or too old, so Node.js is checked first.
    if vendor.bridge_needs_cli && runs_on_node(&cli.located) {
        let Some(node) = plan.node.as_deref() else {
            return Err(fail("node_missing", None));
        };
        match catalog::node_version(root, node).await {
            Some(found) if found >= PI_NODE => {}
            Some(found) => {
                return Err(fail(
                    "node_too_old",
                    Some(format!(
                        "{} needs Node.js {} or newer. This computer has {}.",
                        vendor.display_name,
                        node_text(PI_NODE),
                        node_text(found)
                    )),
                ))
            }
            None => return Err(fail("node_missing", None)),
        }
    }
    match catalog::program_version(root, &cli.located, vendor.version_args, env, limits.version)
        .await
    {
        Ok(found) => match catalog::cli_outdated(vendor, &found) {
            Some(outdated) => Err(fail("start_failed", Some(outdated))),
            None => Ok(Some(found)),
        },
        Err(detail) if vendor.bridge_needs_cli => Err(fail("cli_missing", Some(detail))),
        Err(_) => Ok(None),
    }
}

pub(crate) async fn check_plan(
    root: &Path,
    definition: &AgentDefinition,
    program: Option<PathBuf>,
    plan: Plan,
    limits: CheckLimits,
) -> AgentCheck {
    let vendor = catalog::vendor_cli(definition);
    let role = catalog::program_role(definition);
    let shown = shown_program(role, program.as_deref(), &plan);
    let shown = shown.as_deref();
    let env = match &plan.launch {
        Ok(launch) => launch.env.clone(),
        Err(_) => catalog::launch_env(
            vendor.as_ref(),
            plan.node.as_deref(),
            plan.cli.as_ref(),
            &catalog::Launch::default(),
        ),
    };

    let version = match vendor_cli_version(root, vendor.as_ref(), &plan, &env, limits, shown).await
    {
        Ok(version) => version,
        Err(check) => return *check,
    };

    let launch = match plan.launch {
        Ok(launch) => launch,
        Err(error) => {
            let bridge = definition.distribution.npx.is_some()
                && !(program.is_some() && role == ProgramRole::Launch);
            // A Node.js bridge cannot start, or be installed, without
            // Node.js: an installed one fails to resolve for that reason.
            if bridge && plan.node.is_none() {
                return failed("node_missing", None, shown);
            }
            let code = if bridge {
                "bridge_missing"
            } else {
                "not_found"
            };
            return failed(code, Some(error), shown);
        }
    };
    let chosen_launch = program.is_some() && role == ProgramRole::Launch;
    if let Some(required) = definition
        .distribution
        .npx
        .as_ref()
        .and_then(|package| package.node_major)
        .filter(|_| !chosen_launch && launch.entry.is_some())
    {
        match catalog::node_version(root, &launch.executable).await {
            Some(found) if found.0 >= required => {}
            Some(found) => {
                return failed(
                    "node_too_old",
                    Some(format!(
                        "This agent needs Node.js {required} or newer. This computer has {}.",
                        node_text(found)
                    )),
                    shown,
                )
            }
            None => return failed("node_missing", None, shown),
        }
    }
    start_and_initialize(root, definition, &launch, shown, version, limits).await
}

fn shown_program(role: ProgramRole, program: Option<&Path>, plan: &Plan) -> Option<PathBuf> {
    if let Some(program) = program {
        return Some(program.to_path_buf());
    }
    if role == ProgramRole::Cli {
        if let Some(cli) = &plan.cli {
            return Some(cli.located.path.clone());
        }
    }
    plan.launch.as_ref().ok().map(|launch| {
        launch
            .entry
            .clone()
            .unwrap_or_else(|| launch.executable.clone())
    })
}

pub(super) fn probe_command(
    launch: &catalog::Launch,
    folder: &Path,
) -> Result<tokio::process::Command, String> {
    if launch.batch {
        locator::script_launch_check(&launch.executable, folder)?;
    }
    let mut command = tokio::process::Command::new(&launch.executable);
    command
        .args(&launch.args)
        .current_dir(folder)
        .envs(launch.env.iter().map(|(name, value)| (name, value)));
    Ok(command)
}

/// Hears the login an agent pushes after `initialize`.
struct CheckHost {
    auth_kind: watch::Sender<Option<String>>,
}

impl ClientHost for CheckHost {
    fn on_update(&self, _params: Value) {}

    fn on_request(&self, request: IncomingRequest) {
        NullHost.on_request(request);
    }

    fn on_notification(&self, method: &str, params: Value) {
        if method == "_auth/status_update" {
            self.auth_kind
                .send_replace(super::host::auth_status_kind(&params).map(str::to_owned));
        }
    }

    fn on_dropped_update(&self, _bytes: usize) {}
    fn on_disconnected(&self) {}
}

/// Claude Code opens a session while signed out and refuses only at the first
/// prompt, so an open session proves nothing for an agent that reports its login.
async fn reported_login(
    auth_kind: &mut watch::Receiver<Option<String>>,
    limit: Duration,
) -> Option<String> {
    let reported = tokio::time::timeout(limit, auth_kind.wait_for(Option::is_some)).await;
    reported.ok()?.ok()?.clone()
}

async fn start_and_initialize(
    root: &Path,
    definition: &AgentDefinition,
    launch: &catalog::Launch,
    shown: Option<&Path>,
    cli_version: Option<String>,
    limits: CheckLimits,
) -> AgentCheck {
    let probe = match catalog::probe_folder(root) {
        Ok(probe) => probe,
        Err(error) => return failed("start_failed", Some(error), shown),
    };
    let command = match probe_command(launch, probe.path()) {
        Ok(command) => command,
        Err(error) => return failed("start_failed", Some(error), shown),
    };
    let (auth_sender, mut auth_kind) = watch::channel(None);
    let host = Arc::new(CheckHost {
        auth_kind: auth_sender,
    });
    let client = match AcpClient::spawn(command, host).await {
        Ok(client) => client,
        Err(error) => {
            return failed(
                "start_failed",
                Some(super::failures::rpc_message(&error)),
                shown,
            )
        }
    };
    let options = super::runtime::client_options(false, false);
    let reply = tokio::time::timeout(limits.initialize, client.initialize(&options)).await;
    let result = match reply {
        Err(_) => failed("timeout", None, shown),
        Ok(Err(InitializeError::Rpc(error))) => {
            let exited = client.is_closed()
                || matches!(
                    error.kind,
                    Some(
                        ErrorKind::Disconnected
                            | ErrorKind::DisconnectedBeforeReply
                            | ErrorKind::NotConnected
                    )
                );
            failed(
                if exited { "exited" } else { "not_acp" },
                Some(super::failures::rpc_message(&error)),
                shown,
            )
        }
        Ok(Err(error)) => failed("not_acp", Some(error.to_string()), shown),
        Ok(Ok(negotiated)) => {
            let value = &negotiated.raw;
            let redactor = oleafly_acp::redact::Redactor::new(&[]);
            super::runtime::add_login_secrets(&redactor);
            let auth_methods: Vec<_> = negotiated
                .auth_methods
                .iter()
                .map(|method| super::runtime::redacted_auth_method(&redactor, method))
                .collect();
            let mut check = AgentCheck {
                ok: true,
                code: "ready".into(),
                detail: None,
                program: shown.map(|path| path.to_string_lossy().into_owned()),
                version: cli_version.or_else(|| plain_text(&value["agentInfo"]["version"])),
                agent_name: plain_text(&value["agentInfo"]["title"])
                    .or_else(|| plain_text(&value["agentInfo"]["name"])),
                auth_methods: Vec::new(),
                signed_in: false,
                runtime: Some(super::preferences::AgentRuntimeInfo::from_negotiated(
                    &negotiated,
                    auth_methods.clone(),
                    super::types::now_ms(),
                )),
            };
            let cwd = probe.path().to_string_lossy().into_owned();
            match tokio::time::timeout(SESSION_CHECK_LIMIT, client.new_session(&cwd, &[])).await {
                Ok(Ok(session)) => {
                    let mut controls = oleafly_acp::controls::SessionControls::default();
                    controls.merge(&session);
                    if let Some(runtime) = &mut check.runtime {
                        let read_only = super::one_shot::holds_to_reading(definition, &controls);
                        runtime.remember_session(&controls, read_only);
                    }
                    if negotiated.capabilities.close {
                        if let Some(id) = session["sessionId"].as_str() {
                            let _ = client.close_session(id).await;
                        }
                    }
                    if negotiated.capabilities.auth_status
                        && !catalog::claude_login_unreported(definition)
                    {
                        match reported_login(&mut auth_kind, limits.auth_status)
                            .await
                            .as_deref()
                        {
                            Some("none") => {
                                check.ok = false;
                                check.code = "needs_sign_in".into();
                                check.auth_methods = auth_methods;
                            }
                            Some(_) => check.signed_in = true,
                            None => {}
                        }
                    }
                }
                Ok(Err(error)) if error.auth_required() => {
                    check.ok = false;
                    check.code = "needs_sign_in".into();
                    check.auth_methods = auth_methods;
                }
                Ok(Err(error)) => {
                    check.ok = false;
                    check.code = "session_failed".into();
                    check.detail = Some(redactor.text(&error.message));
                }
                Err(_) => {
                    check.ok = false;
                    check.code = "session_failed".into();
                    check.detail =
                        Some("The agent did not open a session within 20 seconds.".into());
                }
            }
            check
        }
    };
    client.shutdown().await;
    drop(probe);
    result
}

pub(crate) async fn pick_program(
    app: &tauri::AppHandle,
    definition: &AgentDefinition,
    start: Option<PathBuf>,
) -> Result<Option<PathBuf>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let mut dialog = app.dialog().file().set_title(crate::i18n::t_with(
        "dialog.agentProgram.pickTitle",
        &[("name", &definition.name)],
    ));
    if cfg!(windows) {
        dialog = dialog.add_filter(
            crate::i18n::t("dialog.agentProgram.filter"),
            &["exe", "cmd", "bat", "com"],
        );
    }
    if let Some(start) = start.filter(|folder| folder.is_dir()) {
        dialog = dialog.set_directory(start);
    }
    dialog.pick_file(move |selection| {
        let _ = sender.send(selection);
    });
    let Some(selection) = receiver
        .await
        .map_err(|_| crate::i18n::t("errors.approvalDialogClosed"))?
    else {
        return Ok(None);
    };
    let path = selection
        .into_path()
        .map_err(|_| String::from(program_error("not_found")))?;
    Ok(Some(locator::child_path(&path)))
}

pub(crate) async fn confirm_program(
    app: &tauri::AppHandle,
    definition: &AgentDefinition,
    path: &Path,
) -> Result<bool, String> {
    crate::trust::native_confirm(
        app,
        "dialog.agentProgram.title",
        crate::i18n::t_with(
            "dialog.agentProgram.message",
            &[
                ("name", &definition.name),
                ("path", &path.to_string_lossy()),
            ],
        ),
        "dialog.agentProgram.confirm",
    )
    .await
}

#[cfg(test)]
#[path = "tests/setup.rs"]
mod setup_tests;
