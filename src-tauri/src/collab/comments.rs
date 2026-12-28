use std::path::PathBuf;
use std::sync::PoisonError;

use oleafly_collab::comments::{
    mentions_in, CommentChanges, CommentMember, CommentMessage, CommentThread, UnsentComment,
};
use oleafly_collab::doc::{NodeKind, ProjectDoc};
use oleafly_collab::live::LiveProject;
use oleafly_collab::materialize::{self, Layout};
use oleafly_collab::sync::SharedLive;
use oleafly_collab::{load_binding, write_atomic, CollabError, CollabPaths};
use oleafly_collab_protocol::ids::{AccountId, CommentId};
use oleafly_collab_protocol::projects::{
    project_role_allows, ProjectAction, ProjectPatch, ProjectRole, ProjectSummary,
};
use serde::{Deserialize, Serialize};
use tauri::Emitter;

use super::commands::{
    authed, now_ms, parse_id, AppHost, ByBackend, CollabCommandError, CollabHost,
};
use super::live::overleaf::commands::live_now;
use super::live::overleaf::review::{OnlineMember, OnlineMessage, OnlineThread};
use super::live::LiveHost;
use super::state::CollabState;

pub const COMMENTS_CHANGED_EVENT: &str = "collab-comments-changed";
pub const COMMENTS_STATUS_EVENT: &str = "collab-comments-status";
pub const COMMENTS_NOT_SENT_EVENT: &str = "collab-comments-not-sent";
const SWITCHES_FILE: &str = "comments.json";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MentionedPayload {
    pub file_id: String,
    pub path: Option<String>,
    pub thread_id: String,
    pub message_id: String,
    pub author: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentsChangedPayload {
    pub project_id: String,
    pub file_ids: Vec<String>,
    pub paths: Vec<String>,
    pub mentioned: Vec<MentionedPayload>,
    pub local: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotSentComment {
    pub file_id: String,
    pub path: Option<String>,
    pub thread_id: CommentId,
    pub message_id: CommentId,
    pub at: i64,
    pub edited_at: Option<i64>,
    pub new_thread: bool,
    pub edit: bool,
    pub quote: String,
    pub body: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentsNotSentPayload {
    pub project_id: String,
    pub comments: Vec<NotSentComment>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentThreadList<Thread = CommentThread> {
    pub rev: Option<u64>,
    pub threads: Vec<Thread>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentCount {
    pub path: String,
    pub open: usize,
    pub resolved: usize,
    pub waiting: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CommentSwitches {
    pub server: bool,
    pub project: bool,
    #[serde(default)]
    pub reactions: bool,
}

impl Default for CommentSwitches {
    fn default() -> Self {
        CommentSwitches {
            server: true,
            project: true,
            reactions: false,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentsStatus {
    pub server_allowed: bool,
    pub project_enabled: bool,
    pub can_comment: bool,
    pub reactions: bool,
    pub moderate: bool,
    pub typing: bool,
    pub suggestion_threads: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentsStatusPayload {
    pub project_id: String,
    pub status: CommentsStatus,
}

pub(crate) struct Commenter {
    pub account: AccountId,
    pub role: ProjectRole,
    pub switches: CommentSwitches,
}

fn refused(status: u16, code: &str, message: &str) -> CollabError {
    CollabError::Api {
        status,
        code: code.to_owned(),
        message: message.to_owned(),
    }
}

fn not_shared() -> CollabError {
    refused(404, "not_found", "this project is not shared")
}

fn not_live() -> CollabError {
    refused(404, "not_live", "this project is not live")
}

fn refusal_code(code: &str) -> Option<&'static str> {
    Some(match code {
        "not_live" => "comment_not_live",
        "not_yours" => "comment_not_yours",
        "comments_off_server" => "comment_off_server",
        "comments_off_project" => "comment_off_project",
        "viewer" => "comment_viewer",
        "someone_replied" => "comment_someone_replied",
        "message_deleted" => "comment_message_deleted",
        "selection_changed" => "comment_selection_changed",
        "too_large" => "comment_too_long",
        "empty" => "comment_empty",
        _ => return None,
    })
}

fn io(error: impl std::fmt::Display) -> CollabError {
    CollabError::Io(error.to_string())
}

impl Commenter {
    pub(crate) fn may_write(&self) -> Result<(), CollabError> {
        if !self.switches.server {
            return Err(refused(
                403,
                "comments_off_server",
                "comments are turned off on this server",
            ));
        }
        if !self.switches.project {
            return Err(refused(
                403,
                "comments_off_project",
                "comments are turned off for this project",
            ));
        }
        if !project_role_allows(self.role, ProjectAction::Comment) {
            return Err(refused(
                403,
                "viewer",
                "viewers can read comments but not write them",
            ));
        }
        Ok(())
    }
}

fn switches_file(paths: &CollabPaths, project_id: &str) -> Result<PathBuf, CollabError> {
    Ok(paths.project_dir(project_id)?.join(SWITCHES_FILE))
}

pub(crate) fn load_switches(paths: &CollabPaths, project_id: &str) -> CommentSwitches {
    switches_file(paths, project_id)
        .ok()
        .and_then(|file| std::fs::read(file).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn save_switches(
    paths: &CollabPaths,
    project_id: &str,
    switches: CommentSwitches,
) -> Result<(), CollabError> {
    let file = switches_file(paths, project_id)?;
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).map_err(io)?;
    }
    let bytes = serde_json::to_vec(&switches).map_err(io)?;
    write_atomic(&file, &bytes)
}

pub(crate) fn reactions_allowed(switches: CommentSwitches) -> Result<(), CollabError> {
    if switches.server && switches.reactions {
        return Ok(());
    }
    Err(refused(
        403,
        "reactions_off",
        "reactions are turned off on this server",
    ))
}

pub(crate) fn status_of(switches: CommentSwitches, role: ProjectRole) -> CommentsStatus {
    CommentsStatus {
        server_allowed: switches.server,
        project_enabled: switches.project,
        can_comment: switches.server
            && switches.project
            && project_role_allows(role, ProjectAction::Comment),
        reactions: switches.reactions && switches.server,
        moderate: role == ProjectRole::Owner,
        typing: true,
        suggestion_threads: true,
    }
}

pub(crate) fn settle_status(
    paths: &CollabPaths,
    project_id: &str,
    fetched: Result<CommentSwitches, CollabError>,
    role: ProjectRole,
) -> CommentsStatus {
    let mut switches = load_switches(paths, project_id);
    if let Ok(fetched) = fetched {
        switches = fetched;
        let _ = save_switches(paths, project_id, switches);
    }
    status_of(switches, role)
}

fn layout_of(doc: &ProjectDoc) -> Layout {
    doc.nodes()
        .map(|nodes| materialize::layout(&nodes))
        .unwrap_or_default()
}

fn file_at(doc: &ProjectDoc, path: &str) -> Result<String, CollabError> {
    layout_of(doc)
        .into_iter()
        .find(|(_, placed)| placed.path == path && placed.kind == NodeKind::Text)
        .map(|(id, _)| id)
        .ok_or_else(|| refused(404, "not_found", "this file is not in the shared project"))
}

fn path_in(layout: &Layout, file_id: &str) -> Option<String> {
    layout.get(file_id).map(|placed| placed.path.clone())
}

pub(crate) fn counts_in(live: &LiveProject) -> Result<Vec<CommentCount>, CollabError> {
    let doc = live.doc();
    let waiting = live.waiting_messages();
    let commented = doc.commented_files();
    let mut counts = Vec::new();
    for (file, placed) in layout_of(doc) {
        if placed.kind != NodeKind::Text || !commented.contains(&file) {
            continue;
        }
        let threads = doc.comment_threads(&file)?;
        if threads.is_empty() {
            continue;
        }
        let resolved = threads
            .iter()
            .filter(|thread| thread.resolved.is_some())
            .count();
        counts.push(CommentCount {
            path: placed.path,
            open: threads.len() - resolved,
            resolved,
            waiting: threads
                .iter()
                .flat_map(|thread| &thread.messages)
                .filter(|message| waiting.contains(&message.id.to_string()))
                .count(),
        });
    }
    counts.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(counts)
}

pub(crate) fn thread_list_at(
    live: &LiveProject,
    path: &str,
) -> Result<CommentThreadList, CollabError> {
    let file = file_at(live.doc(), path)?;
    let mut threads = live.doc().comment_threads(&file)?;
    live.mark_pending_threads(&mut threads);
    Ok(CommentThreadList {
        rev: live.editor_rev(&file),
        threads,
    })
}

fn with_pending(live: &LiveProject, mut thread: CommentThread) -> CommentThread {
    live.mark_pending_threads(std::slice::from_mut(&mut thread));
    thread
}

fn message_pending(live: &LiveProject, mut message: CommentMessage) -> CommentMessage {
    live.mark_pending_messages(std::slice::from_mut(&mut message));
    message
}

pub(crate) fn command_error(error: CollabError) -> CollabCommandError {
    if let CollabError::Api { code, message, .. } = &error {
        if let Some(mapped) = refusal_code(code) {
            return CollabCommandError {
                code: mapped,
                message: message.clone(),
            };
        }
    }
    CollabCommandError::from(error)
}

fn local_change(project_id: &str, file_id: &str, path: Option<String>) -> CommentsChangedPayload {
    CommentsChangedPayload {
        project_id: project_id.to_owned(),
        file_ids: vec![file_id.to_owned()],
        paths: path.into_iter().collect(),
        mentioned: Vec::new(),
        local: true,
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn create_at(
    live: &mut LiveProject,
    who: &Commenter,
    path: &str,
    from: usize,
    to: usize,
    rev: Option<u64>,
    body: &str,
    members: &[CommentMember],
    now: i64,
) -> Result<CommentThread, CollabError> {
    who.may_write()?;
    let file = file_at(live.doc(), path)?;
    if rev.is_some() && rev != live.editor_rev(&file) {
        return Err(refused(
            409,
            "selection_changed",
            "the text changed while the comment was written",
        ));
    }
    let thread = live.comment_doc().create_comment_thread(
        &file,
        from,
        to,
        who.account,
        now,
        body,
        &mentions_in(body, members),
    )?;
    Ok(with_pending(live, thread))
}

pub(crate) fn reply_in(
    live: &mut LiveProject,
    who: &Commenter,
    file_id: &str,
    thread: CommentId,
    body: &str,
    members: &[CommentMember],
    now: i64,
) -> Result<CommentMessage, CollabError> {
    who.may_write()?;
    let message = live.comment_doc().reply_to_comment(
        file_id,
        thread,
        who.account,
        now,
        body,
        &mentions_in(body, members),
    )?;
    Ok(message_pending(live, message))
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn edit_in(
    live: &mut LiveProject,
    who: &Commenter,
    file_id: &str,
    thread: CommentId,
    message: CommentId,
    body: &str,
    members: &[CommentMember],
    now: i64,
) -> Result<CommentMessage, CollabError> {
    who.may_write()?;
    let message = live.comment_doc().edit_comment(
        file_id,
        thread,
        message,
        who.account,
        now,
        body,
        &mentions_in(body, members),
    )?;
    Ok(message_pending(live, message))
}

pub(crate) fn delete_in(
    live: &mut LiveProject,
    who: &Commenter,
    file_id: &str,
    thread: CommentId,
    message: CommentId,
) -> Result<(), CollabError> {
    who.may_write()?;
    live.comment_doc()
        .delete_comment(file_id, thread, message, who.account)
}

fn thread_after(
    live: &LiveProject,
    file_id: &str,
    thread: CommentId,
) -> Result<CommentThread, CollabError> {
    let found = live
        .doc()
        .comment_thread(file_id, thread)?
        .ok_or_else(|| refused(404, "not_found", "this comment thread is gone"))?;
    Ok(with_pending(live, found))
}

pub(crate) fn resolve_in(
    live: &mut LiveProject,
    who: &Commenter,
    file_id: &str,
    thread: CommentId,
    now: i64,
) -> Result<CommentThread, CollabError> {
    who.may_write()?;
    live.comment_doc()
        .resolve_comment_thread(file_id, thread, who.account, now)?;
    thread_after(live, file_id, thread)
}

pub(crate) fn reopen_in(
    live: &mut LiveProject,
    who: &Commenter,
    file_id: &str,
    thread: CommentId,
) -> Result<CommentThread, CollabError> {
    who.may_write()?;
    live.comment_doc().reopen_comment_thread(file_id, thread)?;
    thread_after(live, file_id, thread)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn react_in(
    live: &mut LiveProject,
    who: &Commenter,
    file_id: &str,
    thread: CommentId,
    message: CommentId,
    emoji: &str,
    on: bool,
    now: i64,
) -> Result<CommentThread, CollabError> {
    who.may_write()?;
    reactions_allowed(who.switches)?;
    let doc = live.comment_doc();
    let reacted = if on {
        doc.react_to_comment(file_id, thread, message, emoji, who.account, now)
    } else {
        doc.unreact_to_comment(file_id, thread, message, emoji, who.account)
    }?;
    Ok(with_pending(live, reacted))
}

pub(crate) fn remove_in(
    live: &mut LiveProject,
    who: &Commenter,
    file_id: &str,
    thread: CommentId,
    message: CommentId,
) -> Result<(), CollabError> {
    who.may_write()?;
    if who.role != ProjectRole::Owner {
        return Err(refused(
            403,
            "not_yours",
            "only the project owner can remove someone else's comment",
        ));
    }
    live.comment_doc()
        .moderate_comment(file_id, thread, message, who.account)
}

pub(crate) fn delete_thread_in(
    live: &mut LiveProject,
    who: &Commenter,
    file_id: &str,
    thread: CommentId,
) -> Result<(), CollabError> {
    who.may_write()?;
    live.comment_doc()
        .delete_comment_thread(file_id, thread, who.account)
}

fn payload_for(
    project_id: &str,
    me: AccountId,
    changes: CommentChanges,
    layout: &Layout,
) -> CommentsChangedPayload {
    CommentsChangedPayload {
        project_id: project_id.to_owned(),
        file_ids: changes.files.iter().cloned().collect(),
        paths: changes
            .files
            .iter()
            .filter_map(|file| path_in(layout, file))
            .collect(),
        mentioned: changes
            .mentions
            .into_iter()
            .filter(|mention| mention.author != me && mention.mentions.contains(&me))
            .map(|mention| MentionedPayload {
                path: path_in(layout, &mention.file_id),
                file_id: mention.file_id,
                thread_id: mention.thread_id.to_string(),
                message_id: mention.message_id.to_string(),
                author: mention.author.to_string(),
            })
            .collect(),
        local: false,
    }
}

pub(crate) fn announce(
    project_id: &str,
    live: &SharedLive,
    me: AccountId,
    host: &dyn LiveHost,
    local: bool,
) {
    let (changes, layout) = {
        let mut live = live.lock().unwrap_or_else(PoisonError::into_inner);
        let changes = live.take_comment_changes();
        if changes.is_empty() {
            return;
        }
        (changes, layout_of(live.doc()))
    };
    host.comments_changed(CommentsChangedPayload {
        local,
        ..payload_for(project_id, me, changes, &layout)
    });
}

pub(crate) fn switched(
    paths: &CollabPaths,
    project_id: &str,
    switches: oleafly_collab_protocol::frames::CommentSwitches,
    role: ProjectRole,
    host: &dyn LiveHost,
) {
    let fetched = CommentSwitches {
        server: switches.server,
        project: switches.project,
        reactions: load_switches(paths, project_id).reactions,
    };
    let status = settle_status(paths, project_id, Ok(fetched), role);
    host.comments_status(CommentsStatusPayload {
        project_id: project_id.to_owned(),
        status,
    });
}

pub(crate) fn tell_not_sent(
    project_id: &str,
    live: &SharedLive,
    unsent: Vec<UnsentComment>,
    host: &dyn LiveHost,
) {
    let layout = layout_of(live.lock().unwrap_or_else(PoisonError::into_inner).doc());
    let comments = unsent
        .into_iter()
        .map(|comment| NotSentComment {
            path: path_in(&layout, &comment.file_id),
            file_id: comment.file_id,
            thread_id: comment.thread_id,
            message_id: comment.message_id,
            at: comment.at,
            edited_at: comment.edited_at,
            new_thread: comment.new_thread,
            edit: comment.edit,
            quote: comment.quote,
            body: comment.body,
        })
        .collect();
    host.comments_not_sent(CommentsNotSentPayload {
        project_id: project_id.to_owned(),
        comments,
    });
}

pub async fn list_threads(
    state: &CollabState,
    project_id: &str,
    path: &str,
) -> Result<CommentThreadList, CollabError> {
    if let Some(listed) = super::live::read_live(project_id, |live| thread_list_at(live, path)) {
        return listed;
    }
    let paths = state.paths()?;
    load_binding(paths, project_id)?.ok_or_else(not_shared)?;
    let dir = paths.document_dir(project_id)?;
    let path = path.to_owned();
    tokio::task::spawn_blocking(move || {
        let saved = LiveProject::load(&dir, ProjectRole::Viewer)?;
        thread_list_at(&saved, &path)
    })
    .await
    .map_err(io)?
}

pub async fn count_comments(
    state: &CollabState,
    project_id: &str,
) -> Result<Vec<CommentCount>, CollabError> {
    if let Some(counted) = super::live::read_live(project_id, counts_in) {
        return counted;
    }
    let paths = state.paths()?;
    load_binding(paths, project_id)?.ok_or_else(not_shared)?;
    let dir = paths.document_dir(project_id)?;
    tokio::task::spawn_blocking(move || {
        let saved = LiveProject::load(&dir, ProjectRole::Viewer)?;
        counts_in(&saved)
    })
    .await
    .map_err(io)?
}

pub async fn comment_file_path(
    state: &CollabState,
    project_id: &str,
    file_id: &str,
) -> Result<Option<String>, CollabError> {
    let wanted = file_id.to_owned();
    if let Some(found) =
        super::live::read_live(project_id, |live| path_in(&layout_of(live.doc()), &wanted))
    {
        return Ok(found);
    }
    let paths = state.paths()?;
    load_binding(paths, project_id)?.ok_or_else(not_shared)?;
    let dir = paths.document_dir(project_id)?;
    let file_id = file_id.to_owned();
    tokio::task::spawn_blocking(move || {
        let saved = LiveProject::load(&dir, ProjectRole::Viewer)?;
        Ok(path_in(&layout_of(saved.doc()), &file_id))
    })
    .await
    .map_err(io)?
}

pub async fn comments_status(
    state: &CollabState,
    host: &dyn CollabHost,
    project_id: &str,
) -> Result<CommentsStatus, CollabError> {
    let paths = state.paths()?;
    let binding = load_binding(paths, project_id)?.ok_or_else(not_shared)?;
    let shared = binding.shared_project_id;
    let fetched = authed(state, host, binding.server_id, |client, access| {
        Box::pin(async move {
            let manifest = client.capabilities().await?;
            let summary = client.project(access, shared).await?;
            Ok(CommentSwitches {
                server: manifest.features.comments,
                project: summary.comments_enabled,
                reactions: manifest.features.reactions,
            })
        })
    })
    .await;
    let role = super::live::read_live(project_id, LiveProject::role).unwrap_or(binding.role);
    Ok(settle_status(paths, project_id, fetched, role))
}

pub async fn set_comments_enabled(
    state: &CollabState,
    host: &dyn CollabHost,
    project_id: &str,
    enabled: bool,
) -> Result<(ProjectSummary, CommentsStatus), CollabError> {
    let paths = state.paths()?;
    let binding = load_binding(paths, project_id)?.ok_or_else(not_shared)?;
    let shared = binding.shared_project_id;
    let summary = authed(state, host, binding.server_id, |client, access| {
        Box::pin(async move {
            let patch = ProjectPatch {
                comments_enabled: Some(enabled),
                ..ProjectPatch::default()
            };
            client.patch_project(access, shared, &patch).await
        })
    })
    .await?;
    let mut switches = load_switches(paths, project_id);
    switches.project = summary.comments_enabled;
    save_switches(paths, project_id, switches)?;
    let status = status_of(switches, summary.role);
    Ok((summary, status))
}

pub(crate) fn write_comment<T>(
    state: &CollabState,
    project_id: &str,
    work: impl FnOnce(&mut LiveProject, &Commenter) -> Result<T, CollabError>,
) -> Result<T, CollabError> {
    let switches = load_switches(state.paths()?, project_id);
    if super::live::read_live(project_id, |_| ()).is_none() {
        return Err(not_live());
    }
    super::live::comment_live(project_id, |live, account| {
        let who = Commenter {
            account,
            role: live.role(),
            switches,
        };
        work(live, &who)
    })
}

pub(crate) fn tell_local(app: &tauri::AppHandle, project_id: &str, file_id: &str) {
    let path = super::live::read_live(project_id, |live| path_in(&layout_of(live.doc()), file_id))
        .flatten();
    let _ = app.emit(
        COMMENTS_CHANGED_EVENT,
        local_change(project_id, file_id, path),
    );
}

pub(crate) fn server_members(
    members: Vec<OnlineMember>,
) -> Result<Vec<CommentMember>, CollabCommandError> {
    members
        .into_iter()
        .map(|member| {
            Ok(CommentMember {
                account_id: parse_id(&member.account_id, "member")?,
                display_name: member.display_name,
                login: member.login,
            })
        })
        .collect()
}

fn thread_id(text: &str) -> Result<CommentId, CollabCommandError> {
    parse_id(text, "comment thread")
}

fn message_id(text: &str) -> Result<CommentId, CollabCommandError> {
    parse_id(text, "comment")
}

#[tauri::command]
pub async fn collab_comments_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
) -> Result<CommentsStatus, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return Ok(live.comments_status());
    }
    let host = AppHost::new(app);
    comments_status(state.inner(), &host, &project_id)
        .await
        .map_err(CollabCommandError::from)
}

#[tauri::command]
pub async fn collab_comments_set_enabled(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
    enabled: bool,
) -> Result<ProjectSummary, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return Err(live.comments_switch_refused());
    }
    let host = AppHost::new(app.clone());
    let (summary, status) = set_comments_enabled(state.inner(), &host, &project_id, enabled)
        .await
        .map_err(CollabCommandError::from)?;
    let _ = app.emit(
        COMMENTS_STATUS_EVENT,
        CommentsStatusPayload { project_id, status },
    );
    Ok(summary)
}

#[tauri::command]
pub async fn collab_comment_thread_list(
    state: tauri::State<'_, CollabState>,
    project_id: String,
    path: String,
) -> Result<ByBackend<CommentThreadList, CommentThreadList<OnlineThread>>, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return live.thread_list(&path).map(ByBackend::Online);
    }
    list_threads(state.inner(), &project_id, &path)
        .await
        .map(ByBackend::Server)
        .map_err(CollabCommandError::from)
}

#[tauri::command]
pub async fn collab_comment_counts(
    state: tauri::State<'_, CollabState>,
    project_id: String,
) -> Result<Vec<CommentCount>, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return Ok(live.comment_counts());
    }
    count_comments(state.inner(), &project_id)
        .await
        .map_err(CollabCommandError::from)
}

#[tauri::command]
pub async fn collab_comment_file_path(
    state: tauri::State<'_, CollabState>,
    project_id: String,
    file_id: String,
) -> Result<Option<String>, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return Ok(live.file_path(&file_id));
    }
    comment_file_path(state.inner(), &project_id, &file_id)
        .await
        .map_err(CollabCommandError::from)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn collab_comment_create(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
    path: String,
    from: usize,
    to: usize,
    rev: Option<u64>,
    body: String,
    members: Vec<OnlineMember>,
) -> Result<ByBackend<CommentThread, OnlineThread>, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        let out = live
            .comment(&path, from, to, rev, &body, &members)
            .await
            .map(ByBackend::Online)?;
        crate::app_usage::feature_event(
            "collab.comment",
            "collab.comment",
            "collab",
            Some(true),
            None,
            &[],
        );
        return Ok(out);
    }
    let members = server_members(members)?;
    let thread = write_comment(state.inner(), &project_id, |live, who| {
        create_at(live, who, &path, from, to, rev, &body, &members, now_ms())
    })
    .map_err(command_error)?;
    tell_local(&app, &project_id, &thread.file_id);
    crate::app_usage::feature_event(
        "collab.comment",
        "collab.comment",
        "collab",
        Some(true),
        None,
        &[],
    );
    Ok(ByBackend::Server(thread))
}

#[tauri::command]
pub async fn collab_comment_reply(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
    file_id: String,
    thread_id: String,
    body: String,
    members: Vec<OnlineMember>,
) -> Result<ByBackend<CommentMessage, OnlineMessage>, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        let out = live
            .reply(&file_id, &thread_id, &body, &members)
            .await
            .map(ByBackend::Online)?;
        crate::app_usage::feature_event(
            "collab.comment",
            "collab.comment",
            "collab",
            Some(true),
            None,
            &[],
        );
        return Ok(out);
    }
    let (thread, members) = (self::thread_id(&thread_id)?, server_members(members)?);
    let message = write_comment(state.inner(), &project_id, |live, who| {
        reply_in(live, who, &file_id, thread, &body, &members, now_ms())
    })
    .map_err(command_error)?;
    tell_local(&app, &project_id, &file_id);
    crate::app_usage::feature_event(
        "collab.comment",
        "collab.comment",
        "collab",
        Some(true),
        None,
        &[],
    );
    Ok(ByBackend::Server(message))
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn collab_comment_edit(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
    file_id: String,
    thread_id: String,
    message_id: String,
    body: String,
    members: Vec<OnlineMember>,
) -> Result<ByBackend<CommentMessage, OnlineMessage>, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return live
            .edit_message(&file_id, &thread_id, &message_id, &body, &members)
            .await
            .map(ByBackend::Online);
    }
    let (thread, message) = (self::thread_id(&thread_id)?, self::message_id(&message_id)?);
    let members = server_members(members)?;
    let message = write_comment(state.inner(), &project_id, |live, who| {
        edit_in(
            live,
            who,
            &file_id,
            thread,
            message,
            &body,
            &members,
            now_ms(),
        )
    })
    .map_err(command_error)?;
    tell_local(&app, &project_id, &file_id);
    Ok(ByBackend::Server(message))
}

#[tauri::command]
pub async fn collab_comment_delete(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
    file_id: String,
    thread_id: String,
    message_id: String,
) -> Result<(), CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return live
            .delete_message(&file_id, &thread_id, &message_id, true)
            .await;
    }
    let (thread, message) = (self::thread_id(&thread_id)?, self::message_id(&message_id)?);
    write_comment(state.inner(), &project_id, |live, who| {
        delete_in(live, who, &file_id, thread, message)
    })
    .map_err(command_error)?;
    tell_local(&app, &project_id, &file_id);
    Ok(())
}

#[tauri::command]
pub async fn collab_comment_resolve(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
    file_id: String,
    thread_id: String,
) -> Result<ByBackend<CommentThread, OnlineThread>, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return live
            .set_resolved(&file_id, &thread_id, true)
            .await
            .map(ByBackend::Online);
    }
    let thread = self::thread_id(&thread_id)?;
    let thread = write_comment(state.inner(), &project_id, |live, who| {
        resolve_in(live, who, &file_id, thread, now_ms())
    })
    .map_err(command_error)?;
    tell_local(&app, &project_id, &file_id);
    Ok(ByBackend::Server(thread))
}

#[tauri::command]
pub async fn collab_comment_reopen(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
    file_id: String,
    thread_id: String,
) -> Result<ByBackend<CommentThread, OnlineThread>, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return live
            .set_resolved(&file_id, &thread_id, false)
            .await
            .map(ByBackend::Online);
    }
    let thread = self::thread_id(&thread_id)?;
    let thread = write_comment(state.inner(), &project_id, |live, who| {
        reopen_in(live, who, &file_id, thread)
    })
    .map_err(command_error)?;
    tell_local(&app, &project_id, &file_id);
    Ok(ByBackend::Server(thread))
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn collab_comment_react(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
    file_id: String,
    thread_id: String,
    message_id: String,
    emoji: String,
    on: bool,
) -> Result<CommentThread, CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return Err(live.reactions_refused());
    }
    let (thread, message) = (self::thread_id(&thread_id)?, self::message_id(&message_id)?);
    let thread = write_comment(state.inner(), &project_id, |live, who| {
        react_in(live, who, &file_id, thread, message, &emoji, on, now_ms())
    })
    .map_err(command_error)?;
    tell_local(&app, &project_id, &file_id);
    Ok(thread)
}

#[tauri::command]
pub async fn collab_comment_remove(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
    file_id: String,
    thread_id: String,
    message_id: String,
) -> Result<(), CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return live
            .delete_message(&file_id, &thread_id, &message_id, false)
            .await;
    }
    let (thread, message) = (self::thread_id(&thread_id)?, self::message_id(&message_id)?);
    write_comment(state.inner(), &project_id, |live, who| {
        remove_in(live, who, &file_id, thread, message)
    })
    .map_err(command_error)?;
    tell_local(&app, &project_id, &file_id);
    Ok(())
}

#[tauri::command]
pub async fn collab_comment_thread_delete(
    app: tauri::AppHandle,
    state: tauri::State<'_, CollabState>,
    project_id: String,
    file_id: String,
    thread_id: String,
) -> Result<(), CollabCommandError> {
    if let Some(live) = live_now(&project_id) {
        return live.delete_thread(&file_id, &thread_id).await;
    }
    let thread = self::thread_id(&thread_id)?;
    write_comment(state.inner(), &project_id, |live, who| {
        delete_thread_in(live, who, &file_id, thread)
    })
    .map_err(command_error)?;
    tell_local(&app, &project_id, &file_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use oleafly_collab::doc::NodeKind;

    use super::*;
    use crate::collab::live::{
        MergedPayload, NewDevicePayload, PresenceLeftPayload, PresencePayload, RolePayload,
        StatusPayload,
    };
    use crate::folder_watch::FolderChange;

    const TEXT: &str = "The quick brown fox jumps over the lazy dog.\n";

    fn threads_at(doc: &ProjectDoc, path: &str) -> Result<Vec<CommentThread>, CollabError> {
        doc.comment_threads(&file_at(doc, path)?)
    }

    #[derive(Default)]
    struct HeardComments(
        Mutex<Vec<CommentsChangedPayload>>,
        Mutex<Vec<CommentsNotSentPayload>>,
        Mutex<Vec<CommentsStatusPayload>>,
    );

    impl HeardComments {
        fn taken(&self) -> Vec<CommentsChangedPayload> {
            std::mem::take(&mut *self.0.lock().unwrap())
        }
    }

    impl oleafly_live::DiskHost for HeardComments {
        fn status(&self, _: StatusPayload) {}
        fn role(&self, _: RolePayload) {}
        fn presence(&self, _: PresencePayload) {}
        fn presence_left(&self, _: PresenceLeftPayload) {}
        fn folder_changed(&self, _: FolderChange) {}
    }

    impl LiveHost for HeardComments {
        fn merged(&self, _: MergedPayload) {}
        fn new_device(&self, _: NewDevicePayload) {}

        fn comments_changed(&self, payload: CommentsChangedPayload) {
            self.0.lock().unwrap().push(payload);
        }

        fn comments_not_sent(&self, payload: CommentsNotSentPayload) {
            self.1.lock().unwrap().push(payload);
        }

        fn comments_status(&self, payload: CommentsStatusPayload) {
            self.2.lock().unwrap().push(payload);
        }
    }

    struct Side {
        live: SharedLive,
        who: Commenter,
    }

    fn sides() -> (Side, Side, String) {
        let mut doc = ProjectDoc::create().unwrap();
        let chapters = doc
            .add_node(None, "chapters", NodeKind::Dir, None, "")
            .unwrap();
        let intro = doc
            .add_node(Some(&chapters), "intro.tex", NodeKind::Text, None, TEXT)
            .unwrap();
        let snapshot = doc.snapshot().unwrap();
        let alice = Side {
            live: Arc::new(Mutex::new(LiveProject::new(doc, 0, ProjectRole::Owner))),
            who: Commenter {
                account: AccountId::new_v7(),
                role: ProjectRole::Owner,
                switches: REACTING,
            },
        };
        let bob = Side {
            live: Arc::new(Mutex::new(LiveProject::new(
                ProjectDoc::load(&snapshot).unwrap(),
                0,
                ProjectRole::Editor,
            ))),
            who: Commenter {
                account: AccountId::new_v7(),
                role: ProjectRole::Editor,
                switches: REACTING,
            },
        };
        (alice, bob, intro)
    }

    const REACTING: CommentSwitches = CommentSwitches {
        server: true,
        project: true,
        reactions: true,
    };

    #[test]
    fn a_reaction_is_refused_while_reactions_are_off_on_the_server() {
        let (alice, _bob, intro) = sides();
        let mut live = alice.live.lock().unwrap();
        let thread = create_at(
            &mut live,
            &alice.who,
            "chapters/intro.tex",
            0,
            5,
            None,
            "Quick?",
            &[],
            1,
        )
        .unwrap();
        let off = Commenter {
            switches: CommentSwitches::default(),
            ..alice.who
        };
        let refused = react_in(
            &mut live,
            &off,
            &intro,
            thread.id,
            thread.messages[0].id,
            "👍",
            true,
            2,
        )
        .unwrap_err();
        assert_eq!(command_error(refused).code, "forbidden");
        let listed = threads_at(live.doc(), "chapters/intro.tex").unwrap();
        assert!(listed[0].messages[0].reactions.is_empty());
    }

    fn member(account: AccountId, name: &str) -> CommentMember {
        CommentMember {
            account_id: account,
            display_name: name.to_owned(),
            login: None,
        }
    }

    fn deliver(from: &Side, to: &Side, seq: u64) {
        let outgoing = from.live.lock().unwrap().next_outgoing().unwrap().unwrap();
        assert!(to
            .live
            .lock()
            .unwrap()
            .import_update(seq, &outgoing.payload)
            .unwrap());
        from.live.lock().unwrap().acknowledged(outgoing.batch, seq);
    }

    fn code(error: CollabError) -> String {
        match error {
            CollabError::Api { code, .. } => code,
            other => panic!("expected a refusal, got {other:?}"),
        }
    }

    #[test]
    fn comments_round_trip_through_the_commands_and_the_other_side_hears_of_them() {
        let (alice, bob, intro) = sides();
        let members = vec![
            member(alice.who.account, "Alice Chen"),
            member(bob.who.account, "Bob Smith"),
        ];
        let (from, to) = (10, 19);
        let thread = {
            let mut live = alice.live.lock().unwrap();
            create_at(
                &mut live,
                &alice.who,
                "chapters/intro.tex",
                from,
                to,
                None,
                "@Bob Smith is this colour right?",
                &members,
                100,
            )
            .unwrap()
        };
        assert_eq!(thread.file_id, intro);
        assert_eq!(thread.anchor.quote, "brown fox");
        assert_eq!(thread.messages[0].mentions, vec![bob.who.account]);
        let heard = HeardComments::default();
        announce("paper", &alice.live, alice.who.account, &heard, false);
        assert!(heard.taken().is_empty());
        deliver(&alice, &bob, 1);
        announce("paper", &bob.live, bob.who.account, &heard, false);
        assert_eq!(
            heard.taken(),
            vec![CommentsChangedPayload {
                project_id: "paper".to_owned(),
                file_ids: vec![intro.clone()],
                paths: vec!["chapters/intro.tex".to_owned()],
                mentioned: vec![MentionedPayload {
                    file_id: intro.clone(),
                    path: Some("chapters/intro.tex".to_owned()),
                    thread_id: thread.id.to_string(),
                    message_id: thread.messages[0].id.to_string(),
                    author: alice.who.account.to_string(),
                }],
                local: false,
            }]
        );
        announce("paper", &bob.live, bob.who.account, &heard, false);
        assert!(heard.taken().is_empty());
        let reply = {
            let mut live = bob.live.lock().unwrap();
            let reply =
                reply_in(&mut live, &bob.who, &intro, thread.id, "Yes", &members, 200).unwrap();
            let edited = edit_in(
                &mut live,
                &bob.who,
                &intro,
                thread.id,
                reply.id,
                "Yes, brown",
                &members,
                210,
            )
            .unwrap();
            assert_eq!(edited.edited_at, Some(210));
            resolve_in(&mut live, &bob.who, &intro, thread.id, 220).unwrap();
            let first = thread.messages[0].id;
            let reacted = react_in(
                &mut live, &bob.who, &intro, thread.id, first, "👍", true, 230,
            )
            .unwrap();
            assert_eq!(reacted.messages[0].reactions[0].by, vec![bob.who.account]);
            react_in(
                &mut live, &bob.who, &intro, thread.id, first, "👀", true, 231,
            )
            .unwrap();
            let taken = react_in(
                &mut live, &bob.who, &intro, thread.id, first, "👀", false, 232,
            )
            .unwrap();
            assert_eq!(taken.messages[0].reactions.len(), 1);
            reply
        };
        deliver(&bob, &alice, 2);
        announce("paper", &alice.live, alice.who.account, &heard, false);
        let told = heard.taken();
        assert_eq!(told.len(), 1);
        assert!(told[0].mentioned.is_empty());
        let listed = threads_at(alice.live.lock().unwrap().doc(), "chapters/intro.tex").unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].messages[1].body, "Yes, brown");
        assert_eq!(
            listed[0].resolved.map(|resolved| resolved.by),
            Some(bob.who.account)
        );
        assert_eq!(
            serde_json::to_value(&listed[0].messages[0].reactions).unwrap(),
            serde_json::json!([{ "emoji": "👍", "by": [bob.who.account.to_string()] }])
        );
        {
            let mut live = alice.live.lock().unwrap();
            let reopened = reopen_in(&mut live, &alice.who, &intro, thread.id).unwrap();
            assert_eq!(reopened.resolved, None);
            assert_eq!(
                code(delete_in(&mut live, &alice.who, &intro, thread.id, reply.id).unwrap_err()),
                "not_yours"
            );
            assert_eq!(
                code(delete_thread_in(&mut live, &alice.who, &intro, thread.id).unwrap_err()),
                "someone_replied"
            );
        }
        {
            let mut live = bob.live.lock().unwrap();
            delete_in(&mut live, &bob.who, &intro, thread.id, reply.id).unwrap();
        }
        deliver(&bob, &alice, 3);
        let mut live = alice.live.lock().unwrap();
        delete_thread_in(&mut live, &alice.who, &intro, thread.id).unwrap();
        assert!(threads_at(live.doc(), "chapters/intro.tex")
            .unwrap()
            .is_empty());
        assert!(live.take_disk_work().is_empty());
    }

    #[test]
    fn viewers_and_switched_off_projects_cannot_comment_but_can_read() {
        let (alice, _bob, _intro) = sides();
        let mut live = alice.live.lock().unwrap();
        create_at(
            &mut live,
            &alice.who,
            "chapters/intro.tex",
            4,
            9,
            None,
            "Quick?",
            &[],
            1,
        )
        .unwrap();
        let mut refusals = Vec::new();
        for who in [
            Commenter {
                account: AccountId::new_v7(),
                role: ProjectRole::Viewer,
                switches: CommentSwitches::default(),
            },
            Commenter {
                account: alice.who.account,
                role: ProjectRole::Owner,
                switches: CommentSwitches {
                    server: true,
                    project: false,
                    reactions: true,
                },
            },
            Commenter {
                account: alice.who.account,
                role: ProjectRole::Owner,
                switches: CommentSwitches {
                    server: false,
                    project: true,
                    reactions: true,
                },
            },
        ] {
            let refused = create_at(
                &mut live,
                &who,
                "chapters/intro.tex",
                10,
                15,
                None,
                "Nope",
                &[],
                2,
            )
            .unwrap_err();
            refusals.push(command_error(refused).code);
            let listed = threads_at(live.doc(), "chapters/intro.tex").unwrap();
            let thread = &listed[0];
            let reaction = react_in(
                &mut live,
                &who,
                &thread.file_id,
                thread.id,
                thread.messages[0].id,
                "👍",
                true,
                3,
            )
            .unwrap_err();
            refusals.push(command_error(reaction).code);
        }
        assert_eq!(
            refusals,
            vec![
                "comment_viewer",
                "comment_viewer",
                "comment_off_project",
                "comment_off_project",
                "comment_off_server",
                "comment_off_server"
            ]
        );
        let listed = threads_at(live.doc(), "chapters/intro.tex").unwrap();
        let first = &listed[0];
        assert!(first.messages[0].reactions.is_empty());
        assert_eq!(
            command_error(
                react_in(
                    &mut live,
                    &alice.who,
                    &first.file_id,
                    first.id,
                    first.messages[0].id,
                    "not one",
                    true,
                    4
                )
                .unwrap_err()
            )
            .code,
            "invalid"
        );
        assert_eq!(
            threads_at(live.doc(), "chapters/intro.tex").unwrap().len(),
            1
        );
        assert_eq!(
            code(threads_at(live.doc(), "chapters").unwrap_err()),
            "not_found"
        );
        assert_eq!(
            code(
                create_at(
                    &mut live,
                    &alice.who,
                    "missing.tex",
                    0,
                    1,
                    None,
                    "Hi",
                    &[],
                    3
                )
                .unwrap_err()
            ),
            "not_found"
        );
    }

    #[test]
    fn comments_switched_elsewhere_are_remembered_and_shown_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let paths = CollabPaths::new(dir.path().join("collab"));
        let heard = HeardComments::default();
        let refusal = |paths: &CollabPaths| {
            let who = Commenter {
                account: AccountId::new_v7(),
                role: ProjectRole::Editor,
                switches: load_switches(paths, "paper"),
            };
            match who.may_write() {
                Ok(()) => None,
                Err(CollabError::Api { code, .. }) => Some(code),
                Err(other) => Some(other.to_string()),
            }
        };
        for (server, project, refused) in [
            (true, false, Some("comments_off_project")),
            (true, true, None),
            (false, true, Some("comments_off_server")),
            (true, true, None),
        ] {
            switched(
                &paths,
                "paper",
                oleafly_collab_protocol::frames::CommentSwitches { server, project },
                ProjectRole::Editor,
                &heard,
            );
            assert_eq!(refusal(&paths).as_deref(), refused);
            assert_eq!(
                heard.2.lock().unwrap().pop(),
                Some(CommentsStatusPayload {
                    project_id: "paper".to_owned(),
                    status: CommentsStatus {
                        server_allowed: server,
                        project_enabled: project,
                        can_comment: refused.is_none(),
                        reactions: false,
                        moderate: false,
                        typing: true,
                        suggestion_threads: true,
                    },
                })
            );
        }
        switched(
            &paths,
            "paper",
            oleafly_collab_protocol::frames::CommentSwitches {
                server: true,
                project: true,
            },
            ProjectRole::Viewer,
            &heard,
        );
        assert!(!heard.2.lock().unwrap().pop().unwrap().status.can_comment);
    }

    #[test]
    fn the_switches_are_remembered_for_when_the_server_cannot_be_reached() {
        let dir = tempfile::tempdir().unwrap();
        let paths = CollabPaths::new(dir.path().join("collab"));
        assert_eq!(load_switches(&paths, "paper"), CommentSwitches::default());
        let switches = |server, project, reactions| CommentSwitches {
            server,
            project,
            reactions,
        };
        let fresh = settle_status(
            &paths,
            "paper",
            Ok(switches(true, false, true)),
            ProjectRole::Editor,
        );
        assert_eq!(
            fresh,
            CommentsStatus {
                server_allowed: true,
                project_enabled: false,
                can_comment: false,
                reactions: true,
                moderate: false,
                typing: true,
                suggestion_threads: true,
            }
        );
        let offline = settle_status(
            &paths,
            "paper",
            Err(CollabError::Network("offline".to_owned())),
            ProjectRole::Editor,
        );
        assert_eq!(offline, fresh);
        assert_eq!(load_switches(&paths, "paper"), switches(true, false, true));
        let back = settle_status(
            &paths,
            "paper",
            Ok(switches(true, true, true)),
            ProjectRole::Editor,
        );
        assert!(back.can_comment && back.reactions);
        let viewer = settle_status(
            &paths,
            "paper",
            Ok(switches(true, true, true)),
            ProjectRole::Viewer,
        );
        assert!(!viewer.can_comment);
        assert!(viewer.server_allowed && viewer.project_enabled && viewer.reactions);
        let off = settle_status(
            &paths,
            "paper",
            Ok(switches(false, true, true)),
            ProjectRole::Editor,
        );
        assert!(!off.reactions);
        let older = settle_status(
            &paths,
            "paper",
            Ok(switches(true, true, false)),
            ProjectRole::Editor,
        );
        assert!(older.can_comment && !older.reactions);
        std::fs::write(
            paths.project_dir("paper").unwrap().join(SWITCHES_FILE),
            br#"{"server":true,"project":true}"#,
        )
        .unwrap();
        assert_eq!(load_switches(&paths, "paper"), switches(true, true, false));
        assert_eq!(load_switches(&paths, "other"), CommentSwitches::default());
        assert_eq!(
            load_switches(&paths, "../escape"),
            CommentSwitches::default()
        );
    }

    #[test]
    fn a_project_that_is_not_live_lists_threads_from_its_saved_document() {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let paths = CollabPaths::new(dir.path().join("collab"));
            let state = crate::collab::state::CollabState::new(
                paths.clone(),
                Arc::new(oleafly_collab::secret_port::MemorySecrets::default()),
            );
            let (alice, _bob, _intro) = sides();
            let mut live = Arc::try_unwrap(alice.live)
                .ok()
                .unwrap()
                .into_inner()
                .unwrap();
            create_at(
                &mut live,
                &alice.who,
                "chapters/intro.tex",
                4,
                9,
                None,
                "Saved",
                &[],
                1,
            )
            .unwrap();
            live.save(&paths.document_dir("saved-comments").unwrap())
                .unwrap();
            oleafly_collab::save_binding(
                &paths,
                "saved-comments",
                &oleafly_collab::ShareBinding {
                    server_url: "https://collab.test".to_owned(),
                    server_id: oleafly_collab_protocol::ids::ServerId::new_v7(),
                    shared_project_id: oleafly_collab_protocol::ids::SharedProjectId::new_v7(),
                    role: ProjectRole::Editor,
                    created_at: 0,
                },
            )
            .unwrap();
            let listed = list_threads(&state, "saved-comments", "chapters/intro.tex")
                .await
                .unwrap();
            assert_eq!(listed.rev, None);
            assert_eq!(listed.threads.len(), 1);
            assert_eq!(listed.threads[0].messages[0].body, "Saved");
            assert!(list_threads(&state, "never-shared", "chapters/intro.tex")
                .await
                .is_err());
        });
    }

    fn commented_project(author: AccountId) -> ProjectDoc {
        let mut doc = ProjectDoc::create().unwrap();
        let chapters = doc
            .add_node(None, "chapters", NodeKind::Dir, None, "")
            .unwrap();
        let intro = doc
            .add_node(Some(&chapters), "intro.tex", NodeKind::Text, None, TEXT)
            .unwrap();
        let refs = doc
            .add_node(None, "refs.tex", NodeKind::Text, None, TEXT)
            .unwrap();
        doc.add_node(None, "notes.tex", NodeKind::Text, None, TEXT)
            .unwrap();
        let emptied = doc
            .add_node(None, "emptied.tex", NodeKind::Text, None, TEXT)
            .unwrap();
        let old = doc
            .add_node(None, "old.tex", NodeKind::Text, None, TEXT)
            .unwrap();
        let mut thread = |file: &str, from: usize, to: usize| {
            doc.create_comment_thread(file, from, to, author, 1, "Why?", &[])
                .unwrap()
                .id
        };
        thread(&intro, 4, 9);
        let done = thread(&intro, 10, 15);
        thread(&refs, 4, 9);
        thread(&refs, 16, 19);
        let deleted = thread(&emptied, 4, 9);
        thread(&old, 4, 9);
        doc.resolve_comment_thread(&intro, done, author, 2).unwrap();
        doc.delete_comment_thread(&emptied, deleted, author)
            .unwrap();
        doc.trash(&old).unwrap();
        doc
    }

    #[test]
    fn comments_are_counted_per_file_across_the_project_with_open_and_resolved_apart() {
        let author = AccountId::new_v7();
        let mut live = LiveProject::new(commented_project(author), 0, ProjectRole::Owner);
        let counts = counts_in(&live).unwrap();
        assert_eq!(
            counts,
            vec![
                CommentCount {
                    path: "chapters/intro.tex".to_owned(),
                    open: 1,
                    resolved: 1,
                    waiting: 0,
                },
                CommentCount {
                    path: "refs.tex".to_owned(),
                    open: 2,
                    resolved: 0,
                    waiting: 0,
                },
            ]
        );
        assert_eq!(
            serde_json::to_value(&counts[0]).unwrap(),
            serde_json::json!({ "path": "chapters/intro.tex", "open": 1, "resolved": 1, "waiting": 0 })
        );
        let refs = file_at(live.doc(), "refs.tex").unwrap();
        let first = live.doc().comment_threads(&refs).unwrap()[0].id;
        live.comment_doc()
            .reply_to_comment(&refs, first, author, 3, "Offline", &[])
            .unwrap();
        let waiting: Vec<usize> = counts_in(&live)
            .unwrap()
            .iter()
            .map(|count| count.waiting)
            .collect();
        assert_eq!(waiting, vec![0, 1]);
        let outgoing = live.next_outgoing().unwrap().unwrap();
        live.acknowledged(outgoing.batch, 1);
        assert!(counts_in(&live)
            .unwrap()
            .iter()
            .all(|count| count.waiting == 0));
        let empty = LiveProject::new(ProjectDoc::create().unwrap(), 0, ProjectRole::Owner);
        assert!(counts_in(&empty).unwrap().is_empty());
    }

    #[test]
    fn a_project_that_is_not_live_counts_its_comments_from_its_saved_document() {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let paths = CollabPaths::new(dir.path().join("collab"));
            let state = crate::collab::state::CollabState::new(
                paths.clone(),
                Arc::new(oleafly_collab::secret_port::MemorySecrets::default()),
            );
            let mut live = LiveProject::new(
                commented_project(AccountId::new_v7()),
                0,
                ProjectRole::Owner,
            );
            live.save(&paths.document_dir("saved-counts").unwrap())
                .unwrap();
            oleafly_collab::save_binding(
                &paths,
                "saved-counts",
                &oleafly_collab::ShareBinding {
                    server_url: "https://collab.test".to_owned(),
                    server_id: oleafly_collab_protocol::ids::ServerId::new_v7(),
                    shared_project_id: oleafly_collab_protocol::ids::SharedProjectId::new_v7(),
                    role: ProjectRole::Viewer,
                    created_at: 0,
                },
            )
            .unwrap();
            let counted = count_comments(&state, "saved-counts").await.unwrap();
            assert_eq!(
                counted
                    .iter()
                    .map(|count| (count.path.as_str(), count.open, count.resolved))
                    .collect::<Vec<_>>(),
                vec![("chapters/intro.tex", 1, 1), ("refs.tex", 2, 0)]
            );
            assert!(count_comments(&state, "never-shared").await.is_err());
        });
    }

    #[test]
    fn a_link_to_a_comment_finds_its_file_on_this_disk_by_the_shared_file_id() {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let paths = CollabPaths::new(dir.path().join("collab"));
            let state = crate::collab::state::CollabState::new(
                paths.clone(),
                Arc::new(oleafly_collab::secret_port::MemorySecrets::default()),
            );
            let mut doc = ProjectDoc::create().unwrap();
            let chapters = doc
                .add_node(None, "chapters", NodeKind::Dir, None, "")
                .unwrap();
            let intro = doc
                .add_node(Some(&chapters), "intro.tex", NodeKind::Text, None, TEXT)
                .unwrap();
            let old = doc
                .add_node(None, "old.tex", NodeKind::Text, None, TEXT)
                .unwrap();
            doc.rename(&chapters, "parts").unwrap();
            doc.trash(&old).unwrap();
            let mut live = LiveProject::new(doc, 0, ProjectRole::Editor);
            live.save(&paths.document_dir("saved-paths").unwrap())
                .unwrap();
            oleafly_collab::save_binding(
                &paths,
                "saved-paths",
                &oleafly_collab::ShareBinding {
                    server_url: "https://collab.test".to_owned(),
                    server_id: oleafly_collab_protocol::ids::ServerId::new_v7(),
                    shared_project_id: oleafly_collab_protocol::ids::SharedProjectId::new_v7(),
                    role: ProjectRole::Editor,
                    created_at: 0,
                },
            )
            .unwrap();
            assert_eq!(
                comment_file_path(&state, "saved-paths", &intro)
                    .await
                    .unwrap()
                    .as_deref(),
                Some("parts/intro.tex")
            );
            assert_eq!(
                comment_file_path(&state, "saved-paths", &old)
                    .await
                    .unwrap(),
                None
            );
            assert_eq!(
                comment_file_path(&state, "saved-paths", "no-such-file")
                    .await
                    .unwrap(),
                None
            );
            assert!(comment_file_path(&state, "never-shared", &intro)
                .await
                .is_err());
        });
    }

    fn quiet_sink() -> oleafly_ot::DocSink {
        Arc::new(|_| {})
    }

    fn typed_at_start(live: &mut LiveProject, file: &str, rev: u64) {
        let length = live.doc().text(file).unwrap().encode_utf16().count();
        let mut operation = oleafly_ot::TextOperation::new();
        operation.insert("So ").retain(length);
        live.editor_change(file, rev, operation).unwrap();
    }

    #[test]
    fn a_thread_list_carries_the_open_editors_revision() {
        let (alice, _bob, intro) = sides();
        let mut live = alice.live.lock().unwrap();
        create_at(
            &mut live,
            &alice.who,
            "chapters/intro.tex",
            4,
            9,
            None,
            "Quick?",
            &[],
            1,
        )
        .unwrap();
        let closed = thread_list_at(&live, "chapters/intro.tex").unwrap();
        assert_eq!(closed.rev, None);
        assert_eq!(closed.threads.len(), 1);
        let opened = live.open_file(&intro, quiet_sink()).unwrap().rev;
        assert_eq!(
            thread_list_at(&live, "chapters/intro.tex").unwrap().rev,
            Some(opened)
        );
        typed_at_start(&mut live, &intro, opened);
        let after = thread_list_at(&live, "chapters/intro.tex").unwrap();
        assert_eq!(after.rev, Some(opened + 1));
        assert_eq!(
            after.threads[0].anchor.range.map(|range| range.from),
            Some(7)
        );
        let json = serde_json::to_value(&after).unwrap();
        assert_eq!(json["rev"], serde_json::json!(opened + 1));
        assert_eq!(json["threads"][0]["verified"], serde_json::json!(true));
        assert_eq!(
            json["threads"][0]["messages"][0]["verified"],
            serde_json::json!(true)
        );
    }

    #[test]
    fn a_new_thread_from_an_editor_that_was_behind_is_refused() {
        let (alice, _bob, intro) = sides();
        let mut live = alice.live.lock().unwrap();
        let file = live.open_file(&intro, quiet_sink()).unwrap();
        let opened = file.rev;
        typed_at_start(&mut live, &intro, opened);
        let stale = create_at(
            &mut live,
            &alice.who,
            "chapters/intro.tex",
            4,
            9,
            Some(opened),
            "Quick?",
            &[],
            1,
        )
        .unwrap_err();
        assert_eq!(command_error(stale).code, "comment_selection_changed");
        let current = create_at(
            &mut live,
            &alice.who,
            "chapters/intro.tex",
            7,
            12,
            Some(opened + 1),
            "Quick?",
            &[],
            2,
        )
        .unwrap();
        assert_eq!(current.anchor.quote, "quick");
        live.close_file(&intro, file.session);
        let gone = create_at(
            &mut live,
            &alice.who,
            "chapters/intro.tex",
            7,
            12,
            Some(opened + 1),
            "Again",
            &[],
            3,
        )
        .unwrap_err();
        assert_eq!(command_error(gone).code, "comment_selection_changed");
    }

    #[test]
    fn a_change_made_here_is_local_and_one_from_others_is_not() {
        let (alice, bob, intro) = sides();
        let here = local_change("paper", &intro, Some("chapters/intro.tex".to_owned()));
        assert!(here.local);
        assert_eq!(here.file_ids, vec![intro.clone()]);
        assert_eq!(
            serde_json::to_value(&here).unwrap()["local"],
            serde_json::json!(true)
        );
        {
            let mut live = alice.live.lock().unwrap();
            create_at(
                &mut live,
                &alice.who,
                "chapters/intro.tex",
                4,
                9,
                None,
                "Quick?",
                &[],
                1,
            )
            .unwrap();
        }
        deliver(&alice, &bob, 1);
        let heard = HeardComments::default();
        announce("paper", &bob.live, bob.who.account, &heard, false);
        let told = heard.taken();
        assert_eq!(told.len(), 1);
        assert!(!told[0].local);
    }

    #[test]
    fn each_refusal_reaches_the_app_as_its_own_code() {
        let (alice, bob, intro) = sides();
        let thread = {
            let mut live = alice.live.lock().unwrap();
            create_at(
                &mut live,
                &alice.who,
                "chapters/intro.tex",
                4,
                9,
                None,
                "Quick?",
                &[],
                1,
            )
            .unwrap()
        };
        deliver(&alice, &bob, 1);
        let reply = {
            let mut live = bob.live.lock().unwrap();
            reply_in(&mut live, &bob.who, &intro, thread.id, "Yes", &[], 2).unwrap()
        };
        deliver(&bob, &alice, 2);
        let mut live = alice.live.lock().unwrap();
        let mut codes = vec![
            command_error(
                delete_in(&mut live, &alice.who, &intro, thread.id, reply.id).unwrap_err(),
            )
            .code,
            command_error(delete_thread_in(&mut live, &alice.who, &intro, thread.id).unwrap_err())
                .code,
        ];
        let mine = thread.messages[0].id;
        delete_in(&mut live, &alice.who, &intro, thread.id, mine).unwrap();
        codes.push(
            command_error(
                edit_in(
                    &mut live,
                    &alice.who,
                    &intro,
                    thread.id,
                    mine,
                    "Back",
                    &[],
                    3,
                )
                .unwrap_err(),
            )
            .code,
        );
        codes.push(
            command_error(
                create_at(
                    &mut live,
                    &alice.who,
                    "chapters/intro.tex",
                    40,
                    90,
                    None,
                    "Past the end",
                    &[],
                    4,
                )
                .unwrap_err(),
            )
            .code,
        );
        let long = "x".repeat(oleafly_collab::comments::MAX_BODY_CHARS + 1);
        codes.push(
            command_error(
                reply_in(&mut live, &alice.who, &intro, thread.id, &long, &[], 5).unwrap_err(),
            )
            .code,
        );
        codes.push(
            command_error(
                reply_in(&mut live, &alice.who, &intro, thread.id, "   ", &[], 6).unwrap_err(),
            )
            .code,
        );
        assert_eq!(
            codes,
            vec![
                "comment_not_yours",
                "comment_someone_replied",
                "comment_message_deleted",
                "comment_selection_changed",
                "comment_too_long",
                "comment_empty",
            ]
        );
        assert_eq!(
            command_error(
                reply_in(
                    &mut live,
                    &alice.who,
                    &intro,
                    CommentId::new_v7(),
                    "Lost",
                    &[],
                    7
                )
                .unwrap_err()
            )
            .code,
            "not_found"
        );
        assert_eq!(
            command_error(CollabError::Network("offline".to_owned())).code,
            "unreachable"
        );
    }

    #[test]
    fn a_server_thread_reads_the_same_through_either_backend_and_ids_arrive_as_text() {
        let (alice, _bob, _intro) = sides();
        let mut live = alice.live.lock().unwrap();
        let thread = create_at(
            &mut live,
            &alice.who,
            "chapters/intro.tex",
            4,
            9,
            None,
            "Quick?",
            &[],
            1,
        )
        .unwrap();
        let wrapped: ByBackend<CommentThread, OnlineThread> = ByBackend::Server(thread.clone());
        assert_eq!(
            serde_json::to_string(&wrapped).unwrap(),
            serde_json::to_string(&thread).unwrap()
        );
        let listed = CommentThreadList {
            rev: Some(3),
            threads: vec![thread.clone()],
        };
        let wrapped: ByBackend<CommentThreadList, CommentThreadList<OnlineThread>> =
            ByBackend::Server(listed.clone());
        assert_eq!(
            serde_json::to_value(&wrapped).unwrap(),
            serde_json::to_value(&listed).unwrap()
        );
        assert_eq!(self::thread_id(&thread.id.to_string()).unwrap(), thread.id);
        assert_eq!(
            message_id(&thread.messages[0].id.to_string()).unwrap(),
            thread.messages[0].id
        );
        for bad in ["", "6b04e5f6c0ffee0010000001"] {
            assert_eq!(self::thread_id(bad).unwrap_err().code, "not_found");
        }
        let text = |id: &str| OnlineMember {
            account_id: id.to_owned(),
            display_name: "Alice Chen".to_owned(),
            login: Some("alice".to_owned()),
        };
        let parsed = server_members(vec![text(&alice.who.account.to_string())]).unwrap();
        assert_eq!(
            parsed,
            vec![CommentMember {
                login: Some("alice".to_owned()),
                ..member(alice.who.account, "Alice Chen")
            }]
        );
        assert_eq!(
            server_members(vec![text("6b04e5f6c0ffee0010000001")])
                .unwrap_err()
                .code,
            "not_found"
        );
    }

    #[test]
    fn a_server_status_says_who_moderates_and_that_typing_and_suggestion_threads_work() {
        let owner = status_of(CommentSwitches::default(), ProjectRole::Owner);
        let editor = status_of(CommentSwitches::default(), ProjectRole::Editor);
        assert!(owner.moderate && !editor.moderate);
        for status in [owner, editor] {
            assert!(status.typing && status.suggestion_threads && status.can_comment);
        }
        assert_eq!(
            serde_json::to_value(owner).unwrap(),
            serde_json::json!({
                "serverAllowed": true,
                "projectEnabled": true,
                "canComment": true,
                "reactions": false,
                "moderate": true,
                "typing": true,
                "suggestionThreads": true,
            })
        );
    }

    #[test]
    fn writing_to_a_project_that_is_not_live_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::collab::state::CollabState::new(
            CollabPaths::new(dir.path().join("collab")),
            Arc::new(oleafly_collab::secret_port::MemorySecrets::default()),
        );
        let refused = write_comment(&state, "never-live", |_, _| Ok(())).unwrap_err();
        assert_eq!(command_error(refused).code, "comment_not_live");
    }

    #[test]
    fn comments_the_server_refused_reach_the_app_once_with_their_file_paths() {
        let (alice, _bob, intro) = sides();
        let heard = HeardComments::default();
        let thread = CommentId::new_v7();
        let (first, second) = (CommentId::new_v7(), CommentId::new_v7());
        let unsent = vec![
            UnsentComment {
                file_id: intro.clone(),
                thread_id: thread,
                message_id: first,
                at: 5,
                edited_at: None,
                new_thread: true,
                edit: false,
                quote: "quick".to_owned(),
                body: "written while comments were off".to_owned(),
            },
            UnsentComment {
                file_id: "no-such-file".to_owned(),
                thread_id: thread,
                message_id: second,
                at: 6,
                edited_at: Some(6),
                new_thread: false,
                edit: true,
                quote: "lost".to_owned(),
                body: "on a file that is gone".to_owned(),
            },
        ];
        tell_not_sent("project-1", &alice.live, unsent, &heard);
        assert_eq!(
            heard.1.lock().unwrap().clone(),
            vec![CommentsNotSentPayload {
                project_id: "project-1".to_owned(),
                comments: vec![
                    NotSentComment {
                        file_id: intro,
                        path: Some("chapters/intro.tex".to_owned()),
                        thread_id: thread,
                        message_id: first,
                        at: 5,
                        edited_at: None,
                        new_thread: true,
                        edit: false,
                        quote: "quick".to_owned(),
                        body: "written while comments were off".to_owned(),
                    },
                    NotSentComment {
                        file_id: "no-such-file".to_owned(),
                        path: None,
                        thread_id: thread,
                        message_id: second,
                        at: 6,
                        edited_at: Some(6),
                        new_thread: false,
                        edit: true,
                        quote: "lost".to_owned(),
                        body: "on a file that is gone".to_owned(),
                    },
                ],
            }]
        );
        assert!(heard.taken().is_empty());
        let wire = serde_json::to_value(&heard.1.lock().unwrap()[0].comments[0]).unwrap();
        for key in ["messageId", "at", "editedAt", "newThread", "edit"] {
            assert!(wire.get(key).is_some(), "{key} in {wire}");
        }
    }

    #[test]
    fn only_an_owner_removes_someone_elses_comment_from_the_app() {
        let (alice, bob, intro) = sides();
        let thread = {
            let mut live = bob.live.lock().unwrap();
            create_at(
                &mut live,
                &bob.who,
                "chapters/intro.tex",
                4,
                9,
                None,
                "Bob's note",
                &[],
                1,
            )
            .unwrap()
        };
        deliver(&bob, &alice, 1);
        let message = thread.messages[0].id;
        {
            let mut live = bob.live.lock().unwrap();
            for role in [ProjectRole::Editor, ProjectRole::Commenter] {
                let who = Commenter {
                    account: AccountId::new_v7(),
                    role,
                    switches: CommentSwitches::default(),
                };
                let refused = remove_in(&mut live, &who, &intro, thread.id, message).unwrap_err();
                assert_eq!(command_error(refused).code, "comment_not_yours", "{role:?}");
            }
        }
        let mut live = alice.live.lock().unwrap();
        remove_in(&mut live, &alice.who, &intro, thread.id, message).unwrap();
        let listed = thread_list_at(&live, "chapters/intro.tex").unwrap();
        let removed = &listed.threads[0].messages[0];
        assert!(removed.removed && removed.deleted && removed.pending);
        assert_eq!(removed.author, bob.who.account);
    }

    #[test]
    fn a_comment_reads_as_waiting_until_the_server_takes_it() {
        let (alice, bob, _intro) = sides();
        let created = {
            let mut live = alice.live.lock().unwrap();
            create_at(
                &mut live,
                &alice.who,
                "chapters/intro.tex",
                4,
                9,
                None,
                "Waiting",
                &[],
                1,
            )
            .unwrap()
        };
        assert!(created.messages[0].pending);
        let listed = |side: &Side| {
            thread_list_at(&side.live.lock().unwrap(), "chapters/intro.tex")
                .unwrap()
                .threads[0]
                .messages[0]
                .pending
        };
        assert!(listed(&alice));
        deliver(&alice, &bob, 1);
        assert!(!listed(&alice));
        assert!(!listed(&bob));
        let heard = HeardComments::default();
        announce("paper", &alice.live, alice.who.account, &heard, true);
        let told = heard.taken();
        assert_eq!(told.len(), 1);
        assert!(told[0].local);
        assert_eq!(told[0].paths, vec!["chapters/intro.tex".to_owned()]);
    }

    #[test]
    fn reviewers_and_commenters_can_comment_and_viewers_still_cannot() {
        for role in [
            ProjectRole::Owner,
            ProjectRole::Editor,
            ProjectRole::Reviewer,
            ProjectRole::Commenter,
        ] {
            assert!(
                status_of(CommentSwitches::default(), role).can_comment,
                "{role:?}"
            );
            let who = Commenter {
                account: AccountId::new_v7(),
                role,
                switches: CommentSwitches::default(),
            };
            assert!(who.may_write().is_ok(), "{role:?}");
        }
        for role in [ProjectRole::Viewer, ProjectRole::Unknown] {
            assert!(!status_of(CommentSwitches::default(), role).can_comment);
            let who = Commenter {
                account: AccountId::new_v7(),
                role,
                switches: CommentSwitches::default(),
            };
            assert_eq!(code(who.may_write().unwrap_err()), "viewer");
        }
    }
}
