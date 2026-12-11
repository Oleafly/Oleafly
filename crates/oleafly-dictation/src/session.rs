use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Instant;

use serde::Serialize;

use crate::audio::Capture;
use crate::engine::{EngineError, ModelCache};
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
}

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

struct Active {
    recording: Option<Box<dyn Recording>>,
    capture: Arc<Mutex<Capture>>,
    request: StartRequest,
    events: EventSink,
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
        }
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
        *state = State::Recording(Active {
            recording: Some(recording),
            capture,
            request,
            events,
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
        let samples = std::mem::take(&mut *lock(&active.capture)).into_samples();
        let model = active.request.model.spec().path(&self.models);
        let events = active.events;
        let result = self.cache.transcribe(
            &model,
            &samples,
            active.request.language.as_deref(),
            active.request.fallback_language.as_deref(),
            &cancelled,
            &mut |chunk, chunks| {
                if chunks > 1 {
                    events(DictationEvent::Transcribing { chunk, chunks });
                }
            },
        );
        *lock(&self.state) = State::Idle;
        if cancelled.load(Ordering::SeqCst) {
            return Err(DictationFailure::Cancelled);
        }
        result.map_err(|error| match error {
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
