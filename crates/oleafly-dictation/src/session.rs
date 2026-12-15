use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::audio::{self, Capture};
use crate::engine::{append, EngineError, ModelCache};
use crate::failure::DictationFailure;
use crate::models::ModelId;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct InputDevice {
    pub id: String,
    pub name: String,
}

pub struct AudioBlock<'a> {
    pub samples: &'a [f32],
    pub channels: u16,
    pub rate: u32,
}

pub type AudioSink = Box<dyn FnMut(AudioBlock<'_>) + Send>;
pub type InterruptSink = Box<dyn FnMut(String) + Send>;

pub trait Recording: Send {
    fn stop(self: Box<Self>);
}

pub trait Microphone: Send + Sync {
    fn devices(&self) -> Result<Vec<InputDevice>, DictationFailure>;
    fn open(
        &self,
        device: Option<&str>,
        audio: AudioSink,
        interrupted: InterruptSink,
    ) -> Result<Box<dyn Recording>, DictationFailure>;
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DictationEvent {
    #[serde(rename_all = "camelCase")]
    Level {
        level: f32,
        elapsed_ms: u64,
    },
    Limit,
    Interrupted {
        message: String,
    },
    Transcribing {
        chunk: usize,
        chunks: usize,
    },
    Partial {
        text: String,
    },
}

pub const LIVE_EVERY: Duration = Duration::from_millis(1500);
const LIVE_REST: u32 = 2;
const LIVE_NAP: Duration = Duration::from_millis(25);

pub type EventSink = Arc<dyn Fn(DictationEvent) + Send + Sync>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StartRequest {
    pub owner: String,
    pub model: ModelId,
    pub device: Option<String>,
    pub language: Option<String>,
    pub fallback_language: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Idle,
    Starting,
    Recording,
    Transcribing,
}

#[derive(Default)]
struct Settled {
    text: String,
    samples: usize,
}

struct Live {
    stop: Arc<AtomicBool>,
    worker: JoinHandle<()>,
    settled: Arc<Mutex<Settled>>,
}

impl Live {
    fn end(self) -> Settled {
        self.stop.store(true, Ordering::SeqCst);
        let _ = self.worker.join();
        std::mem::take(&mut *lock(&self.settled))
    }
}

struct Active {
    recording: Option<Box<dyn Recording>>,
    capture: Arc<Mutex<Capture>>,
    request: StartRequest,
    events: EventSink,
    live: Option<Live>,
}

enum State {
    Idle,
    Starting(Arc<AtomicBool>),
    Recording(Active),
    Transcribing(Arc<AtomicBool>),
}

pub struct Session {
    models: PathBuf,
    microphone: Arc<dyn Microphone>,
    cache: Arc<ModelCache>,
    owner: Mutex<String>,
    state: Arc<Mutex<State>>,
    live_every: Option<Duration>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Session {
    pub fn new(models: PathBuf, microphone: Arc<dyn Microphone>, cache: Arc<ModelCache>) -> Self {
        Self {
            models,
            microphone,
            cache,
            owner: Mutex::default(),
            state: Arc::new(Mutex::new(State::Idle)),
            live_every: Some(LIVE_EVERY),
        }
    }

    pub fn with_live_every(mut self, every: Option<Duration>) -> Self {
        self.live_every = every;
        self
    }

    pub fn models(&self) -> &std::path::Path {
        &self.models
    }

    pub fn cache(&self) -> &Arc<ModelCache> {
        &self.cache
    }

    pub fn phase(&self) -> Phase {
        match *lock(&self.state) {
            State::Idle => Phase::Idle,
            State::Starting(_) => Phase::Starting,
            State::Recording(_) => Phase::Recording,
            State::Transcribing(_) => Phase::Transcribing,
        }
    }

    pub fn devices(&self) -> Result<Vec<InputDevice>, DictationFailure> {
        self.microphone.devices()
    }

    pub fn start(&self, request: StartRequest, events: EventSink) -> Result<(), DictationFailure> {
        let spec = request.model.spec();
        let cancelled = Arc::new(AtomicBool::new(false));
        {
            let mut state = lock(&self.state);
            if !matches!(*state, State::Idle) {
                return Err(DictationFailure::Busy);
            }
            if !spec.present(&self.models) {
                return Err(DictationFailure::ModelMissing {
                    model: spec.id,
                    bytes: spec.bytes,
                });
            }
            lock(&self.owner).clone_from(&request.owner);
            *state = State::Starting(cancelled.clone());
        }
        let capture = Arc::new(Mutex::new(Capture::default()));
        let opened = self.microphone.open(
            request.device.as_deref(),
            audio_sink(capture.clone(), events.clone(), Arc::downgrade(&self.state)),
            interrupt_sink(events.clone()),
        );
        let mut state = lock(&self.state);
        let recording = match opened {
            Ok(recording) => recording,
            Err(failure) => {
                *state = State::Idle;
                return Err(failure);
            }
        };
        if cancelled.load(Ordering::SeqCst) {
            *state = State::Idle;
            drop(state);
            recording.stop();
            return Err(DictationFailure::Cancelled);
        }
        let live = self.live_every.map(|every| {
            let stop = Arc::new(AtomicBool::new(false));
            let settled = Arc::new(Mutex::new(Settled::default()));
            let listener = Listener {
                settled: settled.clone(),
                cache: self.cache.clone(),
                capture: capture.clone(),
                model: request.model.spec().path(&self.models),
                language: request.language.clone(),
                fallback: request.fallback_language.clone(),
                events: events.clone(),
                stop: stop.clone(),
                every,
            };
            let worker = std::thread::Builder::new()
                .name("oleafly-dictation-live".into())
                .spawn(move || listener.run());
            worker.ok().map(|worker| Live {
                stop,
                worker,
                settled,
            })
        });
        *state = State::Recording(Active {
            recording: Some(recording),
            capture,
            request,
            events,
            live: live.flatten(),
        });
        Ok(())
    }

    pub fn stop(&self) -> Result<String, DictationFailure> {
        let cancelled = Arc::new(AtomicBool::new(false));
        let active = {
            let mut state = lock(&self.state);
            match std::mem::replace(&mut *state, State::Transcribing(cancelled.clone())) {
                State::Recording(active) => active,
                State::Idle => {
                    *state = State::Idle;
                    return Err(DictationFailure::NotRecording);
                }
                other => {
                    *state = other;
                    return Err(DictationFailure::Busy);
                }
            }
        };
        if let Some(recording) = active.recording {
            recording.stop();
        }
        let settled = active.live.map(Live::end).unwrap_or_default();
        let samples = std::mem::take(&mut *lock(&active.capture)).into_samples();
        let rest = samples.get(settled.samples..).unwrap_or_default();
        let model = active.request.model.spec().path(&self.models);
        let events = active.events;
        let result = self.cache.transcribe(
            &model,
            rest,
            active.request.language.as_deref(),
            active.request.fallback_language.as_deref(),
            &cancelled,
            &mut |chunk, chunks| {
                if chunks > 1 {
                    events(DictationEvent::Transcribing { chunk, chunks });
                }
            },
        );
        drop(samples);
        *lock(&self.state) = State::Idle;
        if cancelled.load(Ordering::SeqCst) {
            return Err(DictationFailure::Cancelled);
        }
        result
            .map(|tail| {
                let mut text = settled.text;
                append(&mut text, tail.trim());
                text
            })
            .map_err(|error| match error {
                EngineError::Cancelled => DictationFailure::Cancelled,
                EngineError::Failed(message) => DictationFailure::Failed { message },
            })
    }

    pub fn cancel(&self) {
        cancel(lock(&self.state));
    }

    pub fn cancel_started_by(&self, owner: &str) {
        let state = lock(&self.state);
        if *lock(&self.owner) == owner {
            cancel(state);
        }
    }
}

fn cancel(mut state: MutexGuard<'_, State>) {
    match std::mem::replace(&mut *state, State::Idle) {
        State::Recording(active) => {
            drop(state);
            if let Some(live) = &active.live {
                live.stop.store(true, Ordering::SeqCst);
            }
            if let Some(recording) = active.recording {
                recording.stop();
            }
        }
        State::Starting(flag) => {
            flag.store(true, Ordering::SeqCst);
            *state = State::Starting(flag);
        }
        State::Transcribing(flag) => {
            flag.store(true, Ordering::SeqCst);
            *state = State::Transcribing(flag);
        }
        State::Idle => {}
    }
}

struct Listener {
    settled: Arc<Mutex<Settled>>,
    cache: Arc<ModelCache>,
    capture: Arc<Mutex<Capture>>,
    model: PathBuf,
    language: Option<String>,
    fallback: Option<String>,
    events: EventSink,
    stop: Arc<AtomicBool>,
    every: Duration,
}

impl Listener {
    fn rest(&self, wait: Duration) -> bool {
        let until = Instant::now() + wait;
        while Instant::now() < until {
            if self.stop.load(Ordering::SeqCst) {
                return false;
            }
            std::thread::sleep(LIVE_NAP.min(wait));
        }
        !self.stop.load(Ordering::SeqCst)
    }

    fn transcribe(&self, audio: &[f32]) -> Option<String> {
        self.cache
            .transcribe(
                &self.model,
                audio,
                self.language.as_deref(),
                self.fallback.as_deref(),
                &self.stop,
                &mut |_, _| {},
            )
            .ok()
    }

    fn run(self) {
        let mut settled = String::new();
        let mut committed = 0;
        let mut shown = String::new();
        let mut wait = self.every;
        while self.rest(wait) {
            let started = Instant::now();
            let mut tail = lock(&self.capture).samples_from(committed);
            while tail.len() > audio::WINDOW_SAMPLES {
                let cut = audio::chunk_ranges(&tail)[0].end;
                let Some(text) = self.transcribe(&tail[..cut]) else {
                    return;
                };
                append(&mut settled, text.trim());
                committed += cut;
                tail.drain(..cut);
                *lock(&self.settled) = Settled {
                    text: settled.clone(),
                    samples: committed,
                };
            }
            let Some(text) = self.transcribe(&tail) else {
                return;
            };
            let mut preview = settled.clone();
            append(&mut preview, text.trim());
            if !preview.is_empty() && preview != shown && !self.stop.load(Ordering::SeqCst) {
                (self.events)(DictationEvent::Partial {
                    text: preview.clone(),
                });
                shown = preview;
            }
            wait = (started.elapsed() * LIVE_REST).max(self.every);
        }
    }
}

fn release_microphone(state: &Mutex<State>, capture: &Arc<Mutex<Capture>>) {
    let recording = match &mut *lock(state) {
        State::Recording(active) if Arc::ptr_eq(&active.capture, capture) => {
            active.recording.take()
        }
        _ => None,
    };
    if let Some(recording) = recording {
        recording.stop();
    }
}

fn audio_sink(
    capture: Arc<Mutex<Capture>>,
    events: EventSink,
    state: Weak<Mutex<State>>,
) -> AudioSink {
    Box::new(move |block: AudioBlock<'_>| {
        let step = lock(&capture).accept(block.samples, block.channels, block.rate, Instant::now());
        if let Some(level) = step.level {
            events(DictationEvent::Level {
                level,
                elapsed_ms: step.elapsed_ms,
            });
        }
        if step.reached_limit {
            events(DictationEvent::Limit);
            let (state, capture) = (state.clone(), capture.clone());
            std::thread::spawn(move || {
                if let Some(state) = state.upgrade() {
                    release_microphone(&state, &capture);
                }
            });
        }
    })
}

fn interrupt_sink(events: EventSink) -> InterruptSink {
    let mut told = false;
    Box::new(move |message: String| {
        if !told {
            told = true;
            events(DictationEvent::Interrupted { message });
        }
    })
}

#[cfg(test)]
mod tests;
