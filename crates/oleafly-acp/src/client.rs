use std::collections::HashMap;
use std::future::Future;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use agent_client_protocol::{Agent, Client, ConnectionTo, Responder, UntypedMessage};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::Instant;

use crate::capabilities::{initialize_params, parse_initialize, AgentCapabilities, AuthMethod};
use crate::controls::{set_config_option_params, ConfigValue};
use crate::error::{rpc_error_message, ErrorKind, RpcError};
use crate::limits::{MAX_FRAME, MAX_PENDING, REQUEST_TIMEOUT};
use crate::process::{contain_process_tree, isolate_process_tree_at, ProcessPriority, StderrTail};
use crate::transport::{line_transport, DROPPED_UPDATE_METHOD};
use crate::v2::{permission_params_to_v1, Translated, V2Translator};

pub trait ClientHost: Send + Sync + 'static {
    fn on_update(&self, params: Value);
    fn on_request(&self, request: IncomingRequest);
    fn on_notification(&self, method: &str, params: Value);
    fn on_dropped_update(&self, bytes: usize);
    fn on_disconnected(&self);
    fn on_turn_ended(&self, _session_id: &str) {}
}

pub struct NullHost;

impl ClientHost for NullHost {
    fn on_update(&self, _params: Value) {}

    fn on_request(&self, request: IncomingRequest) {
        if request.method() == "session/request_permission" {
            let _ = request.respond(json!({"outcome": {"outcome": "cancelled"}}));
        } else {
            let _ = request.reject(-32601, "This client capability is not available.");
        }
    }

    fn on_notification(&self, _method: &str, _params: Value) {}
    fn on_dropped_update(&self, _bytes: usize) {}
    fn on_disconnected(&self) {}
}

const REPLY_ENVELOPE: usize = 256;

pub struct IncomingRequest {
    method: String,
    params: Value,
    responder: Responder<Value>,
}

impl IncomingRequest {
    pub fn method(&self) -> &str {
        &self.method
    }

    pub fn params(&self) -> &Value {
        &self.params
    }

    /// The JSON-RPC id the agent chose (a number or a string).
    pub fn wire_id(&self) -> Value {
        serde_json::to_value(self.responder.id()).unwrap_or(Value::Null)
    }

    pub fn respond(self, result: Value) -> Result<(), RpcError> {
        let id = serde_json::to_vec(self.responder.id()).map_or(0, |id| id.len());
        let fits = serde_json::to_vec(&result)
            .is_ok_and(|reply| reply.len().saturating_add(id) < MAX_FRAME - REPLY_ENVELOPE);
        if !fits {
            return self.reject(-32603, "The reply is too large to send over ACP.");
        }
        self.responder
            .respond(result)
            .map_err(|_| RpcError::connection(ErrorKind::NotConnected, ""))
    }

    pub fn reject(self, code: i64, message: &str) -> Result<(), RpcError> {
        let code = i32::try_from(code).unwrap_or(-32603);
        self.responder
            .respond_with_error(agent_client_protocol::Error::new(code, message))
            .map_err(|_| RpcError::connection(ErrorKind::NotConnected, ""))
    }

    pub fn cancelled(&self) -> impl Future<Output = ()> + Send + 'static {
        let cancellation = self.responder.cancellation();
        async move { cancellation.cancelled().await }
    }
}

impl std::fmt::Debug for IncomingRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("IncomingRequest")
            .field("method", &self.method)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProtocolVersion {
    V1,
    V2,
}

impl ProtocolVersion {
    pub fn number(self) -> u16 {
        match self {
            Self::V1 => 1,
            Self::V2 => 2,
        }
    }
}

#[derive(Clone, Debug)]
pub struct ClientInfo {
    pub name: String,
    pub title: String,
    pub version: String,
}

#[derive(Clone, Debug)]
pub struct ClientOptions {
    pub info: ClientInfo,
    pub prefer_v2: bool,
    pub fs_read: bool,
}

#[derive(Debug)]
pub enum InitializeError {
    Rpc(RpcError),
    NotAcp(u16),
    FallBackToV1,
}

impl std::fmt::Display for InitializeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Rpc(error) => write!(f, "{error}"),
            Self::NotAcp(version) => {
                write!(f, "This agent does not support ACP version {version}.")
            }
            Self::FallBackToV1 => write!(f, "The agent only supports ACP version 1."),
        }
    }
}

impl From<InitializeError> for String {
    fn from(error: InitializeError) -> Self {
        error.to_string()
    }
}

#[derive(Clone, Debug)]
pub struct Negotiated {
    pub protocol: ProtocolVersion,
    pub capabilities: AgentCapabilities,
    pub auth_methods: Vec<AuthMethod>,
    pub agent_name: Option<String>,
    pub agent_title: Option<String>,
    pub agent_version: Option<String>,
    pub raw: Value,
}

#[derive(Clone, Debug, Default)]
pub struct TurnTiming {
    pub inactivity: Option<Duration>,
    pub absolute: Option<Duration>,
    pub hold: Option<watch::Receiver<bool>>,
}

enum Routed {
    Notification(UntypedMessage),
    Request(UntypedMessage, Responder<Value>),
    Reply {
        token: u64,
        result: Result<Value, agent_client_protocol::Error>,
    },
    Closed(RpcError),
}

type Pending = Mutex<HashMap<u64, oneshot::Sender<Result<Value, RpcError>>>>;

struct Watched {
    session: String,
    ends: Box<dyn FnMut(&Value) -> bool + Send>,
    ended: oneshot::Sender<Value>,
}

pub struct TurnWatch {
    shared: Arc<Shared>,
    token: u64,
    session: String,
    ended: oneshot::Receiver<Value>,
}

impl Drop for TurnWatch {
    fn drop(&mut self) {
        if let Ok(mut watches) = self.shared.watches.lock() {
            watches.remove(&self.token);
        }
    }
}

struct Shared {
    connection: watch::Receiver<Option<ConnectionTo<Agent>>>,
    pending: Pending,
    next_token: AtomicU64,
    route: mpsc::Sender<Routed>,
    stop: watch::Sender<bool>,
    closed: watch::Sender<bool>,
    exited: watch::Sender<bool>,
    closed_routed: AtomicBool,
    drained: AtomicBool,
    finished: watch::Sender<bool>,
    stderr: StderrTail,
    activity: watch::Sender<Instant>,
    negotiated: Mutex<Option<Negotiated>>,
    pid: Option<u32>,
    turn_waiters: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    turn_replies: Mutex<HashMap<u64, String>>,
    watches: Mutex<HashMap<u64, Watched>>,
    translator: Mutex<V2Translator>,
    session_meta: Mutex<Option<Value>>,
}

impl Shared {
    fn is_closed(&self) -> bool {
        *self.closed.borrow()
    }

    fn protocol(&self) -> ProtocolVersion {
        self.negotiated
            .lock()
            .ok()
            .and_then(|negotiated| negotiated.as_ref().map(|value| value.protocol))
            .unwrap_or(ProtocolVersion::V1)
    }

    fn map_reply(
        &self,
        result: Result<Value, agent_client_protocol::Error>,
    ) -> Result<Value, RpcError> {
        match result {
            Ok(value) => Ok(value),
            Err(error)
                if agent_client_protocol::is_incoming_transport_closed(&error)
                    || self.is_closed() =>
            {
                Err(RpcError::connection(
                    ErrorKind::DisconnectedBeforeReply,
                    &self.stderr.text(),
                ))
            }
            Err(error) => Err(RpcError::agent(
                i64::from(i32::from(error.code)),
                rpc_error_message(&json!({"message": error.message, "data": error.data})),
            )),
        }
    }

    fn route_notification(&self, host: &dyn ClientHost, message: UntypedMessage) {
        self.activity.send_replace(Instant::now());
        let (method, params) = message.into_parts();
        match method.as_str() {
            "session/update" if self.protocol() == ProtocolVersion::V2 => {
                self.route_v2_update(host, &params);
            }
            "session/update" => self.deliver_update(host, params),
            DROPPED_UPDATE_METHOD => {
                host.on_dropped_update(params["bytes"].as_u64().unwrap_or(0) as usize);
            }
            _ => host.on_notification(&method, params),
        }
    }

    fn deliver_update(&self, host: &dyn ClientHost, params: Value) {
        let ended = self.ended_turns(&params);
        host.on_update(params);
        for (session, ended) in ended {
            host.on_turn_ended(&session);
            let _ = ended.send(json!({"stopReason": "end_turn"}));
        }
    }

    fn ended_turns(&self, params: &Value) -> Vec<(String, oneshot::Sender<Value>)> {
        let Some(session) = params["sessionId"].as_str() else {
            return Vec::new();
        };
        let Ok(mut watches) = self.watches.lock() else {
            return Vec::new();
        };
        let ended: Vec<u64> = watches
            .iter_mut()
            .filter(|(_, watch)| watch.session == session)
            .filter_map(|(token, watch)| (watch.ends)(&params["update"]).then_some(*token))
            .collect();
        ended
            .into_iter()
            .filter_map(|token| watches.remove(&token))
            .map(|watch| (watch.session, watch.ended))
            .collect()
    }

    fn route_v2_update(&self, host: &dyn ClientHost, params: &Value) {
        let translated = self
            .translator
            .lock()
            .map(|mut translator| translator.translate(params))
            .unwrap_or_default();
        for item in translated {
            match item {
                Translated::Update(update) => self.deliver_update(host, update),
                Translated::TurnEnd {
                    session_id,
                    outcome,
                } => {
                    host.on_turn_ended(&session_id);
                    let waiter = self
                        .turn_waiters
                        .lock()
                        .ok()
                        .and_then(|mut waiters| waiters.remove(&session_id));
                    if let Some(waiter) = waiter {
                        let _ = waiter.send(outcome);
                    }
                }
            }
        }
    }

    fn route_request(
        &self,
        host: &dyn ClientHost,
        message: UntypedMessage,
        responder: Responder<Value>,
    ) {
        self.activity.send_replace(Instant::now());
        let (method, params) = message.into_parts();
        let params =
            if method == "session/request_permission" && self.protocol() == ProtocolVersion::V2 {
                let mut params = params;
                let parent = params["sessionId"].as_str().and_then(|session| {
                    self.translator
                        .lock()
                        .ok()
                        .and_then(|translator| translator.parent_session(session))
                });
                if let Some(parent) = parent {
                    params["sessionId"] = json!(parent);
                }
                match permission_params_to_v1(&params) {
                    Some(params) => params,
                    None => {
                        let _ = responder.respond(json!({"outcome": {"outcome": "cancelled"}}));
                        return;
                    }
                }
            } else {
                params
            };
        host.on_request(IncomingRequest {
            method,
            params,
            responder,
        });
    }

    fn route_reply(
        &self,
        host: &dyn ClientHost,
        token: u64,
        result: Result<Value, agent_client_protocol::Error>,
    ) {
        let turn = self
            .turn_replies
            .lock()
            .ok()
            .and_then(|mut turns| turns.remove(&token));
        if let Some(session_id) = turn {
            host.on_turn_ended(&session_id);
        }
        let result = self.map_reply(result);
        let sender = self
            .pending
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&token));
        if let Some(sender) = sender {
            let _ = sender.send(result);
        }
    }

    fn close_with(self: &Arc<Self>, error: RpcError) {
        self.closed.send_replace(true);
        let _ = self.stop.send(true);
        if !self.closed_routed.swap(true, Ordering::AcqRel) {
            let route = self.route.clone();
            let shared = self.clone();
            tokio::spawn(async move {
                if let Err(unsent) = route.send(Routed::Closed(error)).await {
                    if let Routed::Closed(error) = unsent.0 {
                        shared.fail_pending(&error);
                    }
                }
            });
        }
    }

    fn fail_pending(&self, error: &RpcError) {
        self.drained.store(true, Ordering::Release);
        let drained: Vec<_> = self
            .pending
            .lock()
            .map(|mut pending| pending.drain().collect())
            .unwrap_or_default();
        for (_, sender) in drained {
            let _ = sender.send(Err(error.clone()));
        }
        if let Ok(mut waiters) = self.turn_waiters.lock() {
            waiters.clear();
        }
        if let Ok(mut turns) = self.turn_replies.lock() {
            turns.clear();
        }
        if let Ok(mut watches) = self.watches.lock() {
            watches.clear();
        }
    }
}

pub struct AcpClient {
    shared: Arc<Shared>,
}

impl Drop for AcpClient {
    fn drop(&mut self) {
        let _ = self.shared.stop.send(true);
    }
}

impl AcpClient {
    pub async fn spawn(
        command: tokio::process::Command,
        host: Arc<dyn ClientHost>,
    ) -> Result<Arc<AcpClient>, RpcError> {
        Self::spawn_at(command, host, ProcessPriority::Normal).await
    }

    pub async fn spawn_at(
        mut command: tokio::process::Command,
        host: Arc<dyn ClientHost>,
        priority: ProcessPriority,
    ) -> Result<Arc<AcpClient>, RpcError> {
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        crate::launch::forget_parent_session(command.as_std_mut());
        isolate_process_tree_at(&mut command, priority);
        let program = command.as_std().get_program().to_owned();
        let mut child = command.spawn().map_err(|error| {
            RpcError::connection(
                ErrorKind::SpawnFailed {
                    kind: format!("{:?}", error.kind()),
                    path: std::path::Path::new(&program).display().to_string(),
                },
                "",
            )
        })?;
        let pid = child
            .id()
            .ok_or_else(|| RpcError::local("The agent process has no ID."))?;
        let guard = match contain_process_tree(pid) {
            Ok(guard) => guard,
            Err(_) => {
                let _ = child.kill().await;
                return Err(RpcError::local("The agent process could not be contained."));
            }
        };
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| RpcError::local("The agent has no input stream."))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| RpcError::local("The agent has no output stream."))?;
        let mut stderr = child
            .stderr
            .take()
            .ok_or_else(|| RpcError::local("The agent has no error stream."))?;
        let client = Self::connect(stdout, stdin, host, Some(pid));
        let shared = client.shared.clone();
        let tail = shared.stderr.clone();
        let diagnostics = tokio::spawn(async move {
            let mut buffer = [0u8; 8192];
            loop {
                match stderr.read(&mut buffer).await {
                    Ok(0) | Err(_) => break,
                    Ok(count) => tail.push(&buffer[..count]),
                }
            }
        });
        let mut stop = shared.stop.subscribe();
        let mut finished = shared.finished.subscribe();
        tokio::spawn(async move {
            tokio::select! {
                _ = async { let _ = stop.wait_for(|stop| *stop).await; } => {}
                _ = child.wait() => {
                    let _ = tokio::time::timeout(
                        Duration::from_millis(500),
                        finished.wait_for(|done| *done),
                    )
                    .await;
                }
            }
            drop(guard);
            let _ = child.start_kill();
            let _ = tokio::time::timeout(Duration::from_secs(5), child.wait()).await;
            diagnostics.abort();
            shared.close_with(RpcError::connection(
                ErrorKind::Disconnected,
                &shared.stderr.text(),
            ));
            shared.exited.send_replace(true);
        });
        Ok(client)
    }

    pub fn from_streams<R, W>(stdout: R, stdin: W, host: Arc<dyn ClientHost>) -> Arc<AcpClient>
    where
        R: AsyncRead + Send + Unpin + 'static,
        W: AsyncWrite + Send + Unpin + 'static,
    {
        Self::connect(stdout, stdin, host, None)
    }

    fn connect<R, W>(
        stdout: R,
        stdin: W,
        host: Arc<dyn ClientHost>,
        pid: Option<u32>,
    ) -> Arc<AcpClient>
    where
        R: AsyncRead + Send + Unpin + 'static,
        W: AsyncWrite + Send + Unpin + 'static,
    {
        let (route_tx, mut route_rx) = mpsc::channel::<Routed>(256);
        let (connection_tx, connection_rx) = watch::channel(None);
        let shared = Arc::new(Shared {
            connection: connection_rx,
            pending: Mutex::new(HashMap::new()),
            next_token: AtomicU64::new(1),
            route: route_tx.clone(),
            stop: watch::channel(false).0,
            closed: watch::channel(false).0,
            exited: watch::channel(pid.is_none()).0,
            closed_routed: AtomicBool::new(false),
            drained: AtomicBool::new(false),
            finished: watch::channel(false).0,
            stderr: StderrTail::default(),
            activity: watch::channel(Instant::now()).0,
            negotiated: Mutex::new(None),
            pid,
            turn_waiters: Mutex::new(HashMap::new()),
            turn_replies: Mutex::new(HashMap::new()),
            watches: Mutex::new(HashMap::new()),
            translator: Mutex::new(V2Translator::default()),
            session_meta: Mutex::new(None),
        });

        let requests = route_tx.clone();
        let notifications = route_tx.clone();
        let mut stop = shared.stop.subscribe();
        let connection_shared = shared.clone();
        let stray = shared.stderr.clone();
        tokio::spawn(async move {
            let transport = line_transport(stdout, stdin, move |line: &[u8]| stray.push(line));
            let _ = Client
                .builder()
                .without_acp_version_guard()
                .on_receive_request(
                    async move |request: UntypedMessage, responder: Responder<Value>, _cx| {
                        let _ = requests.send(Routed::Request(request, responder)).await;
                        Ok(())
                    },
                    agent_client_protocol::on_receive_request!(),
                )
                .on_receive_notification(
                    async move |notification: UntypedMessage, _cx| {
                        if notification.method() != "$/cancel_request" {
                            let _ = notifications.send(Routed::Notification(notification)).await;
                        }
                        Ok(())
                    },
                    agent_client_protocol::on_receive_notification!(),
                )
                .connect_with(transport, async move |cx: ConnectionTo<Agent>| {
                    connection_tx.send_replace(Some(cx.clone()));
                    tokio::select! {
                        _ = stop.wait_for(|stop| *stop) => {}
                        _ = cx.incoming_closed() => {}
                    }
                    Ok(())
                })
                .await;
            connection_shared.finished.send_replace(true);
            connection_shared.close_with(RpcError::connection(
                ErrorKind::Disconnected,
                &connection_shared.stderr.text(),
            ));
        });

        let consumer = shared.clone();
        tokio::spawn(async move {
            while let Some(item) = route_rx.recv().await {
                match item {
                    Routed::Notification(message) => {
                        consumer.route_notification(host.as_ref(), message);
                    }
                    Routed::Request(message, responder) => {
                        consumer.route_request(host.as_ref(), message, responder);
                    }
                    Routed::Reply { token, result } => {
                        consumer.route_reply(host.as_ref(), token, result);
                    }
                    Routed::Closed(error) => {
                        consumer.fail_pending(&error);
                        host.on_disconnected();
                        break;
                    }
                }
            }
        });

        Arc::new(AcpClient { shared })
    }

    async fn connection(&self) -> Result<ConnectionTo<Agent>, RpcError> {
        let mut connection = self.shared.connection.clone();
        let ready =
            tokio::time::timeout(Duration::from_secs(5), connection.wait_for(Option::is_some))
                .await;
        match ready {
            Ok(Ok(value)) => value
                .clone()
                .ok_or_else(|| RpcError::connection(ErrorKind::NotConnected, "")),
            _ => Err(RpcError::connection(ErrorKind::NotConnected, "")),
        }
    }

    async fn send_request(
        &self,
        method: &str,
        params: Value,
    ) -> Result<(PendingGuard, oneshot::Receiver<Result<Value, RpcError>>), RpcError> {
        self.send_request_for(method, params, None).await
    }

    async fn send_request_for(
        &self,
        method: &str,
        params: Value,
        turn_of: Option<&str>,
    ) -> Result<(PendingGuard, oneshot::Receiver<Result<Value, RpcError>>), RpcError> {
        if self.shared.is_closed() {
            return Err(RpcError::connection(ErrorKind::NotConnected, ""));
        }
        let size = serde_json::to_vec(&params)
            .map_err(|_| RpcError::local("This ACP request could not be encoded."))?
            .len();
        if size >= MAX_FRAME - 256 {
            return Err(RpcError::local(
                "This ACP request exceeds the 1 MiB message limit.",
            ));
        }
        let connection = self.connection().await?;
        let token = self.shared.next_token.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = oneshot::channel();
        {
            let mut pending = self
                .shared
                .pending
                .lock()
                .map_err(|_| RpcError::local("The ACP connection is unavailable."))?;
            if pending.len() >= MAX_PENDING {
                return Err(RpcError::local("Too many ACP requests are pending."));
            }
            pending.insert(token, sender);
        }
        let guard = PendingGuard {
            shared: self.shared.clone(),
            token,
        };
        if self.shared.drained.load(Ordering::Acquire) {
            return Err(RpcError::connection(ErrorKind::NotConnected, ""));
        }
        if let (Some(session), Ok(mut turns)) = (turn_of, self.shared.turn_replies.lock()) {
            turns.insert(token, session.to_owned());
        }
        let message = UntypedMessage::new(method, params)
            .map_err(|_| RpcError::local("This ACP request could not be encoded."))?;
        let route = self.shared.route.clone();
        connection
            .prepare_request(message)
            .on_receiving_result(move |result| async move {
                let _ = route.send(Routed::Reply { token, result }).await;
                Ok(())
            })
            .map_err(|_| RpcError::connection(ErrorKind::NotConnected, ""))?;
        Ok((guard, receiver))
    }

    fn stopped_for_time(&self) -> RpcError {
        RpcError::connection(ErrorKind::TimedOutStopped, &self.shared.stderr.text())
    }

    fn disconnected_before_reply(&self) -> RpcError {
        RpcError::connection(
            ErrorKind::DisconnectedBeforeReply,
            &self.shared.stderr.text(),
        )
    }

    async fn request_while_active(
        &self,
        method: &str,
        params: Value,
        quiet: Duration,
    ) -> Result<Value, RpcError> {
        let (_guard, receiver) = self.send_request(method, params).await?;
        tokio::pin!(receiver);
        let started = Instant::now();
        let mut activity = self.shared.activity.subscribe();
        loop {
            let end = (*activity.borrow()).max(started) + quiet;
            tokio::select! {
                result = &mut receiver => {
                    return match result {
                        Ok(result) => result,
                        Err(_) => Err(self.disconnected_before_reply()),
                    };
                }
                changed = activity.changed() => {
                    if changed.is_err() {
                        return Err(self.disconnected_before_reply());
                    }
                }
                _ = tokio::time::sleep_until(end) => {
                    if Instant::now() >= (*activity.borrow()).max(started) + quiet {
                        let _ = self.shared.stop.send(true);
                        return Err(self.stopped_for_time());
                    }
                }
            }
        }
    }

    pub async fn request(
        &self,
        method: &str,
        params: Value,
        deadline: Duration,
    ) -> Result<Value, RpcError> {
        let (_guard, receiver) = self.send_request(method, params).await?;
        match tokio::time::timeout(deadline, receiver).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(self.disconnected_before_reply()),
            Err(_) => {
                let _ = self.shared.stop.send(true);
                Err(self.stopped_for_time())
            }
        }
    }

    pub fn notify(&self, method: &str, params: Value) -> Result<(), RpcError> {
        if self.shared.is_closed() {
            return Err(RpcError::connection(ErrorKind::NotConnected, ""));
        }
        let size = serde_json::to_vec(&params)
            .map_err(|_| RpcError::local("This ACP request could not be encoded."))?
            .len();
        if size >= MAX_FRAME - 256 {
            return Err(RpcError::local(
                "This ACP request exceeds the 1 MiB message limit.",
            ));
        }
        let connection = self
            .shared
            .connection
            .borrow()
            .clone()
            .ok_or_else(|| RpcError::connection(ErrorKind::NotConnected, ""))?;
        let message = UntypedMessage::new(method, params)
            .map_err(|_| RpcError::local("This ACP request could not be encoded."))?;
        connection
            .send_notification(message)
            .map_err(|_| RpcError::connection(ErrorKind::NotConnected, ""))
    }

    pub async fn initialize(&self, options: &ClientOptions) -> Result<Negotiated, InitializeError> {
        let version = if options.prefer_v2 {
            ProtocolVersion::V2
        } else {
            ProtocolVersion::V1
        };
        let response = self
            .request(
                "initialize",
                initialize_params(options, version),
                REQUEST_TIMEOUT,
            )
            .await
            .map_err(InitializeError::Rpc)?;
        let negotiated = parse_initialize(&response, version)?;
        if let Ok(mut slot) = self.shared.negotiated.lock() {
            *slot = Some(negotiated.clone());
        }
        Ok(negotiated)
    }

    pub fn negotiated(&self) -> Option<Negotiated> {
        self.shared
            .negotiated
            .lock()
            .ok()
            .and_then(|value| value.clone())
    }

    pub fn set_session_meta(&self, meta: Option<Value>) {
        if let Ok(mut slot) = self.shared.session_meta.lock() {
            *slot = meta;
        }
    }

    fn session_params(&self, mut params: Value) -> Value {
        let meta = self
            .shared
            .session_meta
            .lock()
            .ok()
            .and_then(|meta| meta.clone());
        if let Some(meta) = meta {
            params["_meta"] = meta;
        }
        params
    }

    pub async fn new_session(&self, cwd: &str, mcp_servers: &[Value]) -> Result<Value, RpcError> {
        self.request(
            "session/new",
            self.session_params(json!({"cwd": cwd, "mcpServers": mcp_servers})),
            REQUEST_TIMEOUT,
        )
        .await
    }

    pub async fn load_session(
        &self,
        session: &str,
        cwd: &str,
        mcp_servers: &[Value],
    ) -> Result<Value, RpcError> {
        if self.protocol() == ProtocolVersion::V2 {
            return Err(RpcError::local(
                "ACP v2 has no session/load. Resume the session instead.",
            ));
        }
        self.request_while_active(
            "session/load",
            self.session_params(
                json!({"sessionId": session, "cwd": cwd, "mcpServers": mcp_servers}),
            ),
            REQUEST_TIMEOUT,
        )
        .await
    }

    pub async fn resume_session(
        &self,
        session: &str,
        cwd: &str,
        mcp_servers: &[Value],
    ) -> Result<Value, RpcError> {
        self.request(
            "session/resume",
            self.session_params(
                json!({"sessionId": session, "cwd": cwd, "mcpServers": mcp_servers}),
            ),
            REQUEST_TIMEOUT,
        )
        .await
    }

    pub async fn list_sessions(
        &self,
        cwd: Option<&str>,
        cursor: Option<&str>,
    ) -> Result<Value, RpcError> {
        let mut params = serde_json::Map::new();
        if let Some(cwd) = cwd {
            params.insert("cwd".into(), json!(cwd));
        }
        if let Some(cursor) = cursor {
            params.insert("cursor".into(), json!(cursor));
        }
        self.request("session/list", Value::Object(params), REQUEST_TIMEOUT)
            .await
    }

    pub async fn fork_session(
        &self,
        session: &str,
        cwd: &str,
        mcp_servers: &[Value],
    ) -> Result<Value, RpcError> {
        self.request(
            "session/fork",
            self.session_params(
                json!({"sessionId": session, "cwd": cwd, "mcpServers": mcp_servers}),
            ),
            REQUEST_TIMEOUT,
        )
        .await
    }

    pub async fn close_session(&self, session: &str) -> Result<(), RpcError> {
        self.request(
            "session/close",
            json!({"sessionId": session}),
            REQUEST_TIMEOUT,
        )
        .await
        .map(|_| ())
    }

    pub async fn delete_session(&self, session: &str) -> Result<(), RpcError> {
        self.request(
            "session/delete",
            json!({"sessionId": session}),
            REQUEST_TIMEOUT,
        )
        .await
        .map(|_| ())
    }

    pub async fn set_config_option(
        &self,
        session: &str,
        config_id: &str,
        value: &ConfigValue,
    ) -> Result<Value, RpcError> {
        self.request(
            "session/set_config_option",
            set_config_option_params(session, config_id, value, self.protocol()),
            REQUEST_TIMEOUT,
        )
        .await
    }

    pub async fn set_mode(&self, session: &str, mode_id: &str) -> Result<Value, RpcError> {
        if self.protocol() == ProtocolVersion::V2 {
            return Err(RpcError::local(
                "ACP v2 has no session/set_mode. Use the mode option.",
            ));
        }
        self.request(
            "session/set_mode",
            json!({"sessionId": session, "modeId": mode_id}),
            REQUEST_TIMEOUT,
        )
        .await
    }

    /// Legacy v1 model switch, for agents without a model config option.
    /// V2 moved the model to config options, but an agent that still lists
    /// its models the v1 way (Claude Code does) answers this request too; a
    /// refusal here left every model but the current one unselectable.
    pub async fn set_model(&self, session: &str, model_id: &str) -> Result<Value, RpcError> {
        self.request(
            "session/set_model",
            json!({"sessionId": session, "modelId": model_id}),
            REQUEST_TIMEOUT,
        )
        .await
    }

    pub async fn authenticate(
        &self,
        method_id: &str,
        meta: Option<Value>,
        deadline: Duration,
    ) -> Result<Value, RpcError> {
        let mut params = json!({"methodId": method_id});
        if let Some(meta) = meta {
            params["_meta"] = meta;
        }
        let method = if self.protocol() == ProtocolVersion::V2 {
            "auth/login"
        } else {
            "authenticate"
        };
        self.request(method, params, deadline).await
    }

    pub async fn logout(&self) -> Result<(), RpcError> {
        let method = if self.protocol() == ProtocolVersion::V2 {
            "auth/logout"
        } else {
            "logout"
        };
        self.request(method, json!({}), REQUEST_TIMEOUT)
            .await
            .map(|_| ())
    }

    pub fn protocol(&self) -> ProtocolVersion {
        self.shared.protocol()
    }

    pub async fn prompt(
        &self,
        session: &str,
        blocks: Vec<Value>,
        timing: TurnTiming,
    ) -> Result<Value, RpcError> {
        self.prompt_with(session, blocks, timing, true).await
    }

    pub async fn prompt_or_cancel(
        &self,
        session: &str,
        blocks: Vec<Value>,
        timing: TurnTiming,
    ) -> Result<Value, RpcError> {
        self.prompt_with(session, blocks, timing, false).await
    }

    fn turn_timed_out(&self, session: &str, stop: bool) {
        if stop {
            let _ = self.shared.stop.send(true);
        } else {
            let _ = self.cancel(session);
        }
    }

    async fn prompt_with(
        &self,
        session: &str,
        blocks: Vec<Value>,
        timing: TurnTiming,
        stop_on_timeout: bool,
    ) -> Result<Value, RpcError> {
        let waiter = if self.protocol() == ProtocolVersion::V2 {
            let (sender, receiver) = oneshot::channel();
            self.shared
                .turn_waiters
                .lock()
                .map_err(|_| RpcError::local("The ACP connection is unavailable."))?
                .insert(session.to_owned(), sender);
            Some((
                receiver,
                TurnWaiterGuard {
                    shared: self.shared.clone(),
                    session: session.to_owned(),
                },
            ))
        } else {
            None
        };
        let ends_turn = waiter.is_none().then_some(session);
        let (_guard, reply) = self
            .send_request_for(
                "session/prompt",
                json!({"sessionId": session, "prompt": blocks}),
                ends_turn,
            )
            .await?;
        let receiver = async {
            let accepted = match reply.await {
                Ok(result) => result?,
                Err(_) => return Err(self.disconnected_before_reply()),
            };
            match waiter {
                None => Ok(accepted),
                Some((ended, _waiter_guard)) => {
                    ended.await.map_err(|_| self.disconnected_before_reply())
                }
            }
        };
        self.wait_turn(session, receiver, timing, stop_on_timeout)
            .await
    }

    pub fn watch_turn(
        &self,
        session: &str,
        ends: impl FnMut(&Value) -> bool + Send + 'static,
    ) -> TurnWatch {
        let token = self.shared.next_token.fetch_add(1, Ordering::Relaxed);
        let (sender, ended) = oneshot::channel();
        if let Ok(mut watches) = self.shared.watches.lock() {
            if !self.shared.drained.load(Ordering::Acquire) {
                watches.insert(
                    token,
                    Watched {
                        session: session.to_owned(),
                        ends: Box::new(ends),
                        ended: sender,
                    },
                );
            }
        }
        TurnWatch {
            shared: self.shared.clone(),
            token,
            session: session.to_owned(),
            ended,
        }
    }

    pub async fn follow_turn(
        &self,
        mut watch: TurnWatch,
        timing: TurnTiming,
    ) -> Result<Value, RpcError> {
        let session = watch.session.clone();
        let ended = async {
            (&mut watch.ended)
                .await
                .map_err(|_| self.disconnected_before_reply())
        };
        self.wait_turn(&session, ended, timing, false).await
    }

    async fn wait_turn(
        &self,
        session: &str,
        ended: impl Future<Output = Result<Value, RpcError>>,
        timing: TurnTiming,
        stop_on_timeout: bool,
    ) -> Result<Value, RpcError> {
        tokio::pin!(ended);
        let started = Instant::now();
        let mut activity = self.shared.activity.subscribe();
        let mut hold = timing.hold;
        let mut quiet_since = Instant::now();
        loop {
            let now = Instant::now();
            let held = hold.as_ref().is_some_and(|hold| *hold.borrow());
            let mut wake: Option<Instant> = None;
            if let Some(limit) = timing.absolute {
                let end = started + limit;
                if now >= end {
                    self.turn_timed_out(session, stop_on_timeout);
                    let kind = if stop_on_timeout {
                        ErrorKind::TimedOutStopped
                    } else {
                        ErrorKind::TimedOut
                    };
                    return Err(RpcError::connection(kind, ""));
                }
                wake = Some(wake.map_or(end, |wake| wake.min(end)));
            }
            if let (Some(limit), false) = (timing.inactivity, held) {
                let last = (*activity.borrow()).max(quiet_since);
                let end = last + limit;
                if now >= end && !stop_on_timeout {
                    self.turn_timed_out(session, false);
                    return Err(RpcError::connection(ErrorKind::TimedOut, ""));
                }
                if now >= end {
                    let _ = self.shared.stop.send(true);
                    let minutes = (limit.as_secs() / 60).max(1);
                    return Err(RpcError::connection(ErrorKind::Silent { minutes }, ""));
                }
                wake = Some(wake.map_or(end, |wake| wake.min(end)));
            }
            let sleep = tokio::time::sleep_until(wake.unwrap_or(now + Duration::from_secs(3600)));
            tokio::select! {
                result = &mut ended => {
                    return result;
                }
                changed = activity.changed() => {
                    if changed.is_err() {
                        return Err(self.disconnected_before_reply());
                    }
                }
                _ = hold_changed(&mut hold) => {
                    quiet_since = Instant::now();
                }
                _ = sleep => {}
            }
        }
    }

    pub fn cancel(&self, session: &str) -> Result<(), RpcError> {
        self.notify("session/cancel", json!({"sessionId": session}))
    }

    pub async fn steer(&self, session: &str, blocks: Vec<Value>) -> Result<Value, RpcError> {
        self.request(
            "_session/steering",
            json!({
                "sessionId": session,
                "prompt": blocks,
                "_meta": {"steering": {"idleBehavior": "promptRequired"}},
            }),
            REQUEST_TIMEOUT,
        )
        .await
    }

    pub async fn shutdown(&self) {
        let _ = self.shared.stop.send(true);
        let mut closed = self.shared.closed.subscribe();
        let mut exited = self.shared.exited.subscribe();
        let _ = tokio::time::timeout(Duration::from_secs(7), async {
            let _ = closed.wait_for(|closed| *closed).await;
            // The connection closes as soon as it stops, while the agent's
            // process may still be exiting. Callers often delete the agent's
            // working folder next, which Windows refuses while a process runs
            // there, so wait for the process too.
            let _ = exited.wait_for(|exited| *exited).await;
        })
        .await;
    }

    pub fn request_stop(&self) {
        let _ = self.shared.stop.send(true);
    }

    pub fn is_closed(&self) -> bool {
        self.shared.is_closed()
    }

    pub fn stderr_tail(&self) -> String {
        self.shared.stderr.text()
    }

    pub fn pid(&self) -> Option<u32> {
        self.shared.pid
    }
}

async fn hold_changed(hold: &mut Option<watch::Receiver<bool>>) {
    match hold {
        Some(receiver) => {
            if receiver.changed().await.is_err() {
                *hold = None;
            }
        }
        None => std::future::pending::<()>().await,
    }
}

struct TurnWaiterGuard {
    shared: Arc<Shared>,
    session: String,
}

impl Drop for TurnWaiterGuard {
    fn drop(&mut self) {
        if let Ok(mut waiters) = self.shared.turn_waiters.lock() {
            waiters.remove(&self.session);
        }
    }
}

struct PendingGuard {
    shared: Arc<Shared>,
    token: u64,
}

impl Drop for PendingGuard {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.shared.pending.lock() {
            pending.remove(&self.token);
        }
        if let Ok(mut turns) = self.shared.turn_replies.lock() {
            turns.remove(&self.token);
        }
    }
}
