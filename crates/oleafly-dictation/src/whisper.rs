use std::ffi::c_int;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Once};

use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

use crate::engine::{Decode, Engine, EngineError, Transcriber};

const MOST_THREADS: usize = 8;

pub struct WhisperEngine;

pub fn known_language(code: &str) -> bool {
    (2..=3).contains(&code.len())
        && code.bytes().all(|byte| byte.is_ascii_lowercase())
        && whisper_rs::get_lang_id(code).is_some()
}

#[cfg(target_os = "macos")]
pub fn supported() -> bool {
    use objc2_foundation::{NSOperatingSystemVersion, NSProcessInfo};
    NSProcessInfo::processInfo().isOperatingSystemAtLeastVersion(NSOperatingSystemVersion {
        majorVersion: 13,
        minorVersion: 3,
        patchVersion: 0,
    })
}

#[cfg(not(target_os = "macos"))]
pub fn supported() -> bool {
    true
}

fn silence_native_logs() {
    static SILENCED: Once = Once::new();
    SILENCED.call_once(whisper_rs::install_logging_hooks);
}

fn threads() -> c_int {
    let available = std::thread::available_parallelism().map_or(4, std::num::NonZeroUsize::get);
    c_int::try_from(available.clamp(1, MOST_THREADS)).unwrap_or(4)
}

impl Engine for WhisperEngine {
    fn load(&self, model: &Path) -> Result<Box<dyn Transcriber>, EngineError> {
        if !supported() {
            return Err(EngineError::Failed(
                "Dictation needs macOS 13.3 or later.".into(),
            ));
        }
        silence_native_logs();
        let context = WhisperContext::new_with_params(model, WhisperContextParameters::default())
            .map_err(|error| {
            EngineError::Failed(format!("The dictation model could not be loaded: {error}"))
        })?;
        Ok(Box::new(WhisperTranscriber { context }))
    }
}

struct WhisperTranscriber {
    context: WhisperContext,
}

impl Transcriber for WhisperTranscriber {
    fn transcribe(
        &mut self,
        audio: &[f32],
        decode: &Decode<'_>,
        cancel: &Arc<AtomicBool>,
    ) -> Result<String, EngineError> {
        let language = match decode.language {
            Some(code) if known_language(code) => code,
            Some(code) => {
                return Err(EngineError::Failed(format!(
                    "Whisper does not know the language {code}."
                )))
            }
            None => "auto",
        };
        let mut state = self
            .context
            .create_state()
            .map_err(|error| EngineError::Failed(format!("Whisper could not start: {error}")))?;
        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        params.set_n_threads(threads());
        params.set_language(Some(language));
        params.set_translate(false);
        params.set_no_context(true);
        params.set_no_timestamps(true);
        params.set_suppress_blank(true);
        params.set_suppress_nst(true);
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        if !decode.prompt.is_empty() {
            params.set_initial_prompt(decode.prompt);
        }
        let stop = cancel.clone();
        params.set_abort_callback_safe(move || stop.load(Ordering::SeqCst));
        let outcome = state.full(params, audio);
        if cancel.load(Ordering::SeqCst) {
            return Err(EngineError::Cancelled);
        }
        outcome.map_err(|error| EngineError::Failed(format!("Whisper failed: {error}")))?;
        Ok(state
            .as_iter()
            .filter_map(|segment| segment.to_str_lossy().ok().map(|text| text.into_owned()))
            .collect::<String>()
            .trim()
            .to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whisper_knows_its_language_codes_and_nothing_else() {
        for code in ["en", "de", "zh", "ja", "yue", "haw"] {
            assert!(known_language(code), "{code}");
        }
        for code in ["", "EN", "xx", "english", "e\0n", "auto"] {
            assert!(!known_language(code), "{code:?}");
        }
    }

    #[test]
    fn a_missing_model_fails_to_load_without_crashing() {
        let error = WhisperEngine
            .load(Path::new("/nonexistent/ggml-base-q5_1.bin"))
            .err()
            .unwrap();
        assert!(matches!(error, EngineError::Failed(_)));
    }

    #[test]
    fn this_system_runs_the_engine() {
        assert!(supported());
    }

    #[test]
    fn the_thread_count_stays_between_one_and_eight() {
        assert!((1..=8).contains(&threads()));
    }
}
