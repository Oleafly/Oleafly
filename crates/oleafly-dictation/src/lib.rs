pub mod audio;
#[cfg(feature = "engine")]
pub mod capture;
pub mod engine;
pub mod failure;
pub mod models;
pub mod session;
#[cfg(feature = "engine")]
pub mod whisper;

pub use failure::DictationFailure;
pub use models::{ModelId, ModelSpec, MODELS};
pub use session::{DictationEvent, InputDevice, Phase, Session, StartRequest};

pub fn privacy_settings_url() -> Option<&'static str> {
    if cfg!(target_os = "macos") {
        Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
    } else if cfg!(windows) {
        Some("ms-settings:privacy-microphone")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn privacy_settings_open_only_where_the_system_has_a_microphone_page() {
        let url = super::privacy_settings_url();
        if cfg!(target_os = "macos") {
            assert!(url.unwrap().contains("Privacy_Microphone"));
        } else if cfg!(windows) {
            assert_eq!(url, Some("ms-settings:privacy-microphone"));
        } else {
            assert_eq!(url, None);
        }
    }
}
