use super::commands::{in_use, note_error};
use super::engine::RoundError;
use super::state;
use super::store::{CloudStore, StoreError, WriteMode};
use crate::library_layout::{self, joined, merged, Layout, Parsed};
use crate::project_ids::ProjectBinding;
use oleafly_core::ids::ProjectId;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub(crate) const LAYOUT_REMOTE: &str = "/projects/library/version.json";
const ELSEWHERE: &str = "cloud:";
const ATTEMPTS: usize = 4;

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(default)]
pub(crate) struct SharedLayout {
    pub(crate) base: Option<Layout>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) rev: Option<String>,
    pub(crate) origin: String,
    pub(crate) revision: u64,
    pub(crate) clouds: Clouds,
    pub(crate) changes: u64,
    pub(crate) checked: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error: Option<String>,
}

pub(crate) type Clouds = BTreeMap<String, String>;

#[derive(Debug)]
pub(crate) struct Settled {
    pub(crate) layout: Layout,
    pub(crate) shared: SharedLayout,
}

enum Remote {
    Missing,
    Damaged(String),
    Found(Layout, String),
}

fn log(message: String) {
    let _ = crate::project::append_app_log(message);
}

fn here(shared: &Layout, clouds: &Clouds) -> Layout {
    let locals = clouds
        .iter()
        .map(|(local, cloud)| (cloud.as_str(), local.as_str()))
        .collect::<BTreeMap<_, _>>();
    Layout {
        projects: shared
            .projects
            .iter()
            .filter(|(cloud, _)| ProjectId::parse(cloud).is_ok())
            .map(|(cloud, place)| {
                let key = locals
                    .get(cloud.as_str())
                    .map_or_else(|| format!("{ELSEWHERE}{cloud}"), ToString::to_string);
                (key, place.clone())
            })
            .collect(),
        ..shared.clone()
    }
}

fn for_cloud(layout: &Layout, clouds: &Clouds) -> Layout {
    Layout {
        revision: 0,
        origin: String::new(),
        projects: layout
            .projects
            .iter()
            .filter_map(|(key, place)| {
                let cloud = key
                    .strip_prefix(ELSEWHERE)
                    .map(ToString::to_string)
                    .or_else(|| clouds.get(key).cloned())?;
                Some((cloud, place.clone()))
            })
            .collect(),
        ..layout.clone()
    }
}

fn for_this_computer(layout: Layout, local: &Layout) -> Layout {
    Layout {
        revision: local.revision,
        origin: local.origin.clone(),
        projects: layout
            .projects
            .into_iter()
            .filter(|(key, _)| !key.starts_with(ELSEWHERE))
            .collect(),
        ..layout
    }
}

fn with_arrivals(local: &Layout, base: &Layout, before: &Clouds, clouds: &Clouds) -> Layout {
    let mut ours = local.clone();
    for (key, place) in &base.projects {
        if key.starts_with(ELSEWHERE) || before.get(key) != clouds.get(key) {
            ours.projects
                .entry(key.clone())
                .or_insert_with(|| place.clone());
        }
    }
    ours
}

async fn fetch<S: CloudStore>(store: &S) -> Result<Remote, RoundError> {
    let cap = usize::try_from(library_layout::MAX_LAYOUT_BYTES).unwrap_or(usize::MAX);
    let Some((bytes, rev)) = store.get(LAYOUT_REMOTE, cap).await? else {
        return Ok(Remote::Missing);
    };
    match library_layout::parse(&bytes) {
        Parsed::Current(layout) => Ok(Remote::Found(layout, rev)),
        Parsed::Newer(_) => Err(RoundError::NewerVersion),
        Parsed::Damaged(error) => {
            log(format!(
                "The library layout in the cloud is damaged and will be replaced: {error}"
            ));
            Ok(Remote::Damaged(rev))
        }
    }
}

async fn remote_layout<S: CloudStore>(
    store: &S,
    shared: &SharedLayout,
    trust_state: bool,
) -> Result<Remote, RoundError> {
    let (true, Some(base), Some(rev)) = (trust_state, &shared.base, &shared.rev) else {
        return fetch(store).await;
    };
    let unchanged = shared.checked == Some(shared.changes)
        || store
            .metadata(LAYOUT_REMOTE)
            .await?
            .is_some_and(|meta| &meta.rev == rev);
    if unchanged {
        Ok(Remote::Found(base.clone(), rev.clone()))
    } else {
        fetch(store).await
    }
}

pub(crate) fn needs_every_project(shared: &SharedLayout, local: &Layout) -> bool {
    trusted_base(shared, local).is_none()
}

fn trusted_base<'a>(shared: &'a SharedLayout, local: &Layout) -> Option<&'a Layout> {
    shared
        .base
        .as_ref()
        .filter(|_| shared.origin == local.origin && shared.revision <= local.revision)
}

pub(crate) async fn settle<S: CloudStore>(
    store: &S,
    shared: &SharedLayout,
    local: &Layout,
    clouds: &Clouds,
    local_projects: &[String],
) -> Result<Option<Settled>, RoundError> {
    if shared.checked == Some(shared.changes)
        && shared.origin == local.origin
        && shared.revision == local.revision
        && &shared.clouds == clouds
    {
        return Ok(None);
    }
    let agreed = |layout: Layout, base: Option<Layout>, rev: Option<String>| Settled {
        shared: SharedLayout {
            base,
            rev,
            origin: layout.origin.clone(),
            revision: layout.revision,
            clouds: clouds.clone(),
            changes: shared.changes,
            checked: Some(shared.changes),
            error: None,
        },
        layout,
    };
    let base = trusted_base(shared, local).map(|base| here(base, clouds));
    let mut attempt = 0;
    loop {
        attempt += 1;
        let remote = remote_layout(store, shared, attempt == 1).await?;
        let ours = base.as_ref().map_or_else(
            || local.clone(),
            |base| with_arrivals(local, base, &shared.clouds, clouds),
        );
        let (next, mode, in_cloud) = match remote {
            Remote::Missing if local.is_plain() && base.is_none() => {
                return Ok(Some(agreed(local.clone(), None, None)))
            }
            Remote::Missing => (ours, WriteMode::Add, None),
            Remote::Damaged(rev) => (ours, WriteMode::Update(rev), None),
            Remote::Found(remote, rev) => {
                let theirs = here(&remote, clouds);
                let next = match &base {
                    Some(base) => merged(base, &ours, &theirs).map_err(RoundError::Local)?,
                    None => joined(&theirs, local, local_projects.iter().map(String::as_str)),
                };
                (next, WriteMode::Update(rev.clone()), Some((remote, rev)))
            }
        };
        let to_cloud = for_cloud(&next, clouds);
        let rev = match in_cloud {
            Some((remote, rev)) if remote.same_content(&to_cloud) => rev,
            _ => {
                let bytes = library_layout::encoded(&to_cloud).map_err(RoundError::Local)?;
                match store.put(LAYOUT_REMOTE, bytes, mode).await {
                    Ok(rev) => rev,
                    Err(StoreError::Conflict) if attempt < ATTEMPTS => continue,
                    Err(error) => return Err(error.into()),
                }
            }
        };
        return Ok(Some(agreed(
            for_this_computer(next, local),
            Some(to_cloud),
            Some(rev),
        )));
    }
}

pub(crate) fn rebased(from: &Layout, now: &Layout, to: &Layout) -> Result<Layout, String> {
    if now.revision == from.revision && now.origin == from.origin {
        return Ok(to.clone());
    }
    if !from.origin.is_empty() && now.origin != from.origin {
        return Err("the library layout was restored while it was syncing".into());
    }
    merged(from, now, to)
}

fn gate() -> &'static tokio::sync::Mutex<()> {
    static GATE: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();
    GATE.get_or_init(|| tokio::sync::Mutex::new(()))
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, RoundError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| RoundError::Local(error.to_string()))?
        .map_err(RoundError::Local)
}

fn clouds_of(bindings: &BTreeMap<String, ProjectBinding>, account_id: &str) -> Clouds {
    bindings
        .iter()
        .filter_map(|(local, binding)| {
            Some((local.clone(), binding.cloud.get(account_id)?.to_string()))
        })
        .collect()
}

struct Inputs {
    shared: SharedLayout,
    local: Layout,
    clouds: Clouds,
    projects: Vec<String>,
}

fn inputs(account_id: &str) -> Result<Option<Inputs>, String> {
    let shared = state::read(|state| {
        (state.account.as_deref() == Some(account_id)).then(|| state.layout.clone())
    })?;
    let Some(shared) = shared.filter(|_| in_use(account_id)) else {
        return Ok(None);
    };
    let library = library_layout::load()?;
    if !library.writable {
        return Ok(None);
    }
    let projects = if needs_every_project(&shared, &library.layout) {
        crate::project::list_projects_blocking()?
            .into_iter()
            .filter(|project| project.kind != crate::project::NOTE_KIND)
            .map(|project| project.id)
            .collect()
    } else {
        Vec::new()
    };
    Ok(Some(Inputs {
        shared,
        local: library.layout,
        clouds: clouds_of(&crate::project_ids::all_bindings()?, account_id),
        projects,
    }))
}

fn keep(account_id: &str, local: &Layout, settled: Settled) -> Result<(), String> {
    let Settled { layout, mut shared } = settled;
    let mut ours = true;
    let saved = library_layout::update(|now| {
        ours = in_use(account_id);
        if ours {
            rebased(local, now, &layout)
        } else {
            Ok(now.clone())
        }
    })?;
    if !ours {
        return Ok(());
    }
    shared.origin.clone_from(&saved.origin);
    shared.revision = if saved.same_content(&layout) {
        saved.revision
    } else {
        local.revision
    };
    state::update(|state| {
        if state.account.as_deref() == Some(account_id) {
            shared.changes = state.layout.changes;
            state.layout = shared;
        }
    })
}

fn note(account_id: &str, error: &RoundError) {
    note_error(error, account_id);
    let text = error.to_string();
    let newer = matches!(error, RoundError::NewerVersion);
    let fresh = state::update(|state| {
        if state.account.as_deref() != Some(account_id) {
            return false;
        }
        if newer {
            state.layout.checked = Some(state.layout.changes);
            state.layout.rev = None;
        }
        state.layout.error.replace(text.clone()).as_ref() != Some(&text)
    });
    if fresh.unwrap_or(true) {
        log(format!("Could not sync the library layout: {text}"));
    }
}

async fn round<S: CloudStore>(store: &S, account_id: &str) -> Result<(), RoundError> {
    let account = account_id.to_string();
    let Some(found) = blocking(move || inputs(&account)).await? else {
        return Ok(());
    };
    let settled = settle(
        store,
        &found.shared,
        &found.local,
        &found.clouds,
        &found.projects,
    )
    .await?;
    let Some(settled) = settled else {
        return Ok(());
    };
    let account = account_id.to_string();
    blocking(move || keep(&account, &found.local, settled)).await
}

pub(crate) async fn sync<S: CloudStore>(store: &S, account_id: &str) {
    let _gate = gate().lock().await;
    if let Err(error) = round(store, account_id).await {
        note(account_id, &error);
    }
}
