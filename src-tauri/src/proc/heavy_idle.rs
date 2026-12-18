use std::sync::Arc;
use std::time::Duration;

const HEAVY_MEMORY_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Clone)]
pub(crate) struct HeavyIdle {
    pub(crate) after: Duration,
    pub(crate) memory: Arc<dyn Fn(u32) -> Option<u64> + Send + Sync>,
}

impl Default for HeavyIdle {
    fn default() -> Self {
        Self {
            after: Duration::from_secs(2 * 60),
            memory: Arc::new(super::process_memory),
        }
    }
}

impl std::fmt::Debug for HeavyIdle {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("HeavyIdle")
            .field("after", &self.after)
            .finish_non_exhaustive()
    }
}

impl HeavyIdle {
    pub(crate) fn measure(&self, pid: u32) -> u64 {
        (self.memory)(pid).unwrap_or(0)
    }

    pub(crate) fn quiet_time(&self, idle: Duration, memory: u64) -> Duration {
        if memory >= HEAVY_MEMORY_BYTES {
            self.after.min(idle)
        } else {
            idle
        }
    }

    pub(crate) fn let_go_after(&self, pid: u32) -> Option<Duration> {
        (self.measure(pid) >= HEAVY_MEMORY_BYTES).then_some(self.after)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_process_holding_a_lot_of_memory_is_let_go_after_a_shorter_quiet_time() {
        let heavy = HeavyIdle {
            after: Duration::from_secs(120),
            memory: Arc::new(|pid| (pid == 7).then_some(HEAVY_MEMORY_BYTES)),
        };
        let idle = Duration::from_secs(1800);
        assert_eq!(heavy.quiet_time(idle, heavy.measure(1)), idle);
        assert_eq!(heavy.quiet_time(idle, HEAVY_MEMORY_BYTES - 1), idle);
        assert_eq!(
            heavy.quiet_time(idle, heavy.measure(7)),
            Duration::from_secs(120)
        );
        assert_eq!(
            heavy.quiet_time(Duration::from_secs(30), u64::MAX),
            Duration::from_secs(30)
        );
        assert_eq!(heavy.let_go_after(1), None);
        assert_eq!(heavy.let_go_after(7), Some(Duration::from_secs(120)));
    }
}
