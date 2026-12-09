use std::collections::BTreeMap;
use std::sync::{Condvar, Mutex, MutexGuard, Once, PoisonError};
use std::time::{Duration, Instant};

pub(crate) const INPUT_CHECK: Duration = Duration::from_millis(150);
pub(crate) const OUTPUT_CHECK: Duration = Duration::from_millis(500);
pub(crate) const BUSY_CHECK: Duration = Duration::from_secs(2);

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Activity {
    pub busy: bool,
    pub program: Option<String>,
}

static DUE: Mutex<BTreeMap<String, Instant>> = Mutex::new(BTreeMap::new());
static WAKE: Condvar = Condvar::new();
static STARTED: Once = Once::new();

fn due() -> MutexGuard<'static, BTreeMap<String, Instant>> {
    DUE.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) fn schedule(id: &str, delay: Duration) {
    plan(id, delay, true);
}

pub(crate) fn schedule_unless_pending(id: &str, delay: Duration) {
    plan(id, delay, false);
}

pub(crate) fn forget(id: &str) {
    due().remove(id);
}

fn plan(id: &str, delay: Duration, sooner: bool) {
    STARTED.call_once(|| {
        let _ = std::thread::Builder::new()
            .name("oleafly-terminal-activity".into())
            .spawn(run);
    });
    let at = Instant::now() + delay;
    let mut due = due();
    match due.get_mut(id) {
        Some(existing) if sooner && at < *existing => *existing = at,
        Some(_) => return,
        None => {
            due.insert(id.to_string(), at);
        }
    }
    WAKE.notify_one();
}

fn next_ready() -> Vec<String> {
    let mut due = due();
    loop {
        let now = Instant::now();
        match due.values().min().copied() {
            None => due = WAKE.wait(due).unwrap_or_else(PoisonError::into_inner),
            Some(at) if at > now => {
                due = WAKE
                    .wait_timeout(due, at - now)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0;
            }
            Some(_) => break,
        }
    }
    let now = Instant::now();
    let ready: Vec<String> = due
        .iter()
        .filter(|(_, at)| **at <= now)
        .map(|(id, _)| id.clone())
        .collect();
    for id in &ready {
        due.remove(id);
    }
    ready
}

fn run() {
    loop {
        for id in next_ready() {
            super::check_activity(&id);
        }
    }
}

const INTERPRETERS: &[&str] = &["node", "nodejs", "bun", "deno", "python", "ruby", "perl"];
const RUNNERS: &[&str] = &["bun", "deno"];
const RUNNER_COMMANDS: &[&str] = &["run", "x", "exec"];
const VALUE_OPTIONS: &[&str] = &[
    "-r",
    "--require",
    "--import",
    "--loader",
    "--experimental-loader",
    "-W",
    "-X",
];

fn interpreter(name: &str) -> Option<String> {
    let lower = name.to_ascii_lowercase();
    let stem = lower.trim_end_matches(|ch: char| ch.is_ascii_digit() || ch == '.');
    INTERPRETERS.contains(&stem).then(|| stem.to_string())
}

fn file_name(path: &str) -> &str {
    path.rsplit(['\\', '/']).next().unwrap_or(path)
}

fn script_name(interpreter: &str, args: &[String]) -> Option<String> {
    let runner = RUNNERS.contains(&interpreter);
    let mut rest = args.iter().skip(1);
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "-m" => return rest.next().cloned(),
            "-c" | "-e" | "--eval" | "-p" | "--print" => return None,
            option if VALUE_OPTIONS.contains(&option) => {
                rest.next();
            }
            option if option.starts_with('-') => {}
            command if runner && RUNNER_COMMANDS.contains(&command) => {}
            script => {
                let name = file_name(script);
                return (!name.is_empty()).then(|| name.to_string());
            }
        }
    }
    None
}

#[cfg_attr(not(unix), allow(dead_code))]
pub(crate) fn program_label(name: &str, args: impl FnOnce() -> Option<Vec<String>>) -> String {
    let label = super::jobs::display_process_name(name);
    let Some(interpreter) = interpreter(&label) else {
        return label;
    };
    args()
        .and_then(|args| script_name(&interpreter, &args))
        .unwrap_or(label)
}

#[cfg(target_os = "linux")]
pub(crate) fn process_args(pid: i32) -> Option<Vec<String>> {
    let line = std::fs::read(format!("/proc/{pid}/cmdline")).ok()?;
    Some(
        line.split(|byte| *byte == 0)
            .filter(|arg| !arg.is_empty())
            .map(|arg| String::from_utf8_lossy(arg).into_owned())
            .collect(),
    )
}

#[cfg(target_os = "macos")]
pub(crate) fn process_args(pid: i32) -> Option<Vec<String>> {
    let mut name = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid];
    let mut size: libc::size_t = 0;
    // SAFETY: a null output buffer asks sysctl only for the size it needs; `name` holds the three
    // entries the call is told about.
    let sized = unsafe {
        libc::sysctl(
            name.as_mut_ptr(),
            3,
            std::ptr::null_mut(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    if sized != 0 || size == 0 {
        return None;
    }
    let mut buffer = vec![0u8; size];
    // SAFETY: `buffer` holds `size` writable bytes; sysctl writes at most that many and stores the
    // count it wrote back in `size`.
    let read = unsafe {
        libc::sysctl(
            name.as_mut_ptr(),
            3,
            buffer.as_mut_ptr().cast(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    if read != 0 {
        return None;
    }
    buffer.truncate(size);
    parse_procargs(&buffer)
}

#[cfg(all(unix, not(any(target_os = "linux", target_os = "macos"))))]
pub(crate) fn process_args(_pid: i32) -> Option<Vec<String>> {
    None
}

#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn parse_procargs(buffer: &[u8]) -> Option<Vec<String>> {
    let count = i32::from_ne_bytes(buffer.get(..4)?.try_into().ok()?);
    let count = usize::try_from(count).ok()?;
    let rest = buffer.get(4..)?;
    let executable_end = rest.iter().position(|byte| *byte == 0)?;
    let rest = &rest[executable_end..];
    let start = rest.iter().position(|byte| *byte != 0)?;
    Some(
        rest[start..]
            .split(|byte| *byte == 0)
            .take(count)
            .map(|arg| String::from_utf8_lossy(arg).into_owned())
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Option<Vec<String>> {
        Some(list.iter().map(|arg| (*arg).to_string()).collect())
    }

    #[test]
    fn interpreters_are_named_after_their_script() {
        assert_eq!(
            program_label("node", || args(&[
                "node",
                "/usr/local/bin/claude",
                "--resume"
            ])),
            "claude"
        );
        assert_eq!(
            program_label("python3.12", || args(&["python3", "-u", "train.py"])),
            "train.py"
        );
        assert_eq!(
            program_label("Python", || args(&["python", "-m", "http.server", "8000"])),
            "http.server"
        );
        assert_eq!(
            program_label("node", || args(&[
                "node",
                "-r",
                "ts-node/register",
                "app.ts"
            ])),
            "app.ts"
        );
        assert_eq!(
            program_label("deno", || args(&[
                "deno",
                "run",
                "--allow-net",
                "server.ts"
            ])),
            "server.ts"
        );
        assert_eq!(program_label("bun", || args(&["bun", "x", "vite"])), "vite");
        assert_eq!(
            program_label("ruby", || args(&["ruby", r"C:\tools\build.rb"])),
            "build.rb"
        );
    }

    #[test]
    fn other_programs_and_unreadable_arguments_keep_the_process_name() {
        assert_eq!(
            program_label("vim", || panic!("arguments read for vim")),
            "vim"
        );
        assert_eq!(program_label("/usr/bin/top", || None), "top");
        assert_eq!(program_label("node", || None), "node");
        assert_eq!(program_label("node", || args(&["node"])), "node");
        assert_eq!(
            program_label("python3", || args(&["python3", "-c", "print(1)"])),
            "python3"
        );
    }

    #[test]
    fn kernel_argument_blocks_are_parsed() {
        let mut block = 2i32.to_ne_bytes().to_vec();
        block.extend_from_slice(
            b"/usr/local/bin/node\0\0\0\0node\0/usr/local/bin/claude\0HOME=/x\0",
        );
        assert_eq!(
            parse_procargs(&block),
            args(&["node", "/usr/local/bin/claude"])
        );
        assert_eq!(parse_procargs(&[1, 0]), None);
    }

    #[cfg(any(target_os = "linux", target_os = "macos"))]
    #[test]
    fn this_process_reports_its_own_arguments() {
        let own = process_args(std::process::id() as i32).expect("own arguments");
        assert!(!own.is_empty());
        assert!(own[0].contains(file_name(&std::env::args().next().unwrap())));
    }

    #[test]
    fn a_session_is_scheduled_once_at_the_earliest_time() {
        let id = "activity-plan-test";
        forget(id);
        {
            let mut due = due();
            due.insert(id.to_string(), Instant::now() + Duration::from_secs(60));
        }
        schedule_unless_pending(id, Duration::from_secs(1));
        let later = due().get(id).copied().unwrap();
        assert!(later > Instant::now() + Duration::from_secs(30));
        schedule(id, Duration::from_secs(30));
        let sooner = due().get(id).copied().unwrap();
        assert!(sooner < later);
        forget(id);
        assert!(!due().contains_key(id));
    }
}
