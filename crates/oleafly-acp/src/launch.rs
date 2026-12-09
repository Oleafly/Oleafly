use std::ffi::{OsStr, OsString};
use std::process::Command;

pub const PARENT_SESSION_ENV: &[&str] = &[
    "CLAUDECODE",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_HOST_SESSION_ID",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_CHILD_NOTES_DIR",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_LAUNCHED_BY_SESSION_IDS",
    "CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS",
    "CLAUDE_CODE_STARTER_MAY_HOLD_CONNECTOR_FILE",
    "CLAUDE_CODE_STARTER_SAVES_NOTHING",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_CODE_DESKTOP_APP_VERSION",
    "CLAUDE_CODE_ACCOUNT_UUID",
    "CLAUDE_CODE_ORGANIZATION_UUID",
    "CLAUDE_CODE_USER_EMAIL",
    "CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH",
    "CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH",
    "CLAUDE_CODE_HOST_AUTH_ENV_VAR",
    "CLAUDE_CODE_HOST_AUTH_ASK_AT_START",
    "CLAUDE_CODE_HOST_CREDS_FILE",
    "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
    "CLAUDE_EFFORT",
    "CLAUDE_PID",
    "CLAUDE_AGENT_SDK_VERSION",
    "CLAUDE_AGENT_SDK_MCP_NO_PREFIX",
    "CODEX_THREAD_ID",
    "ELECTRON_RUN_AS_NODE",
];

pub fn forget_parent_session(command: &mut Command) {
    let chosen: Vec<OsString> = command
        .get_envs()
        .filter_map(|(name, value)| value.map(|_| name.to_owned()))
        .collect();
    for name in PARENT_SESSION_ENV {
        if !chosen.iter().any(|set| same_name(set, name)) {
            command.env_remove(name);
        }
    }
}

fn same_name(left: &OsStr, right: &str) -> bool {
    if cfg!(windows) {
        left.eq_ignore_ascii_case(right)
    } else {
        left == right
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn envs(command: &Command) -> Vec<(String, Option<String>)> {
        command
            .get_envs()
            .map(|(name, value)| {
                (
                    name.to_string_lossy().into_owned(),
                    value.map(|value| value.to_string_lossy().into_owned()),
                )
            })
            .collect()
    }

    #[test]
    fn every_parent_session_variable_is_removed_and_other_settings_stay() {
        let mut command = Command::new("agent");
        command.env("CLAUDE_CODE_EXECUTABLE", "/usr/local/bin/claude");
        forget_parent_session(&mut command);
        let envs = envs(&command);
        for name in PARENT_SESSION_ENV {
            assert!(envs.contains(&(name.to_string(), None)), "{name}");
        }
        assert!(envs.contains(&(
            "CLAUDE_CODE_EXECUTABLE".into(),
            Some("/usr/local/bin/claude".into())
        )));
    }

    #[test]
    fn a_value_set_on_purpose_is_kept() {
        let mut command = Command::new("agent");
        command.env("ELECTRON_RUN_AS_NODE", "1");
        forget_parent_session(&mut command);
        let envs = envs(&command);
        assert!(envs.contains(&("ELECTRON_RUN_AS_NODE".into(), Some("1".into()))));
        assert!(envs.contains(&("CLAUDECODE".into(), None)));
    }
}
