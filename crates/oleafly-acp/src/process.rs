use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

pub use oleafly_sandbox::process::{
    contain_process_tree, isolate_process_tree_at, ProcessPriority,
};

use oleafly_core::encoding::{console_code_page, decode_lines};

use crate::limits::MAX_STDERR_TAIL;

const MAX_TAIL_LINES: usize = 20;
const MAX_TAIL_CHARS: usize = 1000;

#[derive(Clone, Default)]
pub(crate) struct StderrTail(Arc<Mutex<VecDeque<u8>>>);

impl StderrTail {
    pub(crate) fn push(&self, bytes: &[u8]) {
        if let Ok(mut tail) = self.0.lock() {
            tail.extend(bytes);
            while tail.len() > MAX_STDERR_TAIL {
                tail.pop_front();
            }
        }
    }

    pub(crate) fn text(&self) -> String {
        let bytes: Vec<u8> = self
            .0
            .lock()
            .map(|value| value.iter().copied().collect())
            .unwrap_or_default();
        let text = decode_lines(&bytes, console_code_page());
        let lines: Vec<&str> = text
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && !is_runtime_warning(line))
            .collect();
        let joined: Vec<char> = lines[lines.len().saturating_sub(MAX_TAIL_LINES)..]
            .join(" ")
            .chars()
            .filter(|value| !value.is_control() && *value != '\u{fffd}')
            .collect();
        joined[joined.len().saturating_sub(MAX_TAIL_CHARS)..]
            .iter()
            .collect::<String>()
            .trim()
            .to_owned()
    }
}

fn is_runtime_warning(line: &str) -> bool {
    (line.starts_with("(node:") && line.contains("Warning"))
        || (line.starts_with("(Use `") && line.contains("--trace-"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tail_keeps_the_last_lines_without_control_characters() {
        let tail = StderrTail::default();
        for index in 0..2_000 {
            tail.push(format!("\u{7}noise {index}\n").as_bytes());
        }
        let text = tail.text();
        assert!(text.len() <= MAX_TAIL_CHARS);
        assert!(!text.contains('\u{7}'));
        assert!(text.ends_with("noise 1999"));
    }

    #[test]
    fn a_long_traceback_keeps_its_closing_error_line() {
        let tail = StderrTail::default();
        tail.push(b"Traceback (most recent call last):\n");
        for frame in 0..15 {
            tail.push(format!("  File \"agent/module_{frame}.py\", line {frame}, in run_step_{frame}_with_a_long_name\n").as_bytes());
        }
        tail.push(b"ValueError: the model name is not valid\n");
        let text = tail.text();
        assert!(text.chars().count() <= MAX_TAIL_CHARS);
        assert!(
            text.ends_with("ValueError: the model name is not valid"),
            "{text}"
        );
    }

    #[test]
    fn node_warnings_do_not_crowd_out_the_real_error() {
        let tail = StderrTail::default();
        tail.push(
            b"(node:4242) [DEP0040] DeprecationWarning: The `punycode` module is deprecated.\n",
        );
        tail.push(b"(Use `node --trace-deprecation ...` to show where the warning was created)\n");
        tail.push(
            b"(node:98654) [DEP0180] DeprecationWarning: fs.Stats constructor is deprecated.\n",
        );
        tail.push(b"(Use `DeepSeek Harness --trace-deprecation ...` to show where the warning was created)\n");
        tail.push(
            b"(node:4242) ExperimentalWarning: CommonJS module /x/y.js is loading ES Module\n",
        );
        tail.push(b"Error: connect ETIMEDOUT 104.18.0.1:443\n");
        assert_eq!(tail.text(), "Error: connect ETIMEDOUT 104.18.0.1:443");
    }
}
