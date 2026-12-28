use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::AtomicU64;
use tauri::async_runtime::Mutex;

pub struct AppState {
    pub compile_lock: Mutex<()>,
    pub figure_compile_lock: Mutex<()>,
    pub pandoc_install_lock: Mutex<()>,
    pub compile_ticket: AtomicU64,
    pub compile_output_revision: AtomicU64,
    pub project_state_revision: AtomicU64,
    pub latest_compile: Mutex<HashMap<String, u64>>,
    pub reveal_allowlist: Mutex<VecDeque<PathBuf>>,
    pub table_import_allowlist: Mutex<VecDeque<PathBuf>>,
    pub compile_cancel: CompileCancel,
    pub figure_cancel: CompileCancel,
}

#[derive(Clone, Default)]
pub struct CompileCancel {
    state: std::sync::Arc<std::sync::Mutex<CompileCancelState>>,
}

#[derive(Default)]
struct CompileCancelState {
    active_scopes: usize,
    requested: bool,
    pid: Option<u32>,
    publication_cutoff_crossed: bool,
    owner: Option<String>,
}

pub struct CompileClaim<'a> {
    cancel: &'a CompileCancel,
}

impl Drop for CompileClaim<'_> {
    fn drop(&mut self) {
        let _ = self.cancel.detach();
    }
}

impl CompileCancel {
    fn state(&self) -> std::sync::MutexGuard<'_, CompileCancelState> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn begin(&self) {
        self.enter(None);
    }

    pub fn claim(&self, project_id: &str) -> CompileClaim<'_> {
        self.enter(Some(project_id));
        CompileClaim { cancel: self }
    }

    fn enter(&self, owner: Option<&str>) {
        let mut state = self.state();
        if state.active_scopes == 0 {
            *state = CompileCancelState::default();
        }
        if let Some(owner) = owner {
            state.owner = Some(owner.to_owned());
        }
        state.active_scopes = state.active_scopes.saturating_add(1);
    }

    pub fn request(&self) -> Option<u32> {
        self.request_for(None)
    }

    pub fn request_for(&self, project_id: Option<&str>) -> Option<u32> {
        let mut state = self.state();
        if state.active_scopes == 0 || state.publication_cutoff_crossed {
            return None;
        }
        if project_id.is_some_and(|project_id| state.owner.as_deref() != Some(project_id)) {
            return None;
        }
        state.requested = true;
        state.pid
    }

    pub fn attach(&self, pid: u32) -> bool {
        let mut state = self.state();
        if state.active_scopes == 0 || state.publication_cutoff_crossed {
            return false;
        }
        state.pid = Some(pid);
        !state.requested
    }

    pub fn unregister(&self, pid: u32) {
        let mut state = self.state();
        if state.pid == Some(pid) {
            state.pid = None;
        }
    }

    pub fn is_requested(&self) -> bool {
        let state = self.state();
        state.active_scopes > 0 && state.requested && !state.publication_cutoff_crossed
    }

    /// Runs `work`, and gives up on it when the user stops the compile.
    pub async fn unless_requested<T>(
        &self,
        work: impl std::future::Future<Output = T>,
    ) -> Option<T> {
        const LOOK_EVERY: std::time::Duration = std::time::Duration::from_millis(100);
        tokio::pin!(work);
        loop {
            if self.is_requested() {
                return None;
            }
            tokio::select! {
                done = &mut work => return Some(done),
                _ = tokio::time::sleep(LOOK_EVERY) => {}
            }
        }
    }

    pub fn detach(&self) -> bool {
        let mut state = self.state();
        if state.active_scopes == 0 {
            return false;
        }
        let requested = state.requested && !state.publication_cutoff_crossed;
        state.pid = None;
        state.active_scopes -= 1;
        if state.active_scopes == 0 {
            *state = CompileCancelState::default();
        }
        requested
    }
}

impl oleafly_history::PublicationGate for CompileCancel {
    fn is_cancelled(&self) -> bool {
        self.is_requested()
    }

    fn commit_visibility(
        &self,
        commit: &mut dyn FnMut() -> oleafly_history::Result<()>,
    ) -> oleafly_history::Result<bool> {
        let mut state = self.state();
        if state.active_scopes > 0 && state.requested {
            return Ok(false);
        }

        commit()?;
        state.publication_cutoff_crossed = true;
        Ok(true)
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            compile_lock: Mutex::new(()),
            figure_compile_lock: Mutex::new(()),
            pandoc_install_lock: Mutex::new(()),
            compile_ticket: AtomicU64::new(0),
            compile_output_revision: AtomicU64::new(0),
            project_state_revision: AtomicU64::new(0),
            latest_compile: Mutex::new(HashMap::new()),
            reveal_allowlist: Mutex::new(VecDeque::new()),
            table_import_allowlist: Mutex::new(VecDeque::new()),
            compile_cancel: CompileCancel::default(),
            figure_cancel: CompileCancel::default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use oleafly_history::{HistoryError, PublicationGate};

    use super::CompileCancel;

    #[test]
    fn only_the_project_that_owns_a_compile_can_stop_it() {
        let cancel = CompileCancel::default();
        let claim = cancel.claim("a");
        cancel.begin();
        assert!(cancel.attach(42));

        assert_eq!(cancel.request_for(Some("b")), None);
        assert!(!cancel.is_requested());
        assert_eq!(cancel.request_for(Some("a")), Some(42));
        assert!(cancel.is_requested());

        assert!(cancel.detach());
        drop(claim);
        assert_eq!(cancel.request_for(Some("a")), None);
    }

    #[test]
    fn a_stop_for_another_project_before_the_process_starts_is_not_kept() {
        let cancel = CompileCancel::default();
        let _claim = cancel.claim("a");
        assert_eq!(cancel.request_for(Some("b")), None);
        assert!(cancel.attach(7), "a stop meant for b must not stop a");
    }

    #[test]
    fn a_new_compile_does_not_inherit_the_previous_owner() {
        let cancel = CompileCancel::default();
        drop(cancel.claim("a"));
        let _claim = cancel.claim("b");
        assert_eq!(cancel.request_for(Some("a")), None);
        assert!(!cancel.is_requested());
        assert_eq!(cancel.request_for(Some("b")), None);
        assert!(cancel.is_requested());
    }

    #[test]
    fn a_stop_without_a_project_reaches_any_compile() {
        let cancel = CompileCancel::default();
        let _claim = cancel.claim("a");
        assert!(cancel.attach(9));
        assert_eq!(cancel.request(), Some(9));
    }

    #[test]
    fn failed_visibility_callback_keeps_the_stop_lane_open() {
        let cancel = CompileCancel::default();
        cancel.begin();
        let mut fail = || {
            Err(HistoryError::Io(std::io::Error::other(
                "injected visibility failure",
            )))
        };

        assert!(cancel.commit_visibility(&mut fail).is_err());
        assert_eq!(cancel.request(), None);
        assert!(
            cancel.detach(),
            "a failed visibility operation must not suppress a later stop"
        );
    }
}
