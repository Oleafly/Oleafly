use std::ffi::{c_int, c_void};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Once};

use whisper_rs::{
    FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState,
};

use crate::engine::{Decode, Engine, EngineError, Transcriber};

const MOST_THREADS: usize = 8;
const CONFIDENT: f32 = 0.5;

pub struct WhisperEngine;

pub fn known_language(code: &str) -> bool {
    (2..=3).contains(&code.len())
        && code.bytes().all(|byte| byte.is_ascii_lowercase())
        && whisper_rs::get_lang_id(code).is_some()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Unsupported {
    System,
    Processor,
}

#[cfg(target_os = "macos")]
fn system_supported() -> bool {
    use objc2_foundation::{NSOperatingSystemVersion, NSProcessInfo};
    NSProcessInfo::processInfo().isOperatingSystemAtLeastVersion(NSOperatingSystemVersion {
        majorVersion: 13,
        minorVersion: 3,
        patchVersion: 0,
    })
}

#[cfg(not(target_os = "macos"))]
fn system_supported() -> bool {
    true
}

#[cfg(target_arch = "x86_64")]
fn processor_supported() -> bool {
    std::arch::is_x86_feature_detected!("sse4.2")
        && std::arch::is_x86_feature_detected!("avx")
        && std::arch::is_x86_feature_detected!("avx2")
        && std::arch::is_x86_feature_detected!("bmi2")
        && std::arch::is_x86_feature_detected!("fma")
        && std::arch::is_x86_feature_detected!("f16c")
}

#[cfg(not(target_arch = "x86_64"))]
fn processor_supported() -> bool {
    true
}

pub fn unsupported() -> Option<Unsupported> {
    if !system_supported() {
        Some(Unsupported::System)
    } else if !processor_supported() {
        Some(Unsupported::Processor)
    } else {
        None
    }
}

pub fn supported() -> bool {
    unsupported().is_none()
}

fn silence_native_logs() {
    static SILENCED: Once = Once::new();
    SILENCED.call_once(whisper_rs::install_logging_hooks);
}

unsafe extern "C" fn cancelled(flag: *mut c_void) -> bool {
    // SAFETY: `flag` is `Arc::as_ptr` of the cancel flag that `transcribe` borrows for the whole `full` call.
    unsafe { (*flag.cast::<AtomicBool>()).load(Ordering::SeqCst) }
}

fn spoken_language<'a>(
    state: &mut WhisperState,
    audio: &[f32],
    fallback: Option<&'a str>,
) -> &'a str {
    let workers = usize::try_from(threads()).unwrap_or(4);
    let detected = state
        .pcm_to_mel(audio, workers)
        .and_then(|()| state.lang_detect(0, workers))
        .ok();
    let confident = detected.and_then(|(id, odds)| {
        let odds = odds.get(usize::try_from(id).ok()?).copied()?;
        (odds >= CONFIDENT)
            .then(|| whisper_rs::get_lang_str(id))
            .flatten()
    });
    confident
        .or_else(|| fallback.filter(|code| known_language(code)))
        .unwrap_or("auto")
}

fn threads() -> c_int {
    let available = std::thread::available_parallelism().map_or(4, std::num::NonZeroUsize::get);
    c_int::try_from(available.clamp(1, MOST_THREADS)).unwrap_or(4)
}

impl Engine for WhisperEngine {
    fn load(&self, model: &Path) -> Result<Box<dyn Transcriber>, EngineError> {
        match unsupported() {
            Some(Unsupported::System) => {
                return Err(EngineError::Failed(
                    "Dictation needs macOS 13.3 or later.".into(),
                ))
            }
            Some(Unsupported::Processor) => {
                return Err(EngineError::Failed(
                    "Dictation needs a processor with AVX2, and this one does not have it.".into(),
                ))
            }
            None => {}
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
            None => "",
        };
        let mut state = self
            .context
            .create_state()
            .map_err(|error| EngineError::Failed(format!("Whisper could not start: {error}")))?;
        let language = if language.is_empty() {
            spoken_language(&mut state, audio, decode.fallback)
        } else {
            language
        };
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
        // SAFETY: the flag outlives the call below, which is the only reader of this pointer.
        unsafe {
            params.set_abort_callback(Some(cancelled));
            params.set_abort_callback_user_data(Arc::as_ptr(cancel).cast_mut().cast());
        }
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
