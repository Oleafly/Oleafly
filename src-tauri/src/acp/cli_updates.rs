use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::Serialize;
use serde_json::Value;
use tauri::{State, Webview};

use super::catalog::{self, VendorCli};
use super::{AcpRuntime, AgentDefinition};
use crate::program_locator::{self as locator, Located, ProgramKind};

const BREW_API: &str = "https://formulae.brew.sh/api";
const LOOKUP_LIMIT: Duration = Duration::from_secs(4);
const LOOKUP_BYTES: usize = 2 * 1024 * 1024;
const FRESH: Duration = Duration::from_secs(60 * 60);
const FAILED_FRESH: Duration = Duration::from_secs(5 * 60);
const PARALLEL: usize = 4;
const UPDATE_QUIET: Duration = Duration::from_secs(10 * 60);
const UPDATE_LIMIT: Duration = Duration::from_secs(60 * 60);
const VERSION_LIMIT: Duration = Duration::from_secs(5);
const MANIFEST_LIMIT: u64 = 512 * 1024;
const REPORTED_LINES: usize = 6;
const REPORTED_CHARS: usize = 200;
const UNREACHABLE: &str =
    "Oleafly couldn't reach the package registries. Check your connection and try again.";
const NO_CLI: &str = "This agent has no command line tool to update.";
const NOT_FOUND: &str = "Oleafly couldn't find this agent's command line tool.";
const NO_ONE_CLICK: &str =
    "Oleafly can't run this update for you. Copy the command and run it in a terminal.";
const TIMED_OUT: &str = "The update didn't finish and was stopped.";
const SILENT_FAILURE: &str = "The update failed without printing anything.";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum InstallSource {
    Npm,
    Homebrew,
    Native,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentUpdate {
    pub agent_id: String,
    pub installed: Option<String>,
    pub latest: Option<String>,
    pub source: InstallSource,
    pub command: Option<String>,
    pub one_click: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentUpdateResult {
    pub agent_id: String,
    pub before: Option<String>,
    pub after: Option<String>,
    pub changed: bool,
    pub error: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Release {
    Npm(&'static str),
    Cask(&'static str),
}

#[derive(Clone, Copy, Debug)]
struct Tool {
    agent: &'static str,
    release: Release,
    self_update: &'static [&'static str],
    native: &'static [&'static str],
}

const fn npm_tool(agent: &'static str, package: &'static str) -> Tool {
    Tool {
        agent,
        release: Release::Npm(package),
        self_update: &[],
        native: &[],
    }
}

const TOOLS: &[Tool] = &[
    Tool {
        agent: "claude",
        release: Release::Npm("@anthropic-ai/claude-code"),
        self_update: &["update"],
        native: &[".local/share/claude", ".claude/local", ".local/bin"],
    },
    npm_tool("codex", "@openai/codex"),
    npm_tool("gemini", "@google/gemini-cli"),
    npm_tool("pi", "@mariozechner/pi-coding-agent"),
    Tool {
        agent: "opencode",
        release: Release::Npm("opencode-ai"),
        self_update: &["upgrade"],
        native: &[".opencode"],
    },
    npm_tool("openclaw", "openclaw"),
    npm_tool("cline", "cline"),
    npm_tool("codebuddy", "@tencent-ai/codebuddy-code"),
    npm_tool("qoder", "@qoder-ai/qodercli"),
    npm_tool("copilot", "@github/copilot"),
    Tool {
        agent: "cursor",
        release: Release::Cask("cursor-cli"),
        self_update: &["update"],
        native: &[".local/share/cursor-agent"],
    },
];

fn tool(agent: &str) -> Option<&'static Tool> {
    TOOLS.iter().find(|tool| tool.agent == agent)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Manager {
    Pnpm,
    Bun,
    Volta,
    Yarn,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Origin {
    Npm {
        package: String,
        prefix: String,
        package_dir: String,
    },
    Homebrew {
        name: String,
        cask: bool,
        root: String,
        version: Option<String>,
    },
    Manager {
        manager: Manager,
        package: String,
    },
    Native,
    Unknown,
}

impl Origin {
    fn source(&self) -> InstallSource {
        match self {
            Self::Npm { .. } => InstallSource::Npm,
            Self::Homebrew { .. } => InstallSource::Homebrew,
            Self::Native => InstallSource::Native,
            Self::Manager { .. } | Self::Unknown => InstallSource::Unknown,
        }
    }
}

fn normalized(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn native_path(text: &str, windows: bool) -> String {
    if windows {
        text.replace('/', "\\")
    } else {
        text.to_owned()
    }
}

fn valid_package(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 214
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "@/._-".contains(c))
}

fn valid_formula(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "@+._-".contains(c))
}

fn valid_version(version: &str) -> bool {
    !version.is_empty()
        && version.len() <= 64
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-+_".contains(c))
}

fn package_after(parts: &[&str], modules: usize) -> Option<(String, usize)> {
    let first = parts.get(modules + 1)?;
    let (name, end) = if first.starts_with('@') {
        (format!("{first}/{}", parts.get(modules + 2)?), modules + 3)
    } else {
        ((*first).to_owned(), modules + 2)
    };
    valid_package(&name).then_some((name, end))
}

fn manager_of(parts: &[&str]) -> Option<Manager> {
    let lowered: Vec<String> = parts.iter().map(|part| part.to_ascii_lowercase()).collect();
    let has = |name: &str| lowered.iter().any(|part| part == name);
    if has(".pnpm") {
        Some(Manager::Pnpm)
    } else if has(".bun") {
        Some(Manager::Bun)
    } else if has(".volta") {
        Some(Manager::Volta)
    } else if lowered
        .iter()
        .position(|part| part == "yarn")
        .is_some_and(|at| lowered[at..].iter().any(|part| part == "global"))
    {
        Some(Manager::Yarn)
    } else {
        None
    }
}

fn under(path: &str, folder: &str, windows: bool) -> bool {
    let folder = folder.trim_end_matches('/');
    let (path, folder) = if windows {
        (path.to_ascii_lowercase(), folder.to_ascii_lowercase())
    } else {
        (path.to_owned(), folder.to_owned())
    };
    path == folder || path.starts_with(&format!("{folder}/"))
}

fn origin_of(
    real: &str,
    shim_dir: Option<&str>,
    tool: Option<&Tool>,
    home: Option<&str>,
    windows: bool,
) -> Origin {
    let parts: Vec<&str> = real.split('/').collect();
    let same = |a: &str, b: &str| {
        if windows {
            a.eq_ignore_ascii_case(b)
        } else {
            a == b
        }
    };
    if !windows {
        if let Some(at) = parts
            .iter()
            .position(|part| *part == "Cellar" || *part == "Caskroom")
        {
            if let Some(name) = parts.get(at + 1).filter(|name| valid_formula(name)) {
                return Origin::Homebrew {
                    name: (*name).to_owned(),
                    cask: parts[at] == "Caskroom",
                    root: parts[..at].join("/"),
                    version: parts
                        .get(at + 2)
                        .filter(|version| valid_version(version) && **version != "latest")
                        .map(|version| (*version).to_owned()),
                };
            }
        }
    }
    let modules = parts.iter().position(|part| same(part, "node_modules"));
    if let Some((at, (package, end))) =
        modules.and_then(|at| package_after(&parts, at).map(|found| (at, found)))
    {
        if let Some(manager) = manager_of(&parts[..at]) {
            return Origin::Manager { manager, package };
        }
        let prefix = if windows {
            let owner = parts[..at].join("/");
            shim_dir
                .map(|dir| dir.trim_end_matches('/'))
                .filter(|dir| same(dir, &owner))
                .map(str::to_owned)
        } else {
            (at >= 2 && parts[at - 1] == "lib").then(|| parts[..at - 1].join("/"))
        };
        if let Some(prefix) = prefix.filter(|prefix| !prefix.is_empty()) {
            return Origin::Npm {
                package,
                prefix,
                package_dir: parts[..end].join("/"),
            };
        }
    }
    if let (Some(tool), Some(home)) = (tool, home) {
        let home = home.trim_end_matches('/');
        if !tool.self_update.is_empty()
            && tool
                .native
                .iter()
                .any(|marker| under(real, &format!("{home}/{marker}"), windows))
        {
            return Origin::Native;
        }
    }
    Origin::Unknown
}

fn version_key(text: &str) -> Option<(Vec<u64>, bool)> {
    let text = text.trim().trim_start_matches('v');
    let text = text.split(['+', ',']).next()?;
    let (numbers, pre) = text
        .split_once('-')
        .map_or((text, false), |(numbers, _)| (numbers, true));
    let numbers = numbers.split('_').next()?;
    let parts = numbers
        .split('.')
        .map(|part| part.parse::<u64>().ok())
        .collect::<Option<Vec<u64>>>()?;
    (!parts.is_empty()).then_some((parts, pre))
}

fn newer(latest: &str, installed: &str) -> bool {
    let (Some((mut latest, latest_pre)), Some((mut installed, installed_pre))) =
        (version_key(latest), version_key(installed))
    else {
        return false;
    };
    let length = latest.len().max(installed.len());
    latest.resize(length, 0);
    installed.resize(length, 0);
    match latest.cmp(&installed) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => installed_pre && !latest_pre,
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
enum Lookup {
    Npm(String),
    Formula(String),
    Cask(String),
}

impl Lookup {
    fn url(&self, npm_registry: &str) -> String {
        match self {
            Self::Npm(name) => format!("{}/{name}/latest", npm_registry.trim_end_matches('/')),
            Self::Formula(name) => format!("{BREW_API}/formula/{name}.json"),
            Self::Cask(name) => format!("{BREW_API}/cask/{name}.json"),
        }
    }

    fn parse(&self, body: &[u8]) -> Option<String> {
        let value: Value = serde_json::from_slice(body).ok()?;
        let version = match self {
            Self::Npm(_) => value["version"].as_str()?,
            Self::Formula(_) => value["versions"]["stable"].as_str()?,
            Self::Cask(_) => value["version"].as_str()?.split(',').next()?,
        };
        valid_version(version).then(|| version.to_owned())
    }
}

fn lookup_for(origin: &Origin, tool: Option<&Tool>) -> Option<Lookup> {
    match origin {
        Origin::Npm { package, .. } | Origin::Manager { package, .. } => {
            Some(Lookup::Npm(package.clone()))
        }
        Origin::Homebrew {
            name, cask: true, ..
        } => Some(Lookup::Cask(name.clone())),
        Origin::Homebrew { name, .. } => Some(Lookup::Formula(name.clone())),
        Origin::Native | Origin::Unknown => tool.map(|tool| match tool.release {
            Release::Npm(package) => Lookup::Npm(package.into()),
            Release::Cask(name) => Lookup::Cask(name.into()),
        }),
    }
}

type Latest = Result<Option<String>, ()>;

#[derive(Default)]
struct LookupCache {
    entries: HashMap<Lookup, (Instant, Latest)>,
}

impl LookupCache {
    fn fresh(&self, lookup: &Lookup, now: Instant) -> Option<Latest> {
        let (at, latest) = self.entries.get(lookup)?;
        let ttl = if latest.is_ok() { FRESH } else { FAILED_FRESH };
        (now.saturating_duration_since(*at) < ttl).then(|| latest.clone())
    }

    fn put(&mut self, lookup: Lookup, latest: Latest, now: Instant) {
        if self.entries.len() >= 64 && !self.entries.contains_key(&lookup) {
            self.entries.clear();
        }
        self.entries.insert(lookup, (now, latest));
    }
}

fn lookup_cache() -> &'static Mutex<LookupCache> {
    static CACHE: OnceLock<Mutex<LookupCache>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

fn client(plain_registry: bool) -> Result<&'static reqwest::Client, ()> {
    static CLIENT: OnceLock<Result<reqwest::Client, ()>> = OnceLock::new();
    static PLAIN: OnceLock<Result<reqwest::Client, ()>> = OnceLock::new();
    let (client, redirects) = if plain_registry {
        (&PLAIN, 0)
    } else {
        (&CLIENT, 3)
    };
    client
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent("Oleafly")
                .timeout(LOOKUP_LIMIT)
                .https_only(!plain_registry)
                .redirect(reqwest::redirect::Policy::limited(redirects))
                .build()
                .map_err(|_| ())
        })
        .as_ref()
        .map_err(|_| ())
}

async fn fetch(lookup: &Lookup, npm_registry: &str) -> Latest {
    let plain_registry = matches!(lookup, Lookup::Npm(_)) && npm_registry.starts_with("http://");
    let response = client(plain_registry)?
        .get(lookup.url(npm_registry))
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|_| ())?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let response = response.error_for_status().map_err(|_| ())?;
    let (body, truncated) = oleafly_agent::tools::web::read_limited(response, LOOKUP_BYTES)
        .await
        .map_err(|_| ())?;
    if truncated {
        return Err(());
    }
    Ok(lookup.parse(&body))
}

async fn latest(lookup: &Lookup, force: bool, npm_registry: &str) -> Latest {
    if !force {
        if let Some(cached) = lookup_cache()
            .lock()
            .ok()
            .and_then(|cache| cache.fresh(lookup, Instant::now()))
        {
            return cached;
        }
    }
    let fetched = fetch(lookup, npm_registry).await;
    if let Ok(mut cache) = lookup_cache().lock() {
        cache.put(lookup.clone(), fetched.clone(), Instant::now());
    }
    fetched
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Installers {
    npm: Option<(PathBuf, Vec<OsString>)>,
    npm_writable: bool,
    npm_env: Vec<(String, OsString)>,
    brew: Option<PathBuf>,
    brew_env: Vec<(String, OsString)>,
    native_env: Vec<(String, OsString)>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Run {
    program: PathBuf,
    args: Vec<OsString>,
    env: Vec<(String, OsString)>,
    installer: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Action {
    display: Option<String>,
    run: Option<Run>,
}

fn shown(arg: &str) -> String {
    if arg.is_empty() || arg.chars().any(char::is_whitespace) {
        format!("\"{arg}\"")
    } else {
        arg.to_owned()
    }
}

fn plan_update(
    agent_id: &str,
    origin: &Origin,
    located: &Located,
    latest: Option<&str>,
    installers: &Installers,
    windows: bool,
) -> Action {
    let version = latest.filter(|version| valid_version(version));
    let spec = |package: &str| format!("{package}@{}", version.unwrap_or("latest"));
    match origin {
        Origin::Npm {
            package, prefix, ..
        } => {
            let prefix = native_path(prefix, windows);
            let spec = spec(package);
            let display = format!("npm install -g {spec} --prefix {}", shown(&prefix));
            let run = installers
                .npm
                .as_ref()
                .filter(|_| installers.npm_writable)
                .map(|(program, leading)| {
                    let mut args = leading.clone();
                    args.extend(
                        [
                            "install",
                            "-g",
                            "--no-audit",
                            "--no-fund",
                            "--prefix",
                            prefix.as_str(),
                            spec.as_str(),
                        ]
                        .map(OsString::from),
                    );
                    Run {
                        program: program.clone(),
                        args,
                        env: installers.npm_env.clone(),
                        installer: "npm".into(),
                    }
                });
            Action {
                display: Some(display),
                run,
            }
        }
        Origin::Homebrew { name, cask, .. } => {
            let mut args = vec!["upgrade"];
            if *cask {
                args.push("--cask");
            }
            args.push(name.as_str());
            Action {
                display: Some(format!("brew {}", args.join(" "))),
                run: installers.brew.as_ref().map(|brew| Run {
                    program: brew.clone(),
                    args: args.iter().map(OsString::from).collect(),
                    env: installers.brew_env.clone(),
                    installer: "homebrew".into(),
                }),
            }
        }
        Origin::Manager { manager, package } => {
            let spec = spec(package);
            let display = match manager {
                Manager::Pnpm => format!("pnpm add -g {spec}"),
                Manager::Bun => format!("bun add -g {spec}"),
                Manager::Volta => format!("volta install {spec}"),
                Manager::Yarn => format!("yarn global add {spec}"),
            };
            Action {
                display: Some(display),
                run: None,
            }
        }
        Origin::Native => {
            let Some(args) = tool(agent_id)
                .map(|tool| tool.self_update)
                .filter(|args| !args.is_empty())
            else {
                return Action::default();
            };
            let name = located
                .path
                .file_stem()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| agent_id.to_owned());
            Action {
                display: Some(format!("{} {}", shown(&name), args.join(" "))),
                run: Some(Run {
                    program: located.path.clone(),
                    args: args.iter().map(OsString::from).collect(),
                    env: installers.native_env.clone(),
                    installer: format!("native:{agent_id}"),
                }),
            }
        }
        Origin::Unknown => Action::default(),
    }
}

fn npm_program(prefix: &Path, windows: bool) -> Option<(PathBuf, Vec<OsString>)> {
    let node_entry = |folder: &Path| {
        let entry = folder.join("node_modules/npm/bin/npm-cli.js");
        let node = locator::locate_native("node")?.path;
        entry
            .is_file()
            .then(|| (node, vec![locator::child_path(&entry).into_os_string()]))
    };
    if windows {
        if let Some(found) = node_entry(prefix) {
            return Some(found);
        }
        let npm = locator::locate("npm").0?;
        return match npm.kind {
            ProgramKind::Native => Some((npm.path, Vec::new())),
            ProgramKind::Script => node_entry(npm.path.parent()?),
        };
    }
    let own = prefix.join("bin/npm");
    if own.is_file() {
        return Some((own, Vec::new()));
    }
    locator::locate("npm").0.map(|npm| (npm.path, Vec::new()))
}

fn installers(origin: &Origin, windows: bool) -> Installers {
    let node_folder = || {
        locator::locate_native("node")
            .and_then(|node| node.path.parent().map(Path::to_path_buf))
            .into_iter()
            .collect::<Vec<_>>()
    };
    match origin {
        Origin::Npm { prefix, .. } => {
            let prefix = PathBuf::from(native_path(prefix, windows));
            let npm = npm_program(&prefix, windows);
            let modules = if windows {
                prefix.join("node_modules")
            } else {
                prefix.join("lib").join("node_modules")
            };
            let mut prepend = node_folder();
            prepend.extend(
                npm.as_ref()
                    .and_then(|(program, _)| program.parent().map(Path::to_path_buf)),
            );
            Installers {
                npm_writable: !crate::folder_status::folder_is_read_only(&modules),
                npm,
                npm_env: locator::child_env(&prepend, &[]),
                ..Installers::default()
            }
        }
        Origin::Homebrew { root, .. } => {
            let bin = PathBuf::from(root).join("bin");
            let brew = bin.join("brew");
            let mut env = locator::child_env(std::slice::from_ref(&bin), &[]);
            env.push(("HOMEBREW_NO_ENV_HINTS".into(), "1".into()));
            env.push(("HOMEBREW_NO_INSTALL_CLEANUP".into(), "1".into()));
            Installers {
                brew: brew.is_file().then_some(brew),
                brew_env: env,
                ..Installers::default()
            }
        }
        Origin::Native => Installers {
            native_env: locator::child_env(&node_folder(), &[]),
            ..Installers::default()
        },
        Origin::Manager { .. } | Origin::Unknown => Installers::default(),
    }
}

fn manifest_version(package_dir: &Path) -> Option<String> {
    let path = package_dir.join("package.json");
    let metadata = std::fs::metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > MANIFEST_LIMIT {
        return None;
    }
    let manifest: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    manifest["version"]
        .as_str()
        .filter(|version| valid_version(version))
        .map(str::to_owned)
}

fn path_version(origin: &Origin, windows: bool) -> Option<String> {
    match origin {
        Origin::Npm { package_dir, .. } => {
            manifest_version(Path::new(&native_path(package_dir, windows)))
        }
        Origin::Homebrew { version, .. } => version.clone(),
        _ => None,
    }
}

struct Inspected {
    located: Located,
    origin: Origin,
    hinted: Option<String>,
    env: Vec<(String, OsString)>,
    installers: Installers,
    npm_registry: String,
}

fn npm_registry() -> String {
    let node = locator::locate_native("node")
        .map(|located| located.path.canonicalize().unwrap_or(located.path));
    catalog::npm_network(
        &locator::host_env(),
        &catalog::read_npmrc,
        crate::paths::home_dir().ok().as_deref(),
        node.as_deref(),
        catalog::npm_cli().as_deref(),
    )
    .registry
}

fn real_program(located: &Located) -> (PathBuf, Option<PathBuf>) {
    let canonical = |path: &Path| {
        path.canonicalize()
            .ok()
            .map(|path| locator::child_path(&path))
    };
    match located.kind {
        ProgramKind::Script => (
            locator::npm_shim_target(&located.path)
                .and_then(|target| canonical(&target.script))
                .unwrap_or_else(|| located.path.clone()),
            located
                .path
                .parent()
                .map(|folder| canonical(folder).unwrap_or_else(|| folder.to_path_buf())),
        ),
        ProgramKind::Native => (
            canonical(&located.path).unwrap_or_else(|| located.path.clone()),
            None,
        ),
    }
}

fn inspect(root: &Path, definition: &AgentDefinition, program: Option<&str>) -> Option<Inspected> {
    let windows = cfg!(windows);
    let plan = catalog::plan(root, definition, program.map(Path::new));
    let located = plan.cli?.located;
    let env = plan
        .launch
        .map(|launch| launch.env)
        .unwrap_or_else(|_| locator::child_env(&[], &[]));
    let (real, shim_dir) = real_program(&located);
    let home = crate::paths::home_dir().ok().map(|home| {
        home.canonicalize()
            .map(|path| locator::child_path(&path))
            .unwrap_or(home)
    });
    let origin = origin_of(
        &normalized(&real),
        shim_dir.as_deref().map(normalized).as_deref(),
        tool(&definition.id),
        home.as_deref().map(normalized).as_deref(),
        windows,
    );
    let hinted =
        catalog::known_cli_version(&located.path).or_else(|| path_version(&origin, windows));
    let installers = installers(&origin, windows);
    Some(Inspected {
        located,
        origin,
        hinted,
        env,
        installers,
        npm_registry: npm_registry(),
    })
}

async fn inspect_off_thread(
    root: &Path,
    definition: AgentDefinition,
    program: Option<String>,
) -> Result<Option<Inspected>, String> {
    let root = root.to_path_buf();
    catalog::blocking(move || inspect(&root, &definition, program.as_deref())).await
}

async fn probe(root: &Path, inspected: &Inspected, vendor: &VendorCli) -> Option<String> {
    catalog::program_version(
        root,
        &inspected.located,
        vendor.version_args,
        &inspected.env,
        VERSION_LIMIT,
    )
    .await
    .ok()
}

fn installer_lock(installer: &str) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    let mut locks = LOCKS
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    locks.entry(installer.to_owned()).or_default().clone()
}

fn failure_text(stdout: &[u8], stderr: &[u8]) -> String {
    let pick = |bytes: &[u8]| {
        let text = String::from_utf8_lossy(bytes);
        let lines: Vec<String> = text
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(|line| {
                line.chars()
                    .filter(|c| !c.is_control())
                    .take(REPORTED_CHARS)
                    .collect()
            })
            .collect();
        lines[lines.len().saturating_sub(REPORTED_LINES)..].join("\n")
    };
    let errors = pick(stderr);
    let text = if errors.is_empty() {
        pick(stdout)
    } else {
        errors
    };
    if text.is_empty() {
        SILENT_FAILURE.into()
    } else {
        text
    }
}

fn run_update(root: &Path, run: &Run) -> Result<(), String> {
    let folder = catalog::probe_folder(root)?;
    let mut command = std::process::Command::new(&run.program);
    command
        .args(&run.args)
        .current_dir(folder.path())
        .envs(run.env.iter().map(|(name, value)| (name, value)));
    let bounds = crate::proc::OutputBounds::stalled_after(UPDATE_QUIET, UPDATE_LIMIT);
    match crate::proc::output_contained_with_bounds(command, bounds) {
        Ok(output) if output.status.success() => Ok(()),
        Ok(output) => Err(failure_text(&output.stdout, &output.stderr)),
        Err(error) if error.kind() == std::io::ErrorKind::TimedOut => Err(TIMED_OUT.into()),
        Err(error) => Err(format!(
            "Oleafly couldn't start the update ({:?}).",
            error.kind()
        )),
    }
}

#[derive(Default)]
struct Checked {
    update: Option<AgentUpdate>,
    looked_up: Option<bool>,
}

async fn check(
    root: PathBuf,
    definition: AgentDefinition,
    program: Option<String>,
    force: bool,
) -> Checked {
    let Some(vendor) = catalog::vendor_cli(&definition) else {
        return Checked::default();
    };
    let agent_id = definition.id.clone();
    let Ok(Some(inspected)) = inspect_off_thread(&root, definition, program).await else {
        return Checked::default();
    };
    let Some(lookup) = lookup_for(&inspected.origin, tool(&agent_id)) else {
        return Checked::default();
    };
    let Ok(latest) = latest(&lookup, force, &inspected.npm_registry).await else {
        return Checked {
            update: None,
            looked_up: Some(false),
        };
    };
    let installed = match latest {
        Some(_) => match inspected.hinted.clone() {
            Some(version) => Some(version),
            None => probe(&root, &inspected, &vendor).await,
        },
        None => None,
    };
    let update = match (installed, latest) {
        (Some(installed), Some(latest)) if newer(&latest, &installed) => {
            let action = plan_update(
                &agent_id,
                &inspected.origin,
                &inspected.located,
                Some(&latest),
                &inspected.installers,
                cfg!(windows),
            );
            Some(AgentUpdate {
                agent_id,
                installed: Some(installed),
                latest: Some(latest),
                source: inspected.origin.source(),
                one_click: action.run.is_some(),
                command: action.display,
            })
        }
        _ => None,
    };
    Checked {
        update,
        looked_up: Some(true),
    }
}

fn summarize(checks: Vec<Checked>) -> Result<Vec<AgentUpdate>, String> {
    let attempted = checks
        .iter()
        .filter(|check| check.looked_up.is_some())
        .count();
    let failed = checks
        .iter()
        .filter(|check| check.looked_up == Some(false))
        .count();
    if attempted > 0 && failed == attempted {
        return Err(UNREACHABLE.into());
    }
    Ok(checks
        .into_iter()
        .filter_map(|check| check.update)
        .collect())
}

async fn agent_updates(runtime: &AcpRuntime, force: bool) -> Result<Vec<AgentUpdate>, String> {
    let programs = runtime.store.agent_programs()?;
    let root = runtime.root.clone();
    let checks = futures_util::stream::iter(
        catalog::builtins()
            .into_iter()
            .filter(|definition| catalog::vendor_cli(definition).is_some())
            .map(|definition| {
                let program = programs.get(&definition.id).cloned();
                check(root.clone(), definition, program, force)
            }),
    )
    .buffered(PARALLEL)
    .collect::<Vec<_>>()
    .await;
    summarize(checks)
}

async fn update_agent(runtime: &AcpRuntime, agent_id: &str) -> Result<AgentUpdateResult, String> {
    let definition = runtime.definition(agent_id)?;
    let vendor = catalog::vendor_cli(&definition).ok_or(NO_CLI)?;
    let program = runtime.store.agent_program(agent_id)?;
    let root = runtime.root.clone();
    let inspected = inspect_off_thread(&root, definition.clone(), program.clone())
        .await?
        .ok_or(NOT_FOUND)?;
    let before = match inspected.hinted.clone() {
        Some(version) => Some(version),
        None => probe(&root, &inspected, &vendor).await,
    };
    let latest = match lookup_for(&inspected.origin, tool(agent_id)) {
        Some(lookup) => latest(&lookup, false, &inspected.npm_registry)
            .await
            .ok()
            .flatten(),
        None => None,
    };
    let run = plan_update(
        agent_id,
        &inspected.origin,
        &inspected.located,
        latest.as_deref(),
        &inspected.installers,
        cfg!(windows),
    )
    .run
    .ok_or(NO_ONE_CLICK)?;
    let outcome = {
        let lock = installer_lock(&run.installer);
        let _held = lock.lock().await;
        let root = root.clone();
        catalog::blocking(move || run_update(&root, &run)).await?
    };
    let after = match inspect_off_thread(&root, definition, program).await? {
        Some(inspected) => probe(&root, &inspected, &vendor).await,
        None => None,
    };
    Ok(AgentUpdateResult {
        agent_id: agent_id.to_owned(),
        changed: after.is_some() && after != before,
        before,
        after,
        error: outcome.err(),
    })
}

#[tauri::command]
pub async fn acp_agent_updates(
    runtime: State<'_, Arc<AcpRuntime>>,
    force: bool,
) -> Result<Vec<AgentUpdate>, String> {
    agent_updates(runtime.inner(), force).await
}

#[tauri::command]
pub async fn acp_update_agent(
    webview: Webview,
    runtime: State<'_, Arc<AcpRuntime>>,
    agent_id: String,
) -> Result<AgentUpdateResult, String> {
    let label = crate::caller::own_window_label(&webview)
        .ok_or_else(|| "Agents are unavailable from this view.".to_string())?;
    super::setup::require_project_window(&label)?;
    update_agent(runtime.inner(), &agent_id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOME: &str = "/Users/ada";

    fn origin(real: &str, agent: &str) -> Origin {
        origin_of(real, None, tool(agent), Some(HOME), false)
    }

    fn located(path: &str) -> Located {
        Located {
            path: PathBuf::from(path),
            kind: ProgramKind::Native,
        }
    }

    fn npm_installers(writable: bool) -> Installers {
        Installers {
            npm: Some((PathBuf::from("/opt/homebrew/bin/npm"), Vec::new())),
            npm_writable: writable,
            ..Installers::default()
        }
    }

    #[test]
    fn finds_the_npm_prefix_that_owns_a_global_package() {
        assert_eq!(
            origin(
                "/Users/ada/.local/lib/node_modules/@openai/codex/bin/codex.js",
                "codex"
            ),
            Origin::Npm {
                package: "@openai/codex".into(),
                prefix: "/Users/ada/.local".into(),
                package_dir: "/Users/ada/.local/lib/node_modules/@openai/codex".into(),
            }
        );
        assert_eq!(
            origin("/opt/homebrew/lib/node_modules/cline/dist/cli.js", "cline"),
            Origin::Npm {
                package: "cline".into(),
                prefix: "/opt/homebrew".into(),
                package_dir: "/opt/homebrew/lib/node_modules/cline".into(),
            }
        );
        assert_eq!(
            origin(
                "/Users/ada/.nvm/versions/node/v22.1.0/lib/node_modules/@google/gemini-cli/dist/index.js",
                "gemini"
            )
            .source(),
            InstallSource::Npm
        );
    }

    #[test]
    fn reads_a_windows_npm_prefix_from_the_shim_folder() {
        let real = "C:/Users/Ada/AppData/Roaming/npm/node_modules/@openai/codex/bin/codex.js";
        assert_eq!(
            origin_of(
                real,
                Some("c:/users/ada/AppData/Roaming/npm"),
                tool("codex"),
                Some("C:/Users/Ada"),
                true
            ),
            Origin::Npm {
                package: "@openai/codex".into(),
                prefix: "c:/users/ada/AppData/Roaming/npm".into(),
                package_dir: "C:/Users/Ada/AppData/Roaming/npm/node_modules/@openai/codex".into(),
            }
        );
        assert_eq!(
            origin_of(real, None, tool("codex"), Some("C:/Users/Ada"), true),
            Origin::Unknown
        );
        assert_eq!(
            origin_of(
                "C:/Users/Ada/.local/bin/claude.exe",
                None,
                tool("claude"),
                Some("c:/users/ada"),
                true
            ),
            Origin::Native
        );
    }

    #[test]
    fn tells_homebrew_formulae_from_casks() {
        assert_eq!(
            origin(
                "/opt/homebrew/Cellar/gemini-cli/0.19.4/libexec/lib/node_modules/@google/gemini-cli/dist/index.js",
                "gemini"
            ),
            Origin::Homebrew {
                name: "gemini-cli".into(),
                cask: false,
                root: "/opt/homebrew".into(),
                version: Some("0.19.4".into()),
            }
        );
        assert_eq!(
            origin("/usr/local/Caskroom/claude-code/latest/claude", "claude"),
            Origin::Homebrew {
                name: "claude-code".into(),
                cask: true,
                root: "/usr/local".into(),
                version: None,
            }
        );
    }

    #[test]
    fn names_the_package_manager_that_owns_a_package() {
        let cases = [
            (
                "/Users/ada/Library/pnpm/global/5/.pnpm/@anthropic-ai+claude-code@2.0.0/node_modules/@anthropic-ai/claude-code/cli.js",
                Manager::Pnpm,
            ),
            ("/Users/ada/.bun/install/global/node_modules/cline/dist/cli.js", Manager::Bun),
            (
                "/Users/ada/.volta/tools/image/packages/cline/lib/node_modules/cline/dist/cli.js",
                Manager::Volta,
            ),
            ("/Users/ada/.config/yarn/global/node_modules/cline/dist/cli.js", Manager::Yarn),
        ];
        for (real, manager) in cases {
            match origin(real, "cline") {
                Origin::Manager { manager: found, .. } => assert_eq!(found, manager, "{real}"),
                other => panic!("{real}: {other:?}"),
            }
        }
    }

    #[test]
    fn knows_native_installers_only_for_tools_that_update_themselves() {
        assert_eq!(
            origin("/Users/ada/.local/share/claude/versions/2.1.337", "claude"),
            Origin::Native
        );
        assert_eq!(
            origin(
                "/Users/ada/.claude/local/node_modules/@anthropic-ai/claude-code/cli.js",
                "claude"
            ),
            Origin::Native
        );
        assert_eq!(
            origin("/Users/ada/.local/share/claude/versions/2.1.337", "codex"),
            Origin::Unknown
        );
        assert_eq!(origin("/usr/local/bin/codex", "codex"), Origin::Unknown);
        assert_eq!(
            origin("/Users/ada/.local/share/claudette/bin/claude", "claude"),
            Origin::Unknown
        );
    }

    #[test]
    fn compares_versions_from_npm_and_homebrew() {
        assert!(newer("2.1.337", "2.1.33"));
        assert!(newer("v1.10.0", "1.9.9"));
        assert!(newer("1.0.0", "1.0.0-beta.2"));
        assert!(newer("0.20.0_1", "0.19.4"));
        assert!(newer("2026.12.04-3564be9", "2026.09.15-d2fe57e"));
        assert!(newer("1.2.1", "1.2"));
        assert!(!newer("1.2.0", "1.2"));
        assert!(!newer("1.0.0-beta.2", "1.0.0"));
        assert!(!newer("2.0.0", "2.0.0"));
        assert!(!newer("1.9.0", "1.10.0"));
        assert!(!newer("latest", "1.0.0"));
        assert!(!newer("1.0.0", "unknown"));
    }

    #[tokio::test]
    async fn a_plain_registry_is_asked_only_when_npm_itself_is_set_to_use_it() {
        use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let registry = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let _ = stream.read(&mut [0_u8; 4096]).await;
            let body = r#"{"version":"1.2.3"}"#;
            let reply = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(reply.as_bytes()).await.unwrap();
        });
        assert_eq!(
            fetch(&Lookup::Npm("codex".into()), &registry).await,
            Ok(Some("1.2.3".into()))
        );
        assert!(client(false).unwrap().get(&registry).send().await.is_err());
    }

    #[test]
    fn parses_the_newest_version_each_registry_reports() {
        let npm = Lookup::Npm("@openai/codex".into());
        assert_eq!(
            npm.url(catalog::NPM_REGISTRY),
            "https://registry.npmjs.org/@openai/codex/latest"
        );
        assert_eq!(
            npm.url("https://registry.npmmirror.com/"),
            "https://registry.npmmirror.com/@openai/codex/latest"
        );
        assert_eq!(
            npm.parse(br#"{"version":"0.175.0"}"#),
            Some("0.175.0".into())
        );
        let formula = Lookup::Formula("gemini-cli".into());
        assert_eq!(
            formula.url(catalog::NPM_REGISTRY),
            "https://formulae.brew.sh/api/formula/gemini-cli.json"
        );
        assert_eq!(
            formula.parse(br#"{"versions":{"stable":"0.72.1"}}"#),
            Some("0.72.1".into())
        );
        let cask = Lookup::Cask("claude-code".into());
        assert_eq!(
            cask.parse(br#"{"version":"2.1.332,abc"}"#),
            Some("2.1.332".into())
        );
        assert_eq!(cask.parse(br#"{"version":"1.0; rm -rf"}"#), None);
        assert_eq!(npm.parse(b"not json"), None);
    }

    #[test]
    fn looks_up_where_the_program_came_from() {
        assert_eq!(
            lookup_for(
                &origin("/opt/homebrew/Caskroom/codex/0.1/codex", "codex"),
                tool("codex")
            ),
            Some(Lookup::Cask("codex".into()))
        );
        assert_eq!(
            lookup_for(&Origin::Native, tool("claude")),
            Some(Lookup::Npm("@anthropic-ai/claude-code".into()))
        );
        assert_eq!(
            lookup_for(&Origin::Native, tool("cursor")),
            Some(Lookup::Cask("cursor-cli".into()))
        );
        assert_eq!(lookup_for(&Origin::Unknown, tool("hermes")), None);
    }

    #[test]
    fn builds_npm_installs_pinned_to_the_owning_prefix() {
        let source = Origin::Npm {
            package: "@openai/codex".into(),
            prefix: "/Users/ada/My Tools".into(),
            package_dir: String::new(),
        };
        let action = plan_update(
            "codex",
            &source,
            &located("/Users/ada/My Tools/bin/codex"),
            Some("0.175.0"),
            &npm_installers(true),
            false,
        );
        assert_eq!(
            action.display.as_deref(),
            Some("npm install -g @openai/codex@0.175.0 --prefix \"/Users/ada/My Tools\"")
        );
        let run = action.run.expect("one click");
        assert_eq!(run.installer, "npm");
        assert_eq!(run.program, PathBuf::from("/opt/homebrew/bin/npm"));
        assert_eq!(
            run.args,
            [
                "install",
                "-g",
                "--no-audit",
                "--no-fund",
                "--prefix",
                "/Users/ada/My Tools",
                "@openai/codex@0.175.0"
            ]
            .map(OsString::from)
        );
        let locked = plan_update(
            "codex",
            &source,
            &located("/x"),
            Some("0.175.0"),
            &npm_installers(false),
            false,
        );
        assert!(locked.run.is_none());
        assert!(locked.display.is_some());
        let windows = plan_update(
            "codex",
            &Origin::Npm {
                package: "@openai/codex".into(),
                prefix: "C:/Users/Ada/AppData/Roaming/npm".into(),
                package_dir: String::new(),
            },
            &located("/x"),
            None,
            &Installers::default(),
            true,
        );
        assert_eq!(
            windows.display.as_deref(),
            Some("npm install -g @openai/codex@latest --prefix C:\\Users\\Ada\\AppData\\Roaming\\npm")
        );
        assert!(windows.run.is_none());
    }

    #[test]
    fn builds_homebrew_native_and_manual_commands() {
        let cask = Origin::Homebrew {
            name: "claude-code".into(),
            cask: true,
            root: "/opt/homebrew".into(),
            version: None,
        };
        let brew = Installers {
            brew: Some(PathBuf::from("/opt/homebrew/bin/brew")),
            ..Installers::default()
        };
        let action = plan_update("claude", &cask, &located("/x"), Some("2.1.0"), &brew, false);
        assert_eq!(
            action.display.as_deref(),
            Some("brew upgrade --cask claude-code")
        );
        let run = action.run.expect("one click");
        assert_eq!(run.installer, "homebrew");
        assert_eq!(
            run.args,
            ["upgrade", "--cask", "claude-code"].map(OsString::from)
        );
        let missing = plan_update(
            "claude",
            &cask,
            &located("/x"),
            None,
            &Installers::default(),
            false,
        );
        assert!(missing.run.is_none());

        let native = plan_update(
            "claude",
            &Origin::Native,
            &located("/Users/ada/.local/bin/claude"),
            None,
            &Installers::default(),
            false,
        );
        assert_eq!(native.display.as_deref(), Some("claude update"));
        let run = native.run.expect("one click");
        assert_eq!(run.installer, "native:claude");
        assert_eq!(run.program, PathBuf::from("/Users/ada/.local/bin/claude"));
        assert_eq!(run.args, [OsString::from("update")]);

        let pnpm = plan_update(
            "cline",
            &Origin::Manager {
                manager: Manager::Pnpm,
                package: "cline".into(),
            },
            &located("/x"),
            Some("3.0.76"),
            &Installers::default(),
            false,
        );
        assert_eq!(pnpm.display.as_deref(), Some("pnpm add -g cline@3.0.76"));
        assert!(pnpm.run.is_none());

        assert_eq!(
            plan_update(
                "codex",
                &Origin::Native,
                &located("/x"),
                None,
                &Installers::default(),
                false
            ),
            Action::default()
        );
        assert_eq!(
            plan_update(
                "codex",
                &Origin::Unknown,
                &located("/x"),
                Some("1.0.0"),
                &Installers::default(),
                false
            ),
            Action::default()
        );
    }

    #[test]
    fn keeps_lookups_for_an_hour_and_failures_for_five_minutes() {
        let mut cache = LookupCache::default();
        let start = Instant::now();
        let found = Lookup::Npm("cline".into());
        let failed = Lookup::Npm("codex".into());
        cache.put(found.clone(), Ok(Some("3.0.0".into())), start);
        cache.put(failed.clone(), Err(()), start);
        assert_eq!(
            cache.fresh(&found, start + Duration::from_secs(59 * 60)),
            Some(Ok(Some("3.0.0".into())))
        );
        assert_eq!(
            cache.fresh(&found, start + Duration::from_secs(61 * 60)),
            None
        );
        assert_eq!(
            cache.fresh(&failed, start + Duration::from_secs(4 * 60)),
            Some(Err(()))
        );
        assert_eq!(
            cache.fresh(&failed, start + Duration::from_secs(6 * 60)),
            None
        );
        assert_eq!(cache.fresh(&Lookup::Cask("codex".into()), start), None);
    }

    #[tokio::test]
    async fn lets_one_update_per_installer_run_at_a_time() {
        let npm = installer_lock("test-npm");
        assert!(Arc::ptr_eq(&npm, &installer_lock("test-npm")));
        let held = npm.lock().await;
        assert!(installer_lock("test-npm").try_lock().is_err());
        assert!(installer_lock("test-homebrew").try_lock().is_ok());
        drop(held);
        assert!(installer_lock("test-npm").try_lock().is_ok());
    }

    #[test]
    fn reports_the_last_lines_a_failed_update_printed() {
        let stderr = (1..=9)
            .map(|line| format!("npm error line {line}"))
            .collect::<Vec<_>>()
            .join("\n");
        assert_eq!(
            failure_text(b"", stderr.as_bytes()),
            (4..=9)
                .map(|line| format!("npm error line {line}"))
                .collect::<Vec<_>>()
                .join("\n")
        );
        assert_eq!(failure_text(b"only stdout\n\n", b"  \n"), "only stdout");
        assert_eq!(failure_text(b"", b""), SILENT_FAILURE);
    }

    #[test]
    fn says_nothing_could_be_checked_only_when_every_lookup_failed() {
        let failed = || Checked {
            update: None,
            looked_up: Some(false),
        };
        assert_eq!(summarize(vec![failed(), failed()]), Err(UNREACHABLE.into()));
        assert_eq!(summarize(vec![Checked::default()]), Ok(Vec::new()));
        let update = AgentUpdate {
            agent_id: "codex".into(),
            installed: Some("1.0.0".into()),
            latest: Some("2.0.0".into()),
            source: InstallSource::Npm,
            command: None,
            one_click: false,
        };
        assert_eq!(
            summarize(vec![
                failed(),
                Checked {
                    update: Some(update.clone()),
                    looked_up: Some(true)
                }
            ]),
            Ok(vec![update])
        );
    }

    #[test]
    fn serializes_the_shapes_the_app_reads() {
        let value = serde_json::to_value(AgentUpdate {
            agent_id: "claude".into(),
            installed: Some("2.1.0".into()),
            latest: Some("2.1.1".into()),
            source: InstallSource::Homebrew,
            command: Some("brew upgrade --cask claude-code".into()),
            one_click: true,
        })
        .unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "agentId": "claude",
                "installed": "2.1.0",
                "latest": "2.1.1",
                "source": "homebrew",
                "command": "brew upgrade --cask claude-code",
                "oneClick": true
            })
        );
        let result = serde_json::to_value(AgentUpdateResult {
            agent_id: "claude".into(),
            before: Some("2.1.0".into()),
            after: Some("2.1.1".into()),
            changed: true,
            error: None,
        })
        .unwrap();
        assert_eq!(
            result,
            serde_json::json!({
                "agentId": "claude",
                "before": "2.1.0",
                "after": "2.1.1",
                "changed": true,
                "error": null
            })
        );
    }
}
