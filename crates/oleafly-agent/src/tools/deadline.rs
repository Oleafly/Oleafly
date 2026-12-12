use std::future::Future;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use tokio::sync::watch;
use tokio::time::Instant;

pub const MAX_TOOL_EXECUTION_DURATION: Duration = Duration::from_secs(5 * 60);
pub const TOOL_TIMED_OUT: &str = "the tool execution timed out";

tokio::task_local! {
    static CURRENT: ToolDeadline;
    static RUN: RunClock;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Due(Instant),
    Paused,
    Unbounded,
}

fn due_after(limit: Duration) -> Phase {
    Instant::now()
        .checked_add(limit)
        .map_or(Phase::Unbounded, Phase::Due)
}

async fn expires<T>(mut state: watch::Receiver<T>, due: impl Fn(&T) -> Option<Instant>) {
    loop {
        let Some(at) = due(&state.borrow_and_update()) else {
            if state.changed().await.is_err() {
                std::future::pending::<()>().await;
            }
            continue;
        };
        tokio::select! {
            () = tokio::time::sleep_until(at) => return,
            changed = state.changed() => {
                if changed.is_err() {
                    tokio::time::sleep_until(at).await;
                    return;
                }
            }
        }
    }
}

#[derive(Clone, Copy, Debug)]
struct Budget {
    left: Duration,
    since: Option<Instant>,
    holds: usize,
}

impl Budget {
    fn due(&self) -> Option<Instant> {
        self.since?.checked_add(self.left)
    }
}

struct Clock {
    budget: watch::Sender<Budget>,
    parent: Option<RunClock>,
}

#[derive(Clone)]
pub struct RunClock(Arc<Clock>);

impl RunClock {
    pub fn new(limit: Duration, parent: Option<RunClock>) -> Self {
        Self(Arc::new(Clock {
            budget: watch::Sender::new(Budget {
                left: limit,
                since: Some(Instant::now()),
                holds: 0,
            }),
            parent,
        }))
    }

    pub fn current() -> Option<Self> {
        RUN.try_with(Clone::clone).ok()
    }

    fn hold(&self) {
        let now = Instant::now();
        self.0.budget.send_modify(|budget| {
            if let Some(since) = budget.since.take() {
                budget.left = budget
                    .left
                    .saturating_sub(now.saturating_duration_since(since));
            }
            budget.holds += 1;
        });
        if let Some(parent) = &self.0.parent {
            parent.hold();
        }
    }

    fn release(&self) {
        let now = Instant::now();
        self.0.budget.send_modify(|budget| {
            budget.holds = budget.holds.saturating_sub(1);
            if budget.holds == 0 {
                budget.since.get_or_insert(now);
            }
        });
        if let Some(parent) = &self.0.parent {
            parent.release();
        }
    }

    pub async fn expired(&self) {
        expires(self.0.budget.subscribe(), Budget::due).await;
    }

    pub(crate) async fn run<F: Future>(&self, future: F) -> F::Output {
        RUN.scope(self.clone(), future).await
    }
}

struct Deadline {
    limit: Duration,
    phase: watch::Sender<Phase>,
    run: Option<RunClock>,
    asking: Mutex<usize>,
}

impl Drop for Deadline {
    fn drop(&mut self) {
        if *self.phase.borrow() == Phase::Paused {
            if let Some(run) = &self.run {
                run.release();
            }
        }
    }
}

#[derive(Clone)]
pub struct ToolDeadline(Arc<Deadline>);

impl ToolDeadline {
    pub fn new(limit: Duration) -> Self {
        Self(Arc::new(Deadline {
            limit,
            phase: watch::Sender::new(due_after(limit)),
            run: RunClock::current(),
            asking: Mutex::new(0),
        }))
    }

    pub fn current() -> Option<Self> {
        CURRENT.try_with(Clone::clone).ok()
    }

    pub fn pause(&self) {
        let now = Instant::now();
        let run = &self.0.run;
        self.0.phase.send_if_modified(|phase| match *phase {
            Phase::Due(at) if at > now => {
                *phase = Phase::Paused;
                if let Some(run) = run {
                    run.hold();
                }
                true
            }
            _ => false,
        });
    }

    pub fn start(&self) {
        let due = due_after(self.0.limit);
        let run = &self.0.run;
        self.0.phase.send_if_modified(|phase| {
            if *phase != Phase::Paused {
                return false;
            }
            *phase = due;
            if let Some(run) = run {
                run.release();
            }
            true
        });
    }

    fn ask(&self) {
        let mut asking = self.0.asking.lock().unwrap_or_else(PoisonError::into_inner);
        if *asking == 0 {
            self.pause();
        }
        *asking += 1;
    }

    fn answered(&self) {
        let mut asking = self.0.asking.lock().unwrap_or_else(PoisonError::into_inner);
        *asking = asking.saturating_sub(1);
        if *asking == 0 {
            self.start();
        }
    }

    pub fn has_expired(&self) -> bool {
        matches!(*self.0.phase.borrow(), Phase::Due(at) if at <= Instant::now())
    }

    pub async fn expired(&self) {
        expires(self.0.phase.subscribe(), |phase| match phase {
            Phase::Due(at) => Some(*at),
            Phase::Paused | Phase::Unbounded => None,
        })
        .await;
    }

    pub async fn run<F: Future>(self, make: impl FnOnce() -> F) -> F::Output {
        let future = CURRENT.sync_scope(self.clone(), make);
        CURRENT.scope(self, future).await
    }
}

#[must_use]
pub struct AwaitingApproval {
    deadline: Option<ToolDeadline>,
    run: Option<RunClock>,
}

impl AwaitingApproval {
    pub fn new(run: Option<RunClock>) -> Self {
        let deadline = ToolDeadline::current();
        if let Some(deadline) = &deadline {
            deadline.ask();
        }
        if let Some(run) = &run {
            run.hold();
        }
        Self { deadline, run }
    }
}

impl Drop for AwaitingApproval {
    fn drop(&mut self) {
        if let Some(deadline) = &self.deadline {
            deadline.answered();
        }
        if let Some(run) = &self.run {
            run.release();
        }
    }
}

pub async fn awaiting_approval<F: Future>(approval: F) -> F::Output {
    let _waiting = AwaitingApproval::new(None);
    approval.await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn phase(deadline: &ToolDeadline) -> Phase {
        *deadline.0.phase.borrow()
    }

    fn paused(limit: Duration) -> ToolDeadline {
        ToolDeadline(Arc::new(Deadline {
            limit,
            phase: watch::Sender::new(Phase::Paused),
            run: None,
            asking: Mutex::new(0),
        }))
    }

    fn budget(clock: &RunClock) -> Budget {
        *clock.0.budget.borrow()
    }

    fn holds(clock: &RunClock) -> usize {
        budget(clock).holds
    }

    #[test]
    fn a_new_deadline_runs_from_the_moment_it_is_made() {
        let before = Instant::now();
        let deadline = ToolDeadline::new(Duration::from_secs(60));
        let Phase::Due(at) = phase(&deadline) else {
            panic!("a new deadline must be running");
        };
        assert!(at >= before + Duration::from_secs(60));
        assert!(!deadline.has_expired());
    }

    #[test]
    fn starting_a_deadline_that_never_paused_changes_nothing() {
        let deadline = ToolDeadline::new(Duration::from_secs(60));
        let running = phase(&deadline);
        deadline.start();
        assert_eq!(phase(&deadline), running);
    }

    #[test]
    fn starting_after_a_pause_gives_the_whole_limit_again() {
        let deadline = ToolDeadline::new(Duration::from_secs(60));
        deadline.pause();
        assert_eq!(phase(&deadline), Phase::Paused);
        std::thread::sleep(Duration::from_millis(20));
        let before = Instant::now();
        deadline.start();
        let Phase::Due(at) = phase(&deadline) else {
            panic!("a started deadline must be running");
        };
        assert!(at >= before + Duration::from_secs(60));
        deadline.start();
        assert_eq!(phase(&deadline), Phase::Due(at));
    }

    #[test]
    fn a_deadline_that_already_passed_cannot_be_paused() {
        let deadline = ToolDeadline::new(Duration::ZERO);
        deadline.pause();
        assert!(deadline.has_expired());
        assert_ne!(phase(&deadline), Phase::Paused);
    }

    #[test]
    fn a_limit_past_the_clock_never_expires_and_never_pauses() {
        let deadline = ToolDeadline::new(Duration::MAX);
        assert_eq!(phase(&deadline), Phase::Unbounded);
        deadline.pause();
        deadline.start();
        assert_eq!(phase(&deadline), Phase::Unbounded);
        assert!(!deadline.has_expired());
    }

    #[tokio::test]
    async fn a_paused_deadline_does_not_expire() {
        let deadline = paused(Duration::from_millis(10));
        let waited = tokio::time::timeout(Duration::from_millis(80), deadline.expired()).await;
        assert!(waited.is_err(), "a paused deadline expired");
        assert!(!deadline.has_expired());
    }

    #[tokio::test]
    async fn a_started_deadline_expires_a_whole_limit_after_the_start() {
        let limit = Duration::from_millis(40);
        let deadline = paused(limit);
        tokio::time::sleep(limit * 2).await;
        let started = Instant::now();
        deadline.start();
        deadline.expired().await;
        assert!(started.elapsed() >= limit);
        assert!(deadline.has_expired());
    }

    #[tokio::test]
    async fn the_running_tool_sees_its_own_deadline() {
        let deadline = ToolDeadline::new(Duration::from_secs(60));
        assert!(ToolDeadline::current().is_none());
        let seen = deadline
            .clone()
            .run(|| async { ToolDeadline::current().map(|current| phase(&current)) })
            .await;
        assert_eq!(seen, Some(phase(&deadline)));
    }

    #[tokio::test]
    async fn an_approval_pauses_the_deadline_until_it_is_answered() {
        let deadline = ToolDeadline::new(Duration::from_secs(60));
        let paused_while_asking = deadline
            .clone()
            .run(|| async {
                awaiting_approval(async {
                    ToolDeadline::current().map(|current| phase(&current) == Phase::Paused)
                })
                .await
            })
            .await;
        assert_eq!(paused_while_asking, Some(true));
        assert!(matches!(phase(&deadline), Phase::Due(_)));
    }

    #[tokio::test]
    async fn an_approval_outside_a_tool_call_just_waits() {
        assert_eq!(awaiting_approval(async { 7 }).await, 7);
    }

    #[tokio::test]
    async fn a_paused_tool_holds_its_run_clock_until_it_starts_or_goes_away() {
        let clock = RunClock::new(Duration::from_secs(60), None);
        let (first, second) = clock
            .run(async {
                (
                    ToolDeadline::new(Duration::from_secs(60)),
                    ToolDeadline::new(Duration::from_secs(60)),
                )
            })
            .await;
        first.pause();
        first.pause();
        second.pause();
        assert_eq!(holds(&clock), 2);
        assert!(budget(&clock).since.is_none());
        first.start();
        assert_eq!(holds(&clock), 1);
        let copy = second.clone();
        drop(second);
        assert_eq!(holds(&clock), 1);
        drop(copy);
        assert_eq!(holds(&clock), 0);
        assert!(budget(&clock).since.is_some());
        drop(first);
        assert_eq!(holds(&clock), 0);
    }

    #[tokio::test]
    async fn a_held_run_clock_does_not_run_out() {
        let limit = Duration::from_millis(40);
        let clock = RunClock::new(limit, None);
        clock.hold();
        tokio::time::sleep(limit * 2).await;
        let waited = tokio::time::timeout(limit, clock.expired()).await;
        assert!(waited.is_err(), "a held run clock ran out");
        assert!(budget(&clock).left > Duration::ZERO);
        let released = Instant::now();
        clock.release();
        clock.expired().await;
        assert!(released.elapsed() < limit * 10);
    }

    #[tokio::test]
    async fn a_run_clock_counts_only_the_time_nobody_waits_for_an_answer() {
        let clock = RunClock::new(Duration::from_secs(60), None);
        tokio::time::sleep(Duration::from_millis(30)).await;
        clock.hold();
        let left = budget(&clock).left;
        assert!(left <= Duration::from_secs(60) - Duration::from_millis(30));
        tokio::time::sleep(Duration::from_millis(30)).await;
        clock.release();
        assert_eq!(budget(&clock).left, left);
    }

    #[tokio::test]
    async fn a_child_run_waiting_for_an_answer_holds_its_parent_clock() {
        let cap = Duration::from_millis(80);
        let parent = RunClock::new(cap, None);
        let handed = parent.run(async { RunClock::current() }).await;
        let (paused_tx, paused_rx) = tokio::sync::oneshot::channel();
        let (answer_tx, answer_rx) = tokio::sync::oneshot::channel::<()>();
        let child = tokio::spawn(async move {
            let clock = RunClock::new(Duration::from_secs(60), handed);
            let deadline = clock
                .run(async { ToolDeadline::new(Duration::from_secs(60)) })
                .await;
            deadline.pause();
            paused_tx.send(budget(&clock).holds).unwrap();
            answer_rx.await.unwrap();
            deadline.start();
            budget(&clock).holds
        });
        assert_eq!(paused_rx.await.unwrap(), 1);
        let waited = tokio::time::timeout(cap * 3, parent.expired()).await;
        assert!(waited.is_err(), "the parent ran out while its child waited");
        assert_eq!(holds(&parent), 1);
        assert!(budget(&parent).left > Duration::ZERO);
        answer_tx.send(()).unwrap();
        assert_eq!(child.await.unwrap(), 0);
        assert_eq!(holds(&parent), 0);
        tokio::time::timeout(cap * 10, parent.expired())
            .await
            .expect("the parent cap counts again once the wait ends");
    }

    #[tokio::test]
    async fn each_answer_wait_holds_the_run_clock_until_it_is_dropped() {
        let clock = RunClock::new(Duration::from_secs(60), None);
        let first = AwaitingApproval::new(Some(clock.clone()));
        let second = AwaitingApproval::new(Some(clock.clone()));
        assert_eq!(holds(&clock), 2);
        let left = budget(&clock).left;
        tokio::time::sleep(Duration::from_millis(20)).await;
        drop(first);
        assert_eq!(holds(&clock), 1);
        assert!(budget(&clock).since.is_none());
        drop(second);
        assert_eq!(holds(&clock), 0);
        assert_eq!(budget(&clock).left, left);
        assert!(budget(&clock).since.is_some());
    }

    #[tokio::test]
    async fn overlapping_answer_waits_keep_the_tool_paused_until_the_last_is_answered() {
        let clock = RunClock::new(Duration::from_secs(60), None);
        let deadline = clock
            .run(async { ToolDeadline::new(Duration::from_secs(60)) })
            .await;
        let (first, second) = deadline
            .clone()
            .run(|| async { (AwaitingApproval::new(None), AwaitingApproval::new(None)) })
            .await;
        assert_eq!(phase(&deadline), Phase::Paused);
        assert_eq!(holds(&clock), 1);
        drop(first);
        assert_eq!(phase(&deadline), Phase::Paused);
        assert_eq!(holds(&clock), 1);
        drop(second);
        assert!(matches!(phase(&deadline), Phase::Due(_)));
        assert_eq!(holds(&clock), 0);
    }

    #[tokio::test]
    async fn an_abandoned_approval_gives_the_tool_and_its_run_their_clocks_back() {
        let clock = RunClock::new(Duration::from_secs(60), None);
        let deadline = clock
            .run(async { ToolDeadline::new(Duration::from_secs(60)) })
            .await;
        let asked = deadline
            .clone()
            .run(|| {
                tokio::time::timeout(
                    Duration::from_millis(10),
                    awaiting_approval(std::future::pending::<()>()),
                )
            })
            .await;
        assert!(asked.is_err());
        assert!(matches!(phase(&deadline), Phase::Due(_)));
        assert_eq!(holds(&clock), 0);
    }
}
