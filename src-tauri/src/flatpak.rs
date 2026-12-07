use std::sync::OnceLock;

use oleafly_cli::daemon::login_item::LoginItemState;

const INFO_FILE: &str = "/.flatpak-info";
const MAX_APP_ID_LEN: usize = 255;

pub(crate) fn app_id() -> Option<&'static str> {
    static APP_ID: OnceLock<Option<String>> = OnceLock::new();
    APP_ID
        .get_or_init(|| {
            if !cfg!(target_os = "linux") {
                return None;
            }
            std::fs::read_to_string(INFO_FILE)
                .ok()
                .and_then(|info| app_id_in(&info))
        })
        .as_deref()
}

pub(crate) fn app_id_in(info: &str) -> Option<String> {
    let mut in_application = false;
    for line in info.lines().map(str::trim) {
        if line.starts_with('[') {
            in_application = line == "[Application]";
            continue;
        }
        if !in_application {
            continue;
        }
        if let Some(("name", value)) = line
            .split_once('=')
            .map(|(key, value)| (key.trim(), value.trim()))
        {
            return valid_app_id(value).then(|| value.to_string());
        }
    }
    None
}

fn valid_app_id(id: &str) -> bool {
    let mut parts = 0;
    let well_formed = id.split('.').all(|part| {
        parts += 1;
        part.chars()
            .next()
            .is_some_and(|first| !first.is_ascii_digit())
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    });
    well_formed && parts >= 3 && id.len() <= MAX_APP_ID_LEN
}

#[cfg(unix)]
pub(crate) fn cli_command(app_id: &str) -> String {
    format!("flatpak run --command=oleafly-cli {app_id}")
}

pub(crate) fn run_command(app_id: &str, argument: &str) -> String {
    format!("flatpak run {app_id} {argument}")
}

pub(crate) fn sign_in_unsupported() -> LoginItemState {
    LoginItemState::Unsupported {
        reason: crate::i18n::t("systemIntegration.signInFlatpak"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const INFO: &str = "[Application]\nname=com.oleafly.Oleafly\nruntime=runtime/org.gnome.Platform/aarch64/50\n\n[Instance]\ninstance-id=1712345678\napp-path=/var/lib/flatpak/app/com.oleafly.Oleafly/aarch64/stable/active/files\nbranch=stable\n";

    #[test]
    fn the_app_id_comes_from_the_application_section() {
        assert_eq!(app_id_in(INFO).as_deref(), Some("com.oleafly.Oleafly"));
        assert_eq!(
            app_id_in("[Application]\n name = com.oleafly.Oleafly \n").as_deref(),
            Some("com.oleafly.Oleafly")
        );
    }

    #[test]
    fn a_runtime_sandbox_or_another_section_has_no_app_id() {
        assert_eq!(app_id_in("[Runtime]\nname=org.gnome.Platform\n"), None);
        assert_eq!(
            app_id_in("[Instance]\nname=com.oleafly.Oleafly\n[Application]\nruntime=x\n"),
            None
        );
        assert_eq!(app_id_in(""), None);
    }

    #[test]
    fn malformed_ids_are_ignored() {
        for id in [
            "",
            "com.oleafly",
            "com..Oleafly",
            "com.oleafly.Ole afly",
            "com.oleafly.../evil",
            "com.1oleafly.Oleafly",
            "com.oleafly.Oleafly\u{0}",
        ] {
            assert_eq!(
                app_id_in(&format!("[Application]\nname={id}\n")),
                None,
                "{id:?}"
            );
        }
        let long = format!("com.oleafly.{}", "a".repeat(MAX_APP_ID_LEN));
        assert_eq!(app_id_in(&format!("[Application]\nname={long}\n")), None);
    }

    #[cfg(unix)]
    #[test]
    fn the_cli_runs_inside_the_same_flatpak() {
        assert_eq!(
            cli_command("com.oleafly.Oleafly"),
            "flatpak run --command=oleafly-cli com.oleafly.Oleafly"
        );
    }

    #[test]
    fn the_host_reopens_the_app_through_flatpak() {
        assert_eq!(
            run_command("com.oleafly.Oleafly", "--quick-capture"),
            "flatpak run com.oleafly.Oleafly --quick-capture"
        );
    }

    #[test]
    fn sign_in_is_reported_as_unsupported_with_a_reason() {
        let LoginItemState::Unsupported { reason } = sign_in_unsupported() else {
            panic!("expected unsupported");
        };
        assert!(!reason.is_empty());
        assert_ne!(reason, "systemIntegration.signInFlatpak");
    }

    #[cfg(not(target_os = "linux"))]
    #[test]
    fn only_linux_runs_inside_flatpak() {
        assert_eq!(app_id(), None);
    }
}
