use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use crate::audio;

pub const IDLE_UNLOAD: Duration = Duration::from_secs(5 * 60);
const LONGEST_TICK: Duration = Duration::from_secs(15);
const SHORTEST_TICK: Duration = Duration::from_millis(5);
const PROMPT_CHARS: usize = 200;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EngineError {
    Cancelled,
    Failed(String),
}

pub struct Decode<'a> {
    pub language: Option<&'a str>,
    pub fallback: Option<&'a str>,
    pub prompt: &'a str,
}

pub trait Transcriber: Send {
    fn transcribe(
        &mut self,
        audio: &[f32],
        decode: &Decode<'_>,
        cancel: &Arc<AtomicBool>,
    ) -> Result<String, EngineError>;
}

pub trait Engine: Send + Sync {
    fn load(&self, model: &Path) -> Result<Box<dyn Transcriber>, EngineError>;
}

struct Loaded {
    path: PathBuf,
    transcriber: Box<dyn Transcriber>,
    last_used: Instant,
}

pub struct ModelCache {
    engine: Box<dyn Engine>,
    slot: Mutex<Option<Loaded>>,
    idle: Duration,
    watching: AtomicBool,
}

impl ModelCache {
    pub fn new(engine: Box<dyn Engine>) -> Arc<Self> {
        Self::with_idle(engine, IDLE_UNLOAD)
    }

    pub fn with_idle(engine: Box<dyn Engine>, idle: Duration) -> Arc<Self> {
        Arc::new(Self {
            engine,
            slot: Mutex::new(None),
            idle,
            watching: AtomicBool::new(false),
        })
    }

    fn slot(&self) -> MutexGuard<'_, Option<Loaded>> {
        self.slot.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn loaded_model(&self) -> Option<PathBuf> {
        self.slot().as_ref().map(|loaded| loaded.path.clone())
    }

    pub fn transcribe(
        self: &Arc<Self>,
        model: &Path,
        audio: &[f32],
        language: Option<&str>,
        fallback: Option<&str>,
        cancel: &Arc<AtomicBool>,
        progress: &mut dyn FnMut(usize, usize),
    ) -> Result<String, EngineError> {
        let mut slot = self.slot();
        let loaded = match slot.take() {
            Some(loaded) if loaded.path == model => slot.insert(loaded),
            previous => {
                drop(previous);
                let transcriber = self.engine.load(model)?;
                let loaded = slot.insert(Loaded {
                    path: model.to_path_buf(),
                    transcriber,
                    last_used: Instant::now(),
                });
                self.watch();
                loaded
            }
        };
        let result = transcribe_chunks(
            loaded.transcriber.as_mut(),
            audio,
            language,
            fallback,
            cancel,
            progress,
        );
        loaded.last_used = Instant::now();
        result
    }

    pub fn unload_if_idle(&self, now: Instant) -> bool {
        let mut slot = self.slot();
        let idle = slot
            .as_ref()
            .is_some_and(|loaded| now.saturating_duration_since(loaded.last_used) >= self.idle);
        if idle {
            *slot = None;
        }
        idle
    }

    pub fn unload(&self, model: Option<&Path>) {
        let mut slot = self.slot();
        if slot
            .as_ref()
            .is_some_and(|loaded| model.is_none_or(|path| loaded.path == path))
        {
            *slot = None;
        }
    }

    fn watch(self: &Arc<Self>) {
        if self.watching.swap(true, Ordering::SeqCst) {
            return;
        }
        let cache = Arc::downgrade(self);
        let tick = (self.idle / 4).clamp(SHORTEST_TICK, LONGEST_TICK);
        let spawned = std::thread::Builder::new()
            .name("oleafly-dictation-idle".into())
            .spawn(move || loop {
                std::thread::sleep(tick);
                let Some(cache) = cache.upgrade() else {
                    return;
                };
                let mut slot = cache.slot();
                let idle = slot.as_ref().is_none_or(|loaded| {
                    Instant::now().saturating_duration_since(loaded.last_used) >= cache.idle
                });
                if idle {
                    *slot = None;
                    cache.watching.store(false, Ordering::SeqCst);
                    return;
                }
            });
        if spawned.is_err() {
            self.watching.store(false, Ordering::SeqCst);
        }
    }
}

pub fn transcribe_chunks(
    transcriber: &mut dyn Transcriber,
    audio: &[f32],
    language: Option<&str>,
    fallback: Option<&str>,
    cancel: &Arc<AtomicBool>,
    progress: &mut dyn FnMut(usize, usize),
) -> Result<String, EngineError> {
    let ranges = audio::chunk_ranges(audio);
    let mut text = String::new();
    for (index, range) in ranges.iter().enumerate() {
        progress(index, ranges.len());
        if cancel.load(Ordering::SeqCst) {
            return Err(EngineError::Cancelled);
        }
        let chunk = &audio[range.clone()];
        if !audio::holds_speech(chunk) {
            continue;
        }
        let decode = Decode {
            language,
            fallback,
            prompt: tail(&text, PROMPT_CHARS),
        };
        let piece = transcriber.transcribe(&audio::leveled(chunk), &decode, cancel)?;
        append(&mut text, piece.trim());
    }
    if cancel.load(Ordering::SeqCst) {
        return Err(EngineError::Cancelled);
    }
    Ok(text)
}

fn tail(text: &str, chars: usize) -> &str {
    let count = text.chars().count();
    if count <= chars {
        return text;
    }
    let start = text
        .char_indices()
        .nth(count - chars)
        .map_or(0, |(index, _)| index);
    &text[start..]
}

fn unspaced(character: char) -> bool {
    matches!(
        u32::from(character),
        0x3000..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0xFF00..=0xFFEF
    )
}

pub(crate) fn append(text: &mut String, piece: &str) {
    let (Some(last), Some(first)) = (text.chars().last(), piece.chars().next()) else {
        text.push_str(piece);
        return;
    };
    if !unspaced(last) && !unspaced(first) {
        text.push(' ');
    }
    text.push_str(piece);
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[derive(Default)]
    pub(crate) struct Calls {
        pub loads: AtomicUsize,
        pub chunks: Mutex<Vec<(usize, Option<String>, String)>>,
    }

    pub(crate) struct FakeEngine {
        pub calls: Arc<Calls>,
        pub fail_load: bool,
        pub reply: fn(usize) -> Result<String, EngineError>,
    }

    impl FakeEngine {
        pub(crate) fn replying(
            reply: fn(usize) -> Result<String, EngineError>,
        ) -> (Self, Arc<Calls>) {
            let calls = Arc::new(Calls::default());
            (
                Self {
                    calls: calls.clone(),
                    fail_load: false,
                    reply,
                },
                calls,
            )
        }
    }

    struct FakeTranscriber {
        calls: Arc<Calls>,
        reply: fn(usize) -> Result<String, EngineError>,
    }

    impl Transcriber for FakeTranscriber {
        fn transcribe(
            &mut self,
            audio: &[f32],
            decode: &Decode<'_>,
            _cancel: &Arc<AtomicBool>,
        ) -> Result<String, EngineError> {
            let mut chunks = self.calls.chunks.lock().unwrap();
            chunks.push((
                audio.len(),
                decode.language.map(str::to_string),
                decode.prompt.to_string(),
            ));
            (self.reply)(chunks.len())
        }
    }

    impl Engine for FakeEngine {
        fn load(&self, _model: &Path) -> Result<Box<dyn Transcriber>, EngineError> {
            self.calls.loads.fetch_add(1, Ordering::SeqCst);
            if self.fail_load {
                return Err(EngineError::Failed("bad model".into()));
            }
            Ok(Box::new(FakeTranscriber {
                calls: self.calls.clone(),
                reply: self.reply,
            }))
        }
    }

    pub(crate) fn speech(seconds: usize) -> Vec<f32> {
        let syllable = audio::SAMPLE_RATE as usize / 4;
        (0..audio::SAMPLE_RATE as usize * seconds)
            .map(|index| {
                if (index / syllable).is_multiple_of(2) {
                    0.3 * (index as f32 * 0.07).sin()
                } else {
                    0.0
                }
            })
            .collect()
    }

    fn numbered(call: usize) -> Result<String, EngineError> {
        Ok(format!(" part {call} "))
    }

    fn not_cancelled() -> Arc<AtomicBool> {
        Arc::new(AtomicBool::new(false))
    }

    #[test]
    fn one_load_serves_many_transcriptions_of_the_same_model() {
        let (engine, calls) = FakeEngine::replying(numbered);
        let cache = ModelCache::new(Box::new(engine));
        let model = Path::new("/models/base.bin");
        for _ in 0..3 {
            let text = cache
                .transcribe(
                    model,
                    &speech(2),
                    Some("de"),
                    None,
                    &not_cancelled(),
                    &mut |_, _| {},
                )
                .unwrap();
            assert!(text.starts_with("part "));
        }
        assert_eq!(calls.loads.load(Ordering::SeqCst), 1);
        assert_eq!(cache.loaded_model().as_deref(), Some(model));
        let chunks = calls.chunks.lock().unwrap();
        assert!(chunks
            .iter()
            .all(|(_, language, _)| language.as_deref() == Some("de")));
    }

    #[test]
    fn switching_models_loads_the_new_one() {
        let (engine, calls) = FakeEngine::replying(numbered);
        let cache = ModelCache::new(Box::new(engine));
        let cancel = not_cancelled();
        cache
            .transcribe(
                Path::new("/a"),
                &speech(1),
                None,
                None,
                &cancel,
                &mut |_, _| {},
            )
            .unwrap();
        cache
            .transcribe(
                Path::new("/b"),
                &speech(1),
                None,
                None,
                &cancel,
                &mut |_, _| {},
            )
            .unwrap();
        assert_eq!(calls.loads.load(Ordering::SeqCst), 2);
        assert_eq!(cache.loaded_model().as_deref(), Some(Path::new("/b")));
    }

    #[test]
    fn a_model_that_fails_to_load_leaves_nothing_loaded() {
        let (mut engine, _) = FakeEngine::replying(numbered);
        engine.fail_load = true;
        let cache = ModelCache::new(Box::new(engine));
        let error = cache
            .transcribe(
                Path::new("/a"),
                &speech(1),
                None,
                None,
                &not_cancelled(),
                &mut |_, _| {},
            )
            .unwrap_err();
        assert_eq!(error, EngineError::Failed("bad model".into()));
        assert_eq!(cache.loaded_model(), None);
    }

    #[test]
    fn the_model_unloads_after_it_sits_idle() {
        let (engine, _) = FakeEngine::replying(numbered);
        let cache = ModelCache::new(Box::new(engine));
        let before = Instant::now();
        cache
            .transcribe(
                Path::new("/a"),
                &speech(1),
                None,
                None,
                &not_cancelled(),
                &mut |_, _| {},
            )
            .unwrap();
        assert!(!cache.unload_if_idle(before));
        assert!(!cache.unload_if_idle(Instant::now() + Duration::from_secs(299)));
        assert!(cache.loaded_model().is_some());
        assert!(cache.unload_if_idle(Instant::now() + IDLE_UNLOAD));
        assert_eq!(cache.loaded_model(), None);
        assert!(!cache.unload_if_idle(Instant::now() + IDLE_UNLOAD));
    }

    #[test]
    fn the_idle_timer_unloads_the_model_on_its_own() {
        let (engine, calls) = FakeEngine::replying(numbered);
        let cache = ModelCache::with_idle(Box::new(engine), Duration::from_millis(40));
        let cancel = not_cancelled();
        cache
            .transcribe(
                Path::new("/a"),
                &speech(1),
                None,
                None,
                &cancel,
                &mut |_, _| {},
            )
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while cache.loaded_model().is_some() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(cache.loaded_model(), None);
        while cache.watching.load(Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        cache
            .transcribe(
                Path::new("/a"),
                &speech(1),
                None,
                None,
                &cancel,
                &mut |_, _| {},
            )
            .unwrap();
        assert_eq!(calls.loads.load(Ordering::SeqCst), 2);
        while cache.loaded_model().is_some() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(cache.loaded_model(), None);
    }

    #[test]
    fn unloading_names_the_model_it_drops() {
        let (engine, _) = FakeEngine::replying(numbered);
        let cache = ModelCache::new(Box::new(engine));
        cache
            .transcribe(
                Path::new("/a"),
                &speech(1),
                None,
                None,
                &not_cancelled(),
                &mut |_, _| {},
            )
            .unwrap();
        cache.unload(Some(Path::new("/b")));
        assert!(cache.loaded_model().is_some());
        cache.unload(Some(Path::new("/a")));
        assert_eq!(cache.loaded_model(), None);
        cache
            .transcribe(
                Path::new("/a"),
                &speech(1),
                None,
                None,
                &not_cancelled(),
                &mut |_, _| {},
            )
            .unwrap();
        cache.unload(None);
        assert_eq!(cache.loaded_model(), None);
    }

    #[test]
    fn long_audio_is_transcribed_window_by_window_with_the_text_so_far_as_prompt() {
        let (engine, calls) = FakeEngine::replying(numbered);
        let mut transcriber = engine.load(Path::new("/a")).unwrap();
        let mut seen = Vec::new();
        let text = transcribe_chunks(
            transcriber.as_mut(),
            &speech(70),
            None,
            None,
            &not_cancelled(),
            &mut |index, total| seen.push((index, total)),
        )
        .unwrap();
        assert_eq!(text, "part 1 part 2 part 3");
        assert_eq!(seen, [(0, 3), (1, 3), (2, 3)]);
        let chunks = calls.chunks.lock().unwrap();
        assert_eq!(chunks.len(), 3);
        assert!(chunks
            .iter()
            .all(|(len, _, _)| *len <= audio::WINDOW_SAMPLES));
        assert_eq!(chunks[0].2, "");
        assert_eq!(chunks[1].2, "part 1");
        assert_eq!(chunks[2].2, "part 1 part 2");
    }

    #[test]
    fn silent_windows_are_skipped() {
        let (engine, calls) = FakeEngine::replying(numbered);
        let mut transcriber = engine.load(Path::new("/a")).unwrap();
        let text = transcribe_chunks(
            transcriber.as_mut(),
            &vec![0.0; audio::SAMPLE_RATE as usize * 5],
            None,
            None,
            &not_cancelled(),
            &mut |_, _| {},
        )
        .unwrap();
        assert_eq!(text, "");
        assert!(calls.chunks.lock().unwrap().is_empty());
    }

    #[test]
    fn cancelling_stops_between_windows_and_after_the_last() {
        let (engine, calls) = FakeEngine::replying(numbered);
        let mut transcriber = engine.load(Path::new("/a")).unwrap();
        let cancel = not_cancelled();
        let flag = cancel.clone();
        let result = transcribe_chunks(
            transcriber.as_mut(),
            &speech(70),
            None,
            None,
            &cancel,
            &mut |index, _| {
                if index == 1 {
                    flag.store(true, Ordering::SeqCst);
                }
            },
        );
        assert_eq!(result, Err(EngineError::Cancelled));
        assert_eq!(calls.chunks.lock().unwrap().len(), 1);
        fn cancels(_: usize) -> Result<String, EngineError> {
            Err(EngineError::Cancelled)
        }
        let (engine, _) = FakeEngine::replying(cancels);
        let mut transcriber = engine.load(Path::new("/a")).unwrap();
        let result = transcribe_chunks(
            transcriber.as_mut(),
            &speech(2),
            None,
            None,
            &not_cancelled(),
            &mut |_, _| {},
        );
        assert_eq!(result, Err(EngineError::Cancelled));
        let (engine, _) = FakeEngine::replying(numbered);
        let mut transcriber = engine.load(Path::new("/a")).unwrap();
        let late = not_cancelled();
        let set = late.clone();
        let result =
            transcribe_chunks(transcriber.as_mut(), &[], None, None, &late, &mut |_, _| {});
        assert_eq!(result, Ok(String::new()));
        set.store(true, Ordering::SeqCst);
        let result =
            transcribe_chunks(transcriber.as_mut(), &[], None, None, &late, &mut |_, _| {});
        assert_eq!(result, Err(EngineError::Cancelled));
    }

    #[test]
    fn the_prompt_keeps_only_the_last_characters() {
        assert_eq!(tail("abc", 5), "abc");
        assert_eq!(tail("abcdef", 3), "def");
        assert_eq!(tail("héllo wörld", 5), "wörld");
    }

    #[test]
    fn pieces_join_with_a_space_except_between_unspaced_scripts() {
        let mut text = String::new();
        append(&mut text, "");
        append(&mut text, "Hello.");
        append(&mut text, "World.");
        assert_eq!(text, "Hello. World.");
        let mut chinese = String::from("你好。");
        append(&mut chinese, "世界");
        assert_eq!(chinese, "你好。世界");
        let mut mixed = String::from("Oleafly");
        append(&mut mixed, "です");
        assert_eq!(mixed, "Oleaflyです");
        append(&mut mixed, "");
        assert_eq!(mixed, "Oleaflyです");
    }
}
