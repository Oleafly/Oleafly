use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::future::{BoxFuture, FutureExt, Shared};
use oleafly_acp::controls::{ConfigOptionView, ModelOption, SessionControls};
use oleafly_acp::limits::REQUEST_TIMEOUT;
use oleafly_acp::redact::Redactor;
use oleafly_acp::NullHost;
use serde::Serialize;
use serde_json::json;

use super::catalog;
use super::failures::{coded, rpc_message};
use super::one_shot::{claude_options, StartFailure};
use super::preferences::AgentRuntimeInfo;
use super::runtime::{add_login_secrets, client_options, redacted_auth_method, AcpRuntime};
use super::types::{now_ms, AgentDefinition};
use crate::app_error::AppError;

const FRESH_MS: u64 = 30 * 60 * 1000;
const STALE_MS: u64 = 24 * 60 * 60 * 1000;
const FAILURE_MS: u64 = 30 * 1000;
const FORCE_FLOOR_MS: u64 = 60 * 1000;
const PROBE_LIMIT: Duration = Duration::from_secs(45);
pub(super) const SIGN_IN: &str = "acp.models.sign_in";
pub(super) const TIMED_OUT: &str = "acp.models.timed_out";
pub(super) const STOPPED: &str = "acp.models.stopped";

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelCatalog {
    pub agent_id: String,
    pub models: Vec<ModelOption>,
    pub options: Vec<ConfigOptionView>,
    pub checked_at: Option<u64>,
    pub error: Option<String>,
}

type Probed = Result<(), String>;
type Flight = Shared<BoxFuture<'static, Probed>>;

#[derive(Default)]
struct Entry {
    failure: Option<(String, u64)>,
    flight: Option<Flight>,
}

#[derive(Default)]
pub(super) struct ModelCatalogs(Mutex<HashMap<String, Entry>>);

#[derive(Debug, PartialEq, Eq)]
enum Plan {
    Serve,
    ServeAndRefresh,
    Wait,
}

fn plan(checked_at: Option<u64>, failed_at: Option<u64>, now: u64, force: bool) -> Plan {
    let age = checked_at.map(|at| now.saturating_sub(at));
    if force {
        return if age.is_some_and(|age| age < FORCE_FLOOR_MS) {
            Plan::Serve
        } else {
            Plan::Wait
        };
    }
    if failed_at.is_some_and(|at| now.saturating_sub(at) < FAILURE_MS) {
        return Plan::Serve;
    }
    match age {
        Some(age) if age < FRESH_MS => Plan::Serve,
        Some(age) if age < STALE_MS => Plan::ServeAndRefresh,
        _ => Plan::Wait,
    }
}

fn catalog_of(
    agent_id: &str,
    info: Option<AgentRuntimeInfo>,
    error: Option<String>,
) -> ModelCatalog {
    let info = info.filter(|info| info.models_checked_at.is_some());
    ModelCatalog {
        agent_id: agent_id.to_owned(),
        models: info
            .as_ref()
            .and_then(|info| info.models.clone())
            .unwrap_or_default(),
        options: info
            .as_ref()
            .and_then(|info| info.model_options.clone())
            .unwrap_or_default(),
        checked_at: info.and_then(|info| info.models_checked_at),
        error,
    }
}

impl ModelCatalogs {
    fn failure(&self, agent_id: &str, now: u64) -> Option<(String, u64)> {
        self.0.lock().ok().and_then(|entries| {
            entries
                .get(agent_id)
                .and_then(|entry| entry.failure.clone())
                .filter(|(_, at)| now.saturating_sub(*at) < FAILURE_MS)
        })
    }
}

impl AcpRuntime {
    pub async fn refresh_models(
        self: &Arc<Self>,
        agent_id: &str,
        force: bool,
    ) -> Result<ModelCatalog, String> {
        let definition = self.definition(agent_id)?;
        let checked_at = self
            .saved_models(agent_id)
            .and_then(|info| info.models_checked_at);
        let now = now_ms();
        let failed_at = self.model_catalogs.failure(agent_id, now).map(|(_, at)| at);
        match plan(checked_at, failed_at, now, force) {
            Plan::Serve => {}
            Plan::ServeAndRefresh => drop(self.model_flight(&definition)),
            Plan::Wait => {
                let _ = self.model_flight(&definition).await;
            }
        }
        let error = self
            .model_catalogs
            .failure(agent_id, now_ms())
            .map(|(error, _)| error);
        Ok(catalog_of(agent_id, self.saved_models(agent_id), error))
    }

    fn saved_models(&self, agent_id: &str) -> Option<AgentRuntimeInfo> {
        self.store.agent_runtime(agent_id).ok().flatten()
    }

    fn model_flight(self: &Arc<Self>, definition: &AgentDefinition) -> Flight {
        let Ok(mut entries) = self.model_catalogs.0.lock() else {
            return futures_util::future::ready(Err(coded(STOPPED)))
                .boxed()
                .shared();
        };
        let entry = entries.entry(definition.id.clone()).or_default();
        if let Some(flight) = &entry.flight {
            return flight.clone();
        }
        let runtime = self.clone();
        let definition = definition.clone();
        let task = tokio::spawn(async move {
            let probed =
                match tokio::time::timeout(PROBE_LIMIT, runtime.probe_models(&definition)).await {
                    Ok(probed) => probed,
                    Err(_) => Err(coded(TIMED_OUT)),
                };
            runtime.settle_models(&definition.id, probed)
        });
        let flight = async move { task.await.unwrap_or_else(|_| Err(coded(STOPPED))) }
            .boxed()
            .shared();
        entry.flight = Some(flight.clone());
        flight
    }

    fn settle_models(
        &self,
        agent_id: &str,
        probed: Result<(AgentRuntimeInfo, SessionControls), String>,
    ) -> Probed {
        let now = now_ms();
        let outcome = match probed {
            Ok((fresh, controls)) => {
                let mut info = self.saved_models(agent_id).unwrap_or(fresh);
                info.remember_models(&controls, now);
                self.store.set_agent_runtime(agent_id, &info)
            }
            Err(error) => Err(error),
        };
        if let Ok(mut entries) = self.model_catalogs.0.lock() {
            let entry = entries.entry(agent_id.to_owned()).or_default();
            entry.flight = None;
            entry.failure = outcome.as_ref().err().map(|error| (error.clone(), now));
        }
        outcome
    }

    async fn probe_models(
        self: &Arc<Self>,
        definition: &AgentDefinition,
    ) -> Result<(AgentRuntimeInfo, SessionControls), String> {
        let running = self
            .start_transient(definition, Arc::new(NullHost))
            .await
            .map_err(|failure| match failure {
                StartFailure::Unavailable(error) | StartFailure::Failed(error) => error,
            })?;
        let redactor = Redactor::new(&[]);
        add_login_secrets(&redactor);
        let client = running.client().clone();
        let negotiated = client
            .initialize(&client_options(false, false))
            .await
            .map_err(|error| redactor.text(&error.to_string()))?;
        let mut params = json!({"cwd": running.cwd().to_string_lossy(), "mcpServers": []});
        if catalog::is_claude(definition) {
            let options = claude_options(catalog::claude_login_in_settings(definition));
            params["_meta"] = json!({"claudeCode": {"options": options}});
        }
        let opened = client
            .request("session/new", params, REQUEST_TIMEOUT)
            .await
            .map_err(|error| {
                if error.auth_required() {
                    AppError::new(SIGN_IN)
                        .param("agent", definition.name.clone())
                        .into()
                } else {
                    redactor.text(&rpc_message(&error))
                }
            })?;
        redactor.validate_metadata_ids(&opened)?;
        let mut controls = SessionControls::default();
        controls.merge(&redactor.value(&opened));
        if negotiated.capabilities.close {
            if let Some(id) = opened["sessionId"].as_str() {
                let _ = client.close_session(id).await;
            }
        }
        running.finish().await;
        let methods = negotiated
            .auth_methods
            .iter()
            .map(|method| redacted_auth_method(&redactor, method))
            .collect();
        Ok((
            AgentRuntimeInfo::from_negotiated(&negotiated, methods, now_ms()),
            controls,
        ))
    }
}

#[cfg(test)]
#[path = "tests/models_refresh.rs"]
mod tests;
