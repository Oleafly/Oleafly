use std::future::Future;

use futures_util::future::{AbortHandle, AbortRegistration, Abortable};

use super::{
    drop_pending_tools, lock_or_recover, tagged, ActiveRequest, AgentState,
    MAX_CONCURRENT_AGENT_REQUESTS, MAX_EARLY_CANCELLATIONS, MAX_RETIRED_SESSIONS,
};

fn refused(request_id: &str, reason: &str) {
    crate::logsafe::warning(
        "agent request refused before it started",
        serde_json::json!({ "reason": reason }),
        serde_json::json!({ "request": request_id }),
    );
}

pub(super) fn begin_request(
    state: &AgentState,
    request_id: &str,
) -> Option<(u64, AbortRegistration)> {
    let (handle, registration) = AbortHandle::new_pair();
    let (generation, previous) = {
        let mut registry = lock_or_recover(&state.requests);
        if registry.paused_for_update {
            refused(request_id, "the app is updating or quitting");
            return None;
        }
        if request_session_id(request_id).is_some_and(|session| {
            registry
                .retired_sessions
                .iter()
                .any(|retired| retired == session)
        }) {
            refused(request_id, "the window that sent it has reloaded since");
            return None;
        }
        if let Some(index) = registry
            .early_cancellations
            .iter()
            .position(|pending| pending == request_id)
        {
            registry.early_cancellations.remove(index);
            return None;
        }

        registry.next_generation = registry.next_generation.wrapping_add(1);
        let generation = registry.next_generation;
        let previous = registry
            .active
            .insert(request_id.to_string(), ActiveRequest { generation, handle });
        (generation, previous)
    };

    if let Some(previous) = previous {
        previous.handle.abort();
    }
    Some((generation, registration))
}

pub(super) fn finish_request(state: &AgentState, request_id: &str, generation: u64) {
    let mut registry = lock_or_recover(&state.requests);
    let owns_registration = registry
        .active
        .get(request_id)
        .is_some_and(|active| active.generation == generation);
    if owns_registration {
        registry.active.remove(request_id);
    }
}

pub(super) fn cancel_request(state: &AgentState, request_id: &str) -> Option<u64> {
    let active = {
        let mut registry = lock_or_recover(&state.requests);
        let active = registry.active.remove(request_id);
        if active.is_none()
            && !registry
                .early_cancellations
                .iter()
                .any(|pending| pending == request_id)
        {
            if registry.early_cancellations.len() == MAX_EARLY_CANCELLATIONS {
                registry.early_cancellations.pop_front();
            }
            registry
                .early_cancellations
                .push_back(request_id.to_string());
        }
        active
    };
    let generation = active.as_ref().map(|active| active.generation);
    if let Some(active) = active {
        active.handle.abort();
    }
    generation
}

pub(super) fn renew_window_session(
    state: &AgentState,
    window: &str,
    session_id: &str,
) -> Option<String> {
    let mut registry = lock_or_recover(&state.requests);
    let previous = registry
        .window_sessions
        .insert(window.to_string(), session_id.to_string())
        .filter(|previous| previous != session_id)?;
    if registry.retired_sessions.len() == MAX_RETIRED_SESSIONS {
        registry.retired_sessions.pop_front();
    }
    registry.retired_sessions.push_back(previous.clone());
    Some(previous)
}

pub(super) fn active_request_ids(state: &AgentState) -> Vec<String> {
    lock_or_recover(&state.requests)
        .active
        .keys()
        .cloned()
        .collect()
}

pub(super) fn cancel_requests(state: &AgentState) {
    let handles: Vec<AbortHandle> = {
        let mut registry = lock_or_recover(&state.requests);
        registry.early_cancellations.clear();
        registry
            .active
            .drain()
            .map(|(_, active)| active.handle)
            .collect()
    };
    for handle in handles {
        handle.abort();
    }
}

pub(super) fn request_session_id(request_id: &str) -> Option<&str> {
    let rest = request_id.strip_prefix("agent:")?;
    let (session, _) = rest.split_once(':')?;
    (!session.is_empty()).then_some(session)
}

struct RequestGuard<'a> {
    state: &'a AgentState,
    request_id: &'a str,
    generation: u64,
}

impl Drop for RequestGuard<'_> {
    fn drop(&mut self) {
        finish_request(self.state, self.request_id, self.generation);
    }
}

pub(super) async fn run_registered<T, Factory, Work>(
    state: &AgentState,
    request_id: &str,
    work: Factory,
) -> Result<T, String>
where
    Factory: FnOnce(u64) -> Work,
    Work: Future<Output = Result<T, String>>,
{
    let _request_slot = acquire_request_slot(state)?;
    let Some((generation, registration)) = begin_request(state, request_id) else {
        return Err(tagged(oleafly_agent::AgentError::Cancelled));
    };
    let _guard = RequestGuard {
        state,
        request_id,
        generation,
    };

    let result = Abortable::new(work(generation), registration)
        .await
        .map_err(|_| tagged(oleafly_agent::AgentError::Cancelled));
    drop_pending_tools(state, request_id, Some(generation));
    result?
}

pub(super) fn acquire_request_slot(
    state: &AgentState,
) -> Result<tokio::sync::OwnedSemaphorePermit, String> {
    state
        .request_slots
        .clone()
        .try_acquire_owned()
        .map_err(|_| {
            tagged(oleafly_agent::AgentError::Decode(format!(
                "too many concurrent agent requests (limit {MAX_CONCURRENT_AGENT_REQUESTS})"
            )))
        })
}
