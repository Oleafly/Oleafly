use std::time::Duration;

use axum::extract::ws::{close_code, CloseFrame, Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::{header, HeaderMap};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use oleafly_collab_protocol::admin::MemberStatus;
use oleafly_collab_protocol::auth::{ChallengePurpose, SessionEndReason};
use oleafly_collab_protocol::crypto::{b64url_decode, verify_ed25519};
use oleafly_collab_protocol::envelope::{Envelope, EnvelopeMode};
use oleafly_collab_protocol::frames::{ClientFrame, FrameErrorCode, ServerFrame};
use oleafly_collab_protocol::ids::{AccountId, DeviceId, ServerId, SharedProjectId};
use oleafly_collab_protocol::projects::{
    project_role_allows, PresenceState, ProjectAction, ProjectRole, ProjectStatus,
};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use tokio::time::{Instant, MissedTickBehavior};

use crate::auth::devices;
use crate::comment_guard::{self, Verdict};
use crate::db::Written;
use crate::error::ServerError;
use crate::members;
use crate::mentions;
use crate::ownership;
use crate::peers::{self, Bound, Claim};
use crate::projects;
use crate::rate_limit::client_key;
use crate::role_guard::{RoleRule, RoleVerdict};
use crate::rooms::{self, Outbox, Queued, RoomMember};
use crate::routes::meta::spoken_protocol;
use crate::routes::{authenticate, Authenticated, ClientIp};
use crate::settings;
use crate::sockets::{LinkTiming, SocketControl, SocketSlot};
use crate::state::AppState;
use crate::tokens::{random_token, resolve_access_token};

pub const HELLO_TIMEOUT: Duration = Duration::from_secs(10);
pub const MAX_HELLO_BYTES: usize = 16 * 1024;
// An 8 MiB change is about 10.7 MiB once base64 encoded, plus its envelope.
pub const MAX_FRAME_BYTES: usize = 11 * 1024 * 1024;
pub const MAX_UPDATE_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_SOCKETS_PER_ACCOUNT: usize = 32;
pub const MAX_SOCKETS: usize = 512;
pub const OUTBOUND_CAPACITY: usize = 512;
pub const MAX_PRESENCE_FILE_ID: usize = 256;
pub const COMMENTS_OFF: &str = "Comments are turned off for this project.";
pub const REVIEWERS_SUGGEST: &str =
    "As a reviewer you can suggest changes and comment, but not edit directly.";
pub const COMMENTERS_COMMENT: &str = "As a commenter you can comment, but not change the text.";
pub const OWNERS_REMOVE: &str = "Only the project owner can remove someone else's comment.";
const MOST_CHECKS: u32 = 3;
const BRIEF_SEND: Duration = Duration::from_secs(5);
pub const ASIDE_BYTES: usize = 256 * 1024;
const TOO_LARGE: &str = "This change is too large to send.";
const RESTARTING: &str = "The server is restarting.";
const NOT_A_HELLO: &str = "The first frame must be a hello.";

pub fn router() -> Router<AppState> {
    Router::new().route("/ws", get(upgrade))
}

pub(crate) fn bearer_token(headers: &HeaderMap) -> Option<String> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?.trim();
    let (scheme, token) = value.split_once(' ')?;
    let token = token.trim();
    (scheme.eq_ignore_ascii_case("bearer") && !token.is_empty()).then(|| token.to_owned())
}

async fn upgrade(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    let address = client_key(ip.as_deref().unwrap_or("unknown"));
    let caller = match signed_in(&state, &address, &headers).await {
        Ok(caller) => caller,
        Err(error) => return error.into_response(),
    };
    let Some(slot) = state.sockets.open_slot(caller.account_id, caller.device_id) else {
        tracing::info!(
            account = %caller.account_id,
            "refused a connection over the open connection limit"
        );
        return ServerError::RateLimited.into_response();
    };
    upgrade
        .max_message_size(MAX_FRAME_BYTES)
        .on_upgrade(move |socket| run(state, socket, address, caller, slot))
}

async fn signed_in(
    state: &AppState,
    address: &str,
    headers: &HeaderMap,
) -> Result<Authenticated, ServerError> {
    let token = bearer_token(headers).ok_or(ServerError::Unauthorized)?;
    let now = state.clock.now_ms();
    let checked = state
        .db
        .read(move |conn| authenticate(conn, &token, now))
        .await;
    if matches!(checked, Err(ServerError::Internal(_))) {
        state.connects.forgive(address, now);
    }
    checked
}

enum Incoming {
    Frame(ClientFrame),
    Malformed,
    Heard,
    TooLarge,
    Closed,
}

async fn next_incoming(socket: &mut WebSocket, largest: usize) -> Incoming {
    incoming(socket.recv().await, largest).await
}

async fn incoming(message: Option<Result<Message, axum::Error>>, largest: usize) -> Incoming {
    match message {
        Some(Ok(Message::Text(text))) if text.len() > largest => Incoming::Malformed,
        Some(Ok(Message::Text(text))) => parsed(text).await,
        Some(Ok(Message::Binary(_))) => Incoming::Malformed,
        Some(Ok(Message::Ping(_) | Message::Pong(_))) => Incoming::Heard,
        Some(Err(error)) if over_size_limit(&error) => Incoming::TooLarge,
        Some(Ok(Message::Close(_)) | Err(_)) | None => Incoming::Closed,
    }
}

async fn parsed(text: Utf8Bytes) -> Incoming {
    let read =
        |text: &str| ClientFrame::from_json(text).map_or(Incoming::Malformed, Incoming::Frame);
    if text.len() < ASIDE_BYTES {
        return read(text.as_str());
    }
    tokio::task::spawn_blocking(move || read(text.as_str()))
        .await
        .unwrap_or(Incoming::Malformed)
}

async fn next_hello(socket: &mut WebSocket) -> Incoming {
    loop {
        match next_incoming(socket, MAX_HELLO_BYTES).await {
            Incoming::Heard => {}
            other => return other,
        }
    }
}

fn over_size_limit(error: &axum::Error) -> bool {
    error.to_string().contains("Message too long")
}

async fn send_briefly(socket: &mut WebSocket, message: Message) -> bool {
    matches!(
        tokio::time::timeout(BRIEF_SEND, socket.send(message)).await,
        Ok(Ok(()))
    )
}

async fn send(socket: &mut WebSocket, frame: &ServerFrame) -> bool {
    match serde_json::to_string(frame) {
        Ok(text) => send_briefly(socket, Message::Text(text.into())).await,
        Err(_) => false,
    }
}

async fn close(socket: &mut WebSocket, code: u16, reason: &str) {
    let frame = CloseFrame {
        code,
        reason: reason.into(),
    };
    send_briefly(socket, Message::Close(Some(frame))).await;
}

async fn refuse(socket: &mut WebSocket, code: FrameErrorCode, message: &str) {
    if send(socket, &frame_error(code, message)).await {
        close(socket, close_code::POLICY, message).await;
    }
}

async fn too_large(socket: &mut WebSocket, device: Option<DeviceId>) {
    tracing::warn!(
        device = ?device,
        limit = MAX_FRAME_BYTES,
        "closed a connection that sent a message over the size limit"
    );
    if send(socket, &frame_error(FrameErrorCode::TooLarge, TOO_LARGE)).await {
        close(socket, close_code::SIZE, TOO_LARGE).await;
    }
}

async fn run(
    state: AppState,
    mut socket: WebSocket,
    address: String,
    caller: Authenticated,
    _slot: SocketSlot,
) {
    if state.sockets.is_restarting() {
        return close(&mut socket, close_code::RESTART, RESTARTING).await;
    }
    let nonce = random_token();
    let challenge = ServerFrame::Challenge {
        nonce: nonce.clone(),
        server_id: state.server_id,
    };
    if !send(&mut socket, &challenge).await {
        return;
    }
    let waited = tokio::select! {
        biased;
        () = state.sockets.restarted() => None,
        waited = tokio::time::timeout(HELLO_TIMEOUT, next_hello(&mut socket)) => Some(waited),
    };
    let Some(waited) = waited else {
        return close(&mut socket, close_code::RESTART, RESTARTING).await;
    };
    let hello = match waited {
        Ok(Incoming::Frame(frame)) => frame,
        Ok(Incoming::Malformed) => {
            return refuse(&mut socket, FrameErrorCode::BadFrame, NOT_A_HELLO).await
        }
        Ok(Incoming::TooLarge) => return too_large(&mut socket, None).await,
        Ok(Incoming::Heard | Incoming::Closed) => return,
        Err(_) => {
            return refuse(
                &mut socket,
                FrameErrorCode::Internal,
                "No hello arrived in time. Connect again.",
            )
            .await
        }
    };
    let ClientFrame::Hello {
        protocol,
        device_id,
        access_token,
        nonce: echoed,
        signature,
        understands,
    } = hello
    else {
        return refuse(&mut socket, FrameErrorCode::BadFrame, NOT_A_HELLO).await;
    };
    let Some(protocol) = spoken_protocol(protocol) else {
        return refuse(
            &mut socket,
            FrameErrorCode::ProtocolMismatch,
            "This server speaks another protocol version.",
        )
        .await;
    };
    let mut ticket = state.sockets.register(device_id);
    let checked = if echoed == nonce && device_id == caller.device_id {
        authorize(&state, device_id, access_token, echoed, signature).await
    } else {
        Ok(None)
    };
    let now = state.clock.now_ms();
    match checked {
        Ok(Some((account_id, public_key))) => {
            if state.connects.admitted(&address, device_id, now) {
                state.sockets.admit(device_id, ticket.id);
                let welcome = ServerFrame::Welcome {
                    protocol,
                    account_id,
                };
                if send(&mut socket, &welcome).await {
                    let session = Session {
                        state: &state,
                        device: device_id,
                        account: account_id,
                        public_key,
                        connection: ticket.id,
                        signal: ticket.signal.clone(),
                        understands,
                        cursors: CursorGate::new(),
                    };
                    let timing = state.sockets.timing();
                    let mut link = Link::new(&mut socket, &mut ticket.control, timing);
                    session.serve(&mut link).await;
                }
            } else {
                refuse(
                    &mut socket,
                    FrameErrorCode::RateLimited,
                    "This device is reconnecting too often. Wait a minute, then try again.",
                )
                .await;
            }
        }
        Ok(None) => {
            refuse(
                &mut socket,
                FrameErrorCode::Unauthorized,
                "This session is not valid.",
            )
            .await
        }
        Err(error) => {
            state.connects.forgive(&address, now);
            tracing::warn!("could not check the session of a new connection: {error}");
            refuse(
                &mut socket,
                FrameErrorCode::Internal,
                "The server could not check this session. Try again.",
            )
            .await
        }
    }
    state.sockets.unregister(device_id, ticket.id);
}

async fn authorize(
    state: &AppState,
    device_id: DeviceId,
    access_token: String,
    nonce: String,
    signature: String,
) -> Result<Option<(AccountId, Vec<u8>)>, ServerError> {
    let now = state.clock.now_ms();
    let server_id = state.server_id;
    state
        .db
        .call(move |conn| {
            proves_device(
                conn,
                server_id,
                now,
                device_id,
                &access_token,
                &nonce,
                &signature,
            )
        })
        .await
}

pub(crate) fn proves_device(
    conn: &rusqlite::Connection,
    server_id: ServerId,
    now: i64,
    device_id: DeviceId,
    access_token: &str,
    nonce: &str,
    signature: &str,
) -> Result<Option<(AccountId, Vec<u8>)>, ServerError> {
    let Some(context) = resolve_access_token(conn, access_token, now)? else {
        return Ok(None);
    };
    let Some(device) = devices::find(conn, device_id)? else {
        return Ok(None);
    };
    let active = matches!(
        members::account_status(conn, context.account_id)?,
        Some(MemberStatus::Active)
    );
    let valid = context.device_id == device_id
        && device.account_id == context.account_id
        && !device.revoked
        && active
        && devices::signature_valid(
            &device.public_key,
            ChallengePurpose::Socket,
            server_id,
            nonce,
            signature,
        );
    if !valid {
        return Ok(None);
    }
    if let Err(error) = devices::touch(conn, device_id, now) {
        tracing::debug!("could not note when a device was last seen: {error}");
    }
    let key = b64url_decode(&device.public_key)
        .map_err(|_| ServerError::Internal("a device key does not decode".to_string()))?;
    Ok(Some((context.account_id, key)))
}

struct Session<'a> {
    state: &'a AppState,
    device: DeviceId,
    account: AccountId,
    public_key: Vec<u8>,
    connection: u64,
    signal: UnboundedSender<SocketControl>,
    understands: Vec<FrameErrorCode>,
    cursors: CursorGate,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Ending {
    Closed,
    Revoked(Option<SessionEndReason>),
    Overloaded,
    Replaced,
    Restarting,
    Stalled,
    Idle,
    TooLarge,
}

impl Ending {
    fn from_signal(signal: Option<SocketControl>) -> Ending {
        match signal {
            Some(SocketControl::Revoked(reason)) => Ending::Revoked(reason),
            Some(SocketControl::Overloaded) => Ending::Overloaded,
            Some(SocketControl::Replaced) => Ending::Replaced,
            Some(SocketControl::Restarting) => Ending::Restarting,
            None => Ending::Closed,
        }
    }
}

struct Link<'a> {
    socket: &'a mut WebSocket,
    control: &'a mut UnboundedReceiver<SocketControl>,
    timing: LinkTiming,
    unanswered_since: Option<Instant>,
    ending: Option<Ending>,
}

impl<'a> Link<'a> {
    fn new(
        socket: &'a mut WebSocket,
        control: &'a mut UnboundedReceiver<SocketControl>,
        timing: LinkTiming,
    ) -> Link<'a> {
        Link {
            socket,
            control,
            timing,
            unanswered_since: None,
            ending: None,
        }
    }

    async fn send(&mut self, frame: &ServerFrame) -> bool {
        match serde_json::to_string(frame) {
            Ok(text) => {
                let size = text.len();
                self.send_message(Message::Text(text.into()), size).await
            }
            Err(_) => false,
        }
    }

    async fn send_owned(&mut self, frame: ServerFrame) -> bool {
        if rooms::frame_size(&frame) < ASIDE_BYTES {
            return self.send(&frame).await;
        }
        let encoded = tokio::task::spawn_blocking(move || serde_json::to_string(&frame)).await;
        match encoded {
            Ok(Ok(text)) => {
                let size = text.len();
                self.send_message(Message::Text(text.into()), size).await
            }
            _ => false,
        }
    }

    async fn send_queued(&mut self, queued: std::sync::Arc<Queued>) -> bool {
        let text = if queued.size() < ASIDE_BYTES {
            queued.text()
        } else {
            tokio::task::spawn_blocking(move || queued.text())
                .await
                .ok()
                .flatten()
        };
        match text {
            Some(text) => {
                let size = text.as_str().len();
                self.send_message(Message::Text(text), size).await
            }
            None => true,
        }
    }

    async fn ping(&mut self) -> bool {
        self.send_message(Message::Ping(axum::body::Bytes::new()), 0)
            .await
    }

    async fn send_message(&mut self, message: Message, size: usize) -> bool {
        if self.ending.is_some() {
            return false;
        }
        let sending = tokio::time::timeout(self.timing.send_limit(size), self.socket.send(message));
        tokio::select! {
            biased;
            sent = sending => match sent {
                Ok(Ok(())) => true,
                Ok(Err(_)) => {
                    self.ending = Some(Ending::Closed);
                    false
                }
                Err(_) => {
                    self.ending = Some(Ending::Stalled);
                    false
                }
            },
            signal = self.control.recv() => {
                self.ending = Some(Ending::from_signal(signal));
                false
            }
        }
    }

    fn ended(&mut self) -> Ending {
        self.ending.take().unwrap_or(Ending::Closed)
    }

    async fn finish(&mut self, ending: Ending, device: DeviceId) {
        match ending {
            Ending::Revoked(reason) => {
                if send(self.socket, &ServerFrame::SessionRevoked { reason }).await {
                    close(self.socket, close_code::POLICY, "Session revoked.").await;
                }
            }
            Ending::Overloaded => {
                tracing::info!(device = %device, "closed a connection that fell behind");
                close(
                    self.socket,
                    close_code::POLICY,
                    "This connection fell behind. Reconnect.",
                )
                .await;
            }
            Ending::Replaced => {
                close(
                    self.socket,
                    close_code::POLICY,
                    "This device opened too many connections.",
                )
                .await;
            }
            Ending::Restarting => close(self.socket, close_code::RESTART, RESTARTING).await,
            Ending::Stalled => {
                tracing::info!(device = %device, "closed a connection that stopped reading");
            }
            Ending::Idle => {
                tracing::info!(device = %device, "closed a connection that went quiet");
                close(
                    self.socket,
                    close_code::POLICY,
                    "Nothing arrived on this connection in time. Reconnect.",
                )
                .await;
            }
            Ending::TooLarge => too_large(self.socket, Some(device)).await,
            Ending::Closed => {}
        }
    }
}

fn subscribe_refusal(error: &ServerError) -> FrameErrorCode {
    match error {
        ServerError::NotFound | ServerError::Forbidden => FrameErrorCode::NotFound,
        _ => FrameErrorCode::Internal,
    }
}

pub(crate) fn frame_error(code: FrameErrorCode, message: &str) -> ServerFrame {
    ServerFrame::Error {
        code,
        message: message.to_owned(),
    }
}

pub(crate) fn unexpected_frame() -> ServerFrame {
    frame_error(FrameErrorCode::BadFrame, "Unexpected frame.")
}

pub(crate) enum Opened {
    Refused(ServerFrame),
    Subscribed(ServerFrame, u64),
}

pub(crate) struct BacklogEntry {
    pub(crate) seq: u64,
    pub(crate) size: usize,
    pub(crate) frame: Option<ServerFrame>,
}

pub(crate) struct BacklogPage {
    pub(crate) entries: Vec<BacklogEntry>,
    pub(crate) full: bool,
}

pub(crate) async fn backlog_page(
    state: &AppState,
    project: SharedProjectId,
    after: u64,
) -> Result<BacklogPage, ServerError> {
    state
        .db
        .read(move |conn| {
            let page = projects::updates_since(conn, project, after)?;
            let full = projects::page_is_full(page.iter().map(|stored| stored.envelope.len()));
            let entries = page
                .into_iter()
                .map(|stored| BacklogEntry {
                    seq: stored.seq,
                    size: stored.envelope.len(),
                    frame: serde_json::from_slice::<Envelope>(&stored.envelope)
                        .ok()
                        .map(|envelope| ServerFrame::Update {
                            project_id: project,
                            seq: stored.seq,
                            account_id: Some(stored.account),
                            envelope,
                        }),
                })
                .collect();
            Ok(BacklogPage { entries, full })
        })
        .await
}

pub(crate) fn leave_rooms(state: &AppState, connection: u64, device: DeviceId) {
    for (project, _) in state.rooms.leave_all(connection) {
        state.rooms.broadcast(
            project,
            None,
            &ServerFrame::PresenceLeft {
                project_id: project,
                device_id: device,
            },
        );
    }
}

enum Appendix {
    Stored(projects::Appended),
    Unchecked(Box<(Envelope, peers::Reach, Vec<u8>)>, Needed),
}

#[derive(Clone, Copy)]
enum Needed {
    Comments,
    Role(RoleRule),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Check {
    Pending,
    Passed,
    Later,
    Role {
        role: ProjectRole,
        comments_off: bool,
        comments: bool,
    },
}

impl Check {
    fn touched_comments(self) -> bool {
        matches!(self, Check::Role { comments: true, .. })
    }
}

struct ReadChange {
    envelope: Envelope,
    reach: peers::Reach,
    mention: bool,
    stored: Vec<u8>,
}

enum Unread {
    Unsigned,
    Unreadable,
    Failed,
}

pub(crate) struct Peer<'a> {
    pub(crate) state: &'a AppState,
    pub(crate) device: DeviceId,
    pub(crate) account: AccountId,
    pub(crate) public_key: &'a [u8],
    pub(crate) connection: u64,
    pub(crate) understands: &'a [FrameErrorCode],
    pub(crate) cursors: &'a CursorGate,
}

const CURSORS_PER_SECOND: f64 = 10.0;
const CURSOR_BURST: f64 = 20.0;

pub(crate) struct CursorGate {
    budget: std::sync::Mutex<(f64, Instant)>,
    shown: std::sync::Mutex<std::collections::HashSet<SharedProjectId>>,
}

impl CursorGate {
    pub(crate) fn new() -> CursorGate {
        CursorGate {
            budget: std::sync::Mutex::new((CURSOR_BURST, Instant::now())),
            shown: std::sync::Mutex::new(std::collections::HashSet::new()),
        }
    }

    pub(crate) fn showed(&self, project: SharedProjectId) {
        self.shown
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(project);
    }

    fn hides(&self, project: SharedProjectId) -> bool {
        self.shown
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&project)
    }

    fn allow(&self) -> bool {
        let mut budget = self
            .budget
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let now = Instant::now();
        let refilled = now.duration_since(budget.1).as_secs_f64() * CURSORS_PER_SECOND;
        *budget = ((budget.0 + refilled).min(CURSOR_BURST), now);
        if budget.0 < 1.0 {
            return false;
        }
        budget.0 -= 1.0;
        true
    }
}

impl Peer<'_> {
    fn code_for(&self, wanted: FrameErrorCode, fallback: FrameErrorCode) -> FrameErrorCode {
        if self.understands.contains(&wanted) {
            wanted
        } else {
            fallback
        }
    }

    pub(crate) async fn open(
        &self,
        project: SharedProjectId,
        since: u64,
        member: RoomMember,
    ) -> Opened {
        let account = self.account;
        let checked = self
            .state
            .db
            .read(move |conn| {
                let row = projects::project_row(conn, project)?.ok_or(ServerError::NotFound)?;
                let role =
                    projects::role_of(conn, project, account)?.ok_or(ServerError::NotFound)?;
                if row.status != ProjectStatus::Active {
                    return Err(ServerError::NotFound);
                }
                let oldest = projects::oldest_kept_update(conn, project)?;
                let snapshot = projects::latest_snapshot(conn, project)?.map(|found| found.seq);
                let at_since: Option<String> =
                    rusqlite::OptionalExtension::optional(conn.query_row(
                        "SELECT batch_id FROM project_updates WHERE project_id = ?1 AND seq = ?2",
                        rusqlite::params![
                            project.to_string(),
                            i64::try_from(since).unwrap_or(i64::MAX)
                        ],
                        |found| found.get(0),
                    ))?;
                let owners = ownership::owners(conn, &row)?;
                Ok((role, row.head_seq, oldest, snapshot, at_since, owners))
            })
            .await;
        let (role, head, oldest, snapshot, at_since, owners) = match checked {
            Ok(found) => found,
            Err(error) => {
                let code = subscribe_refusal(&error);
                let message = if code == FrameErrorCode::NotFound {
                    "You don't have access to this project."
                } else {
                    "The server could not open this project. Try again."
                };
                return Opened::Refused(frame_error(code, message));
            }
        };
        let missing_from_log = since < head && oldest.is_none_or(|oldest| oldest > since + 1);
        if missing_from_log && snapshot.is_some_and(|seq| seq > since) {
            return Opened::Refused(ServerFrame::SnapshotRequired {
                project_id: project,
            });
        }
        self.state.rooms.join(
            project,
            RoomMember {
                role: Some(role),
                ..member
            },
        );
        let still = self
            .state
            .db
            .read(move |conn| projects::role_of(conn, project, account))
            .await;
        if !matches!(still, Ok(Some(_))) {
            self.state.rooms.leave(project, self.connection);
            return Opened::Refused(frame_error(
                FrameErrorCode::NotFound,
                "You don't have access to this project.",
            ));
        }
        crate::access_log::note_open(self.state, project, account, self.device).await;
        self.cursors.showed(project);
        Opened::Subscribed(
            ServerFrame::Subscribed {
                project_id: project,
                role,
                head_seq: head,
                since_batch: at_since.and_then(|batch| batch.parse().ok()),
                owners,
            },
            head,
        )
    }

    pub(crate) fn unsubscribe(&self, project: SharedProjectId) {
        if self.state.rooms.leave(project, self.connection).is_some() {
            self.state.rooms.broadcast(
                project,
                None,
                &ServerFrame::PresenceLeft {
                    project_id: project,
                    device_id: self.device,
                },
            );
        }
    }

    pub(crate) fn leave_presence(&self, project: SharedProjectId) {
        if self.state.rooms.is_member(project, self.connection) && self.cursors.hides(project) {
            self.state.rooms.broadcast(
                project,
                Some(self.connection),
                &ServerFrame::PresenceLeft {
                    project_id: project,
                    device_id: self.device,
                },
            );
        }
    }

    fn envelope_problem(
        &self,
        project: SharedProjectId,
        envelope: &Envelope,
    ) -> Option<ServerFrame> {
        if envelope.project_id != project
            || envelope.device_id != self.device
            || envelope.v != 1
            || envelope.mode != EnvelopeMode::Plain
            || envelope.key_epoch.is_some()
        {
            return Some(frame_error(
                FrameErrorCode::BadFrame,
                "This update is not valid.",
            ));
        }
        if envelope.payload.len() > MAX_UPDATE_BYTES {
            return Some(frame_error(
                FrameErrorCode::TooLarge,
                "This change is too large to send.",
            ));
        }
        None
    }

    pub(crate) async fn update(&self, project: SharedProjectId, envelope: Envelope) -> ServerFrame {
        let Some(seen) = self.state.rooms.role_seen(project, self.connection) else {
            return frame_error(
                FrameErrorCode::Forbidden,
                "Open the project before changing it.",
            );
        };
        if let Some(problem) = self.envelope_problem(project, &envelope) {
            return problem;
        }
        let stored_failed = frame_error(
            FrameErrorCode::Internal,
            "The server could not store this change.",
        );
        let public_key = self.public_key.to_vec();
        let mail = self.state.mailer.is_configured();
        let read = tokio::task::spawn_blocking(move || {
            if !verify_ed25519(&public_key, &envelope.signing_bytes(), &envelope.signature) {
                return Err(Unread::Unsigned);
            }
            let reach = peers::update_reach(&envelope.payload).ok_or(Unread::Unreadable)?;
            let mention = mail && mentions::may_mention(&envelope.payload);
            let stored = serde_json::to_vec(&envelope).map_err(|_| Unread::Failed)?;
            Ok(ReadChange {
                envelope,
                reach,
                mention,
                stored,
            })
        })
        .await;
        let ReadChange {
            envelope,
            reach,
            mention,
            stored,
        } = match read {
            Ok(Ok(read)) => read,
            Ok(Err(Unread::Unsigned)) => {
                return frame_error(
                    FrameErrorCode::Unauthorized,
                    "This update is not signed by this device.",
                );
            }
            Ok(Err(Unread::Unreadable)) => {
                return frame_error(FrameErrorCode::BadFrame, "This update is not valid.");
            }
            Ok(Err(Unread::Failed)) | Err(_) => return stored_failed,
        };
        let batch = envelope.batch_id;
        let mut check = match self.checked_ahead(project, &envelope, &reach, seen).await {
            Ok(check) => check,
            Err(refusal) => return *refusal,
        };
        let scan = |check: Check| mention || (mail && check.touched_comments());
        let mut waiting = (envelope, reach, stored);
        let mut checks = 0;
        let appended = loop {
            let (envelope, reach, stored) = waiting;
            let appended = self
                .append(project, envelope, reach, stored, check, scan(check))
                .await;
            let needed = match appended {
                Ok(Appendix::Stored(appended)) => {
                    if check == Check::Later {
                        self.state.comment_guard.recheck(self.state, project);
                    }
                    break Ok(appended);
                }
                Ok(Appendix::Unchecked(held, needed)) => {
                    if let Needed::Role(rule) = needed {
                        self.state
                            .rooms
                            .saw_role(project, self.connection, rule.role);
                    }
                    waiting = *held;
                    needed
                }
                Err(error) => {
                    if checks > 0 {
                        self.state
                            .comment_guard
                            .forget(&self.state.snapshots, project)
                            .await;
                    }
                    break Err(error);
                }
            };
            checks += 1;
            if checks > MOST_CHECKS {
                self.state
                    .comment_guard
                    .forget(&self.state.snapshots, project)
                    .await;
                break Err(ServerError::Internal(
                    "the change check did not hold".to_string(),
                ));
            }
            let checked = match needed {
                Needed::Comments => self.comment_check(project, &waiting.0, &waiting.1).await,
                Needed::Role(rule) => self.role_check(project, &waiting.0, &waiting.1, rule).await,
            };
            check = match checked {
                Ok(check) => check,
                Err(refusal) => return *refusal,
            };
        };
        match appended {
            Ok(appended) => {
                if scan(check) && !appended.duplicate {
                    self.state.mentions.wake(self.state, project);
                }
                ServerFrame::Ack {
                    project_id: project,
                    batch_id: batch,
                    seq: appended.seq,
                }
            }
            Err(ServerError::Forbidden | ServerError::NotFound) => {
                frame_error(FrameErrorCode::Forbidden, "You can't edit this project.")
            }
            Err(ServerError::Unauthorized) => frame_error(
                FrameErrorCode::Unauthorized,
                "This update is not signed by this device.",
            ),
            Err(ServerError::BadRequest(_)) => {
                frame_error(FrameErrorCode::BadFrame, "This update is not valid.")
            }
            Err(ServerError::Refused {
                code: "project_too_large",
                message,
                ..
            }) => frame_error(
                self.code_for(FrameErrorCode::ProjectTooLarge, FrameErrorCode::TooLarge),
                &message,
            ),
            Err(_) => stored_failed,
        }
    }

    async fn comment_check(
        &self,
        project: SharedProjectId,
        envelope: &Envelope,
        reach: &peers::Reach,
    ) -> Result<Check, Box<ServerFrame>> {
        let guard = &self.state.comment_guard;
        let verdict = guard
            .check(
                &self.state.db,
                &self.state.snapshots,
                project,
                envelope.payload.clone(),
                reach,
            )
            .await;
        if matches!(
            verdict,
            Ok(Verdict::Allowed | Verdict::ChangesComments | Verdict::Unreadable)
        ) {
            guard.read_project(self.state, project);
        }
        match verdict {
            Ok(Verdict::Allowed) => Ok(Check::Passed),
            Ok(Verdict::Unchecked) => Ok(Check::Later),
            Ok(Verdict::ChangesComments) => Err(Box::new(frame_error(
                self.code_for(FrameErrorCode::CommentsOff, FrameErrorCode::Forbidden),
                COMMENTS_OFF,
            ))),
            Ok(Verdict::Unreadable) => Err(Box::new(frame_error(
                FrameErrorCode::BadFrame,
                "This update is not valid.",
            ))),
            Err(_) => Err(Box::new(frame_error(
                FrameErrorCode::Internal,
                "The server could not store this change.",
            ))),
        }
    }

    async fn checked_ahead(
        &self,
        project: SharedProjectId,
        envelope: &Envelope,
        reach: &peers::Reach,
        seen: Option<ProjectRole>,
    ) -> Result<Check, Box<ServerFrame>> {
        if !self.state.db.has_readers() || seen.is_some_and(|role| !RoleRule::needed(role)) {
            return Ok(Check::Pending);
        }
        let (account, batch) = (self.account, envelope.batch_id);
        let ahead = self
            .state
            .db
            .read(move |conn| {
                let Some(row) = projects::project_row(conn, project)? else {
                    return Ok(None);
                };
                let Some(role) = projects::role_of(conn, project, account)? else {
                    return Ok(None);
                };
                if projects::stored_batch(conn, project, batch)?.is_some() {
                    return Ok(None);
                }
                Ok(Some((role, !comments_on(conn, &row)?)))
            })
            .await;
        if let Ok(Some((role, _))) = ahead {
            self.state.rooms.saw_role(project, self.connection, role);
        }
        match ahead {
            Ok(Some((role, comments_off))) if RoleRule::needed(role) => {
                let rule = RoleRule {
                    role,
                    account,
                    comments_off,
                };
                self.role_check(project, envelope, reach, rule).await
            }
            _ => Ok(Check::Pending),
        }
    }

    async fn role_check(
        &self,
        project: SharedProjectId,
        envelope: &Envelope,
        reach: &peers::Reach,
        rule: RoleRule,
    ) -> Result<Check, Box<ServerFrame>> {
        let guard = &self.state.comment_guard;
        let judged = |comments| Check::Role {
            role: rule.role,
            comments_off: rule.comments_off,
            comments,
        };
        let (db, snapshots) = (&self.state.db, &self.state.snapshots);
        let editing = rule.role == ProjectRole::Editor && !rule.comments_off;
        let spared = if editing {
            guard
                .spares_comments(db, snapshots, project, envelope.payload.clone(), reach)
                .await
                .unwrap_or(None)
        } else {
            None
        };
        if spared == Some(true) {
            guard.read_project(self.state, project);
            return Ok(judged(false));
        }
        let checked = guard
            .check_role(
                db,
                snapshots,
                project,
                envelope.payload.clone(),
                reach,
                rule,
            )
            .await;
        let comments = checked.as_ref().is_ok_and(|checked| checked.comments);
        let verdict = checked.map(|checked| checked.verdict);
        if matches!(
            verdict,
            Ok(RoleVerdict::Allowed
                | RoleVerdict::ChangesComments
                | RoleVerdict::Refused
                | RoleVerdict::Unreadable)
        ) {
            guard.read_project(self.state, project);
        }
        match verdict {
            Ok(RoleVerdict::Allowed) => Ok(judged(comments)),
            Ok(RoleVerdict::ChangesComments) => Err(Box::new(frame_error(
                self.code_for(FrameErrorCode::CommentsOff, FrameErrorCode::Forbidden),
                COMMENTS_OFF,
            ))),
            Ok(RoleVerdict::Refused) => Err(Box::new(frame_error(
                FrameErrorCode::Forbidden,
                match rule.role {
                    ProjectRole::Reviewer => REVIEWERS_SUGGEST,
                    ProjectRole::Editor => OWNERS_REMOVE,
                    _ => COMMENTERS_COMMENT,
                },
            ))),
            Ok(RoleVerdict::Unreadable) => Err(Box::new(frame_error(
                FrameErrorCode::BadFrame,
                "This update is not valid.",
            ))),
            Ok(RoleVerdict::Unchecked) if rule.role == ProjectRole::Editor && spared.is_none() => {
                Ok(Check::Later)
            }
            Ok(RoleVerdict::Unchecked) | Err(_) => Err(Box::new(frame_error(
                FrameErrorCode::Internal,
                "The server could not check this change. It goes again shortly.",
            ))),
        }
    }

    async fn append(
        &self,
        project: SharedProjectId,
        envelope: Envelope,
        reach: peers::Reach,
        stored: Vec<u8>,
        check: Check,
        mention: bool,
    ) -> Result<Appendix, ServerError> {
        let (account, device, batch) = (self.account, self.device, envelope.batch_id);
        let now = self.state.clock.now_ms();
        let limit_mb = self.state.config.limits.max_project_mb;
        let rooms = std::sync::Arc::clone(&self.state.rooms);
        let connection = self.connection;
        self.state
            .db
            .write_grouped(move |transaction| {
                let row =
                    projects::project_row(transaction, project)?.ok_or(ServerError::NotFound)?;
                let role = projects::role_of(transaction, project, account)?
                    .ok_or(ServerError::NotFound)?;
                if row.status != ProjectStatus::Active
                    || !project_role_allows(role, ProjectAction::Comment)
                {
                    return Err(ServerError::Forbidden);
                }
                if let Some(seq) = projects::stored_batch(transaction, project, batch)? {
                    return Ok(Written::now(Appendix::Stored(projects::Appended {
                        seq,
                        duplicate: true,
                    })));
                }
                let nothing_new =
                    || Written::now(Appendix::Stored(projects::Appended::nothing_new()));
                match peers::claim(transaction, project, device, &reach)? {
                    Claim::Taken(_) => return Err(ServerError::Unauthorized),
                    Claim::Known => return Ok(nothing_new()),
                    Claim::Fresh(_) => {}
                }
                let comments_off = !comments_on(transaction, &row)?;
                let rule = RoleRule {
                    role,
                    account,
                    comments_off,
                };
                let judged = match check {
                    Check::Role {
                        role: judged_as,
                        comments_off: judged_off,
                        ..
                    } => judged_as == role && judged_off == comments_off,
                    Check::Later => role == ProjectRole::Editor,
                    Check::Pending | Check::Passed => false,
                };
                if RoleRule::needed(role) && !judged {
                    return Ok(Written::now(Appendix::Unchecked(
                        Box::new((envelope, reach, stored)),
                        Needed::Role(rule),
                    )));
                }
                if check == Check::Pending && comments_off {
                    return Ok(Written::now(Appendix::Unchecked(
                        Box::new((envelope, reach, stored)),
                        Needed::Comments,
                    )));
                }
                let after =
                    projects::log_bytes(transaction, project)?.saturating_add(stored.len() as u64);
                if after > limit_mb.saturating_mul(1024 * 1024) {
                    return Err(projects::too_large_for(limit_mb));
                }
                match peers::bind(transaction, project, device, account, &reach, now)? {
                    Bound::Accepted => {}
                    Bound::Known => return Ok(nothing_new()),
                    Bound::Refused(_) => return Err(ServerError::Unauthorized),
                    Bound::Detached => {
                        return Err(ServerError::BadRequest(
                            "This update builds on changes the server does not have.".to_string(),
                        ))
                    }
                }
                let appended = projects::append_update_in(
                    transaction,
                    project,
                    batch,
                    device,
                    account,
                    &stored,
                    now,
                )?;
                if mention && !appended.duplicate {
                    mentions::queue(transaction, project, appended.seq, &reach)?;
                }
                if check == Check::Later && !appended.duplicate {
                    comment_guard::queue_recheck(
                        transaction,
                        project,
                        appended.seq,
                        &reach,
                        account,
                        device,
                        now,
                        RoleRule::needed(role).then_some(rule),
                    )?;
                }
                let then: Option<Box<dyn FnOnce() + Send>> = if appended.duplicate {
                    None
                } else {
                    let seq = appended.seq;
                    Some(Box::new(move || {
                        rooms.publish(
                            project,
                            Some(connection),
                            ServerFrame::Update {
                                project_id: project,
                                seq,
                                account_id: Some(account),
                                envelope,
                            },
                        );
                    }))
                };
                Ok(Written {
                    value: Appendix::Stored(appended),
                    then,
                })
            })
            .await
    }

    pub(crate) fn presence(
        &self,
        project: SharedProjectId,
        state: PresenceState,
    ) -> Option<ServerFrame> {
        if !self.state.rooms.is_member(project, self.connection) {
            return None;
        }
        let thread = state
            .activity
            .as_ref()
            .and_then(|activity| activity.thread_id.as_ref());
        if [state.file_id.as_ref(), thread]
            .into_iter()
            .flatten()
            .any(|id| id.len() > MAX_PRESENCE_FILE_ID)
        {
            return Some(frame_error(
                FrameErrorCode::BadFrame,
                "This presence update is not valid.",
            ));
        }
        if !self.cursors.allow() {
            return None;
        }
        self.state.rooms.broadcast(
            project,
            Some(self.connection),
            &ServerFrame::Presence {
                project_id: project,
                device_id: self.device,
                account_id: self.account,
                state,
            },
        );
        self.cursors.showed(project);
        None
    }
}

impl Session<'_> {
    fn peer(&self) -> Peer<'_> {
        Peer {
            state: self.state,
            device: self.device,
            account: self.account,
            public_key: &self.public_key,
            connection: self.connection,
            understands: &self.understands,
            cursors: &self.cursors,
        }
    }

    async fn serve(&self, link: &mut Link<'_>) {
        let (frames, mut outbound) = rooms::outbox(OUTBOUND_CAPACITY);
        let every = link.timing.ping_every;
        let mut ping = tokio::time::interval_at(Instant::now() + every, every);
        ping.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let ending = loop {
            tokio::select! {
                biased;
                signal = link.control.recv() => break Ending::from_signal(signal),
                message = link.socket.recv() => {
                    link.unanswered_since = None;
                    let keep_going = match incoming(message, MAX_FRAME_BYTES).await {
                        Incoming::Frame(frame) => self.handle(link, &frames, frame).await,
                        Incoming::Malformed => link.send(&unexpected_frame()).await,
                        Incoming::Heard => true,
                        Incoming::TooLarge => break Ending::TooLarge,
                        Incoming::Closed => break Ending::Closed,
                    };
                    if !keep_going {
                        break link.ended();
                    }
                }
                Some(queued) = outbound.recv_shared() => {
                    if !link.send_queued(queued).await {
                        break link.ended();
                    }
                }
                _ = ping.tick() => {
                    if link
                        .unanswered_since
                        .is_some_and(|since| since.elapsed() >= link.timing.idle_after)
                    {
                        break Ending::Idle;
                    }
                    if !link.ping().await {
                        break link.ended();
                    }
                    link.unanswered_since.get_or_insert_with(Instant::now);
                }
            }
        };
        link.finish(ending, self.device).await;
        leave_rooms(self.state, self.connection, self.device);
    }

    async fn handle(&self, link: &mut Link<'_>, frames: &Outbox, frame: ClientFrame) -> bool {
        let peer = self.peer();
        match frame {
            ClientFrame::Ping { id } => link.send(&ServerFrame::Pong { id }).await,
            ClientFrame::Subscribe {
                project_id,
                since_seq,
            } => self.subscribe(link, frames, project_id, since_seq).await,
            ClientFrame::Unsubscribe { project_id } => {
                peer.unsubscribe(project_id);
                true
            }
            ClientFrame::Update {
                project_id,
                envelope,
            } => {
                let reply = peer.update(project_id, envelope).await;
                link.send(&reply).await
            }
            ClientFrame::Presence { project_id, state } => match peer.presence(project_id, state) {
                Some(problem) => link.send(&problem).await,
                None => true,
            },
            ClientFrame::PresenceLeave { project_id } => {
                peer.leave_presence(project_id);
                true
            }
            ClientFrame::Hello { .. } | ClientFrame::Unknown => {
                link.send(&unexpected_frame()).await
            }
        }
    }

    async fn subscribe(
        &self,
        link: &mut Link<'_>,
        frames: &Outbox,
        project: SharedProjectId,
        since: u64,
    ) -> bool {
        let member = RoomMember {
            connection: self.connection,
            device: self.device,
            account: self.account,
            frames: frames.clone(),
            control: self.signal.clone(),
            role: None,
        };
        let head = match self.peer().open(project, since, member).await {
            Opened::Refused(frame) => return link.send(&frame).await,
            Opened::Subscribed(frame, head) => {
                if !link.send(&frame).await {
                    return false;
                }
                head
            }
        };
        let mut cursor = since;
        loop {
            if self.state.sockets.is_restarting() {
                link.ending = Some(Ending::Restarting);
                return false;
            }
            let Ok(page) = backlog_page(self.state, project, cursor).await else {
                return false;
            };
            for entry in page.entries {
                cursor = entry.seq;
                if let Some(frame) = entry.frame {
                    if !link.send_owned(frame).await {
                        return false;
                    }
                }
            }
            if !page.full || cursor >= head {
                return true;
            }
        }
    }
}

fn comments_on(
    conn: &rusqlite::Connection,
    row: &projects::ProjectRow,
) -> Result<bool, ServerError> {
    Ok(row.comments_enabled && settings::load(conn)?.comments_allowed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_missing_project_or_grant_reads_as_not_found() {
        assert_eq!(
            subscribe_refusal(&ServerError::NotFound),
            FrameErrorCode::NotFound
        );
        assert_eq!(
            subscribe_refusal(&ServerError::Internal("disk".to_owned())),
            FrameErrorCode::Internal
        );
    }
}
