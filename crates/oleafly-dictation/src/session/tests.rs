use super::*;
use crate::engine::tests::{speech, FakeEngine};
use crate::engine::EngineError;
use std::sync::atomic::AtomicUsize;
use std::time::Duration;

#[derive(Default)]
struct Wires {
    audio: Mutex<Option<AudioSink>>,
    interrupted: Mutex<Option<InterruptSink>>,
    stops: AtomicUsize,
    opened_with: Mutex<Vec<Option<String>>>,
}

struct FakeMicrophone {
    wires: Arc<Wires>,
    refuse: Option<DictationFailure>,
    gate: Option<Arc<(Mutex<bool>, std::sync::Condvar)>>,
}

struct FakeRecording(Arc<Wires>);

impl Recording for FakeRecording {
    fn stop(self: Box<Self>) {
        self.0.stops.fetch_add(1, Ordering::SeqCst);
        self.0.audio.lock().unwrap().take();
    }
}

impl Microphone for FakeMicrophone {
    fn devices(&self) -> Result<Vec<InputDevice>, DictationFailure> {
        Ok(vec![InputDevice {
            id: "mic-1".into(),
            name: "Desk microphone".into(),
        }])
    }

    fn open(
        &self,
        device: Option<&str>,
        audio: AudioSink,
        interrupted: InterruptSink,
    ) -> Result<Box<dyn Recording>, DictationFailure> {
        if let Some(gate) = &self.gate {
            let (open, ready) = &**gate;
            let mut released = open.lock().unwrap();
            while !*released {
                released = ready.wait(released).unwrap();
            }
        }
        self.wires
            .opened_with
            .lock()
            .unwrap()
            .push(device.map(str::to_string));
        if let Some(failure) = &self.refuse {
            return Err(failure.clone());
        }
        *self.wires.audio.lock().unwrap() = Some(audio);
        *self.wires.interrupted.lock().unwrap() = Some(interrupted);
        Ok(Box::new(FakeRecording(self.wires.clone())))
    }
}

struct Rig {
    session: Arc<Session>,
    wires: Arc<Wires>,
    events: Arc<Mutex<Vec<DictationEvent>>>,
    _models: tempfile::TempDir,
}

impl Rig {
    fn sink(&self) -> EventSink {
        let events = self.events.clone();
        Arc::new(move |event| events.lock().unwrap().push(event))
    }

    fn speak(&self, samples: &[f32]) {
        for block in samples.chunks(1_600) {
            if let Some(audio) = self.wires.audio.lock().unwrap().as_mut() {
                audio(AudioBlock {
                    samples: block,
                    channels: 1,
                    rate: 16_000,
                });
            }
        }
    }

    fn events(&self) -> Vec<DictationEvent> {
        self.events.lock().unwrap().clone()
    }
}

fn place_model(root: &std::path::Path, id: ModelId) {
    let spec = id.spec();
    std::fs::create_dir_all(spec.dir(root)).unwrap();
    std::fs::File::create(spec.path(root))
        .unwrap()
        .set_len(spec.bytes)
        .unwrap();
}

fn rig_with(
    reply: fn(usize) -> Result<String, EngineError>,
    refuse: Option<DictationFailure>,
    gate: Option<Arc<(Mutex<bool>, std::sync::Condvar)>>,
) -> Rig {
    live_rig(reply, refuse, gate, None)
}

fn live_rig(
    reply: fn(usize) -> Result<String, EngineError>,
    refuse: Option<DictationFailure>,
    gate: Option<Arc<(Mutex<bool>, std::sync::Condvar)>>,
    every: Option<std::time::Duration>,
) -> Rig {
    let models = tempfile::tempdir().unwrap();
    place_model(models.path(), ModelId::Base);
    let wires = Arc::new(Wires::default());
    let microphone = FakeMicrophone {
        wires: wires.clone(),
        refuse,
        gate,
    };
    let (engine, _) = FakeEngine::replying(reply);
    let session = Session::new(
        models.path().to_path_buf(),
        Arc::new(microphone),
        ModelCache::new(Box::new(engine)),
    )
    .with_live_every(every);
    Rig {
        session: Arc::new(session),
        wires,
        events: Arc::new(Mutex::new(Vec::new())),
        _models: models,
    }
}

fn hello(_: usize) -> Result<String, EngineError> {
    Ok(" Hello there. ".into())
}

fn rig() -> Rig {
    rig_with(hello, None, None)
}

fn base() -> StartRequest {
    StartRequest {
        owner: "main".into(),
        model: ModelId::Base,
        device: None,
        language: None,
        fallback_language: None,
    }
}

fn partials(rig: &Rig) -> Vec<String> {
    rig.events()
        .into_iter()
        .filter_map(|event| match event {
            DictationEvent::Partial { text } => Some(text),
            _ => None,
        })
        .collect()
}

fn until(mut done: impl FnMut() -> bool) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while !done() {
        assert!(std::time::Instant::now() < deadline, "timed out");
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

fn counted(call: usize) -> Result<String, EngineError> {
    Ok(format!(" part {call} "))
}

#[test]
fn the_words_show_while_recording_and_the_final_pass_replaces_them() {
    let rig = live_rig(
        hello,
        None,
        None,
        Some(std::time::Duration::from_millis(10)),
    );
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&speech(2));
    until(|| !partials(&rig).is_empty());
    assert_eq!(partials(&rig)[0], "Hello there.");
    assert_eq!(rig.session.stop().unwrap(), "Hello there.");
    assert_eq!(rig.session.phase(), Phase::Idle);
    let shown = partials(&rig).len();
    std::thread::sleep(std::time::Duration::from_millis(60));
    assert_eq!(partials(&rig).len(), shown);
}

#[test]
fn a_long_recording_keeps_its_finished_windows_and_only_rereads_the_rest() {
    let rig = live_rig(
        counted,
        None,
        None,
        Some(std::time::Duration::from_millis(10)),
    );
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&speech(35));
    until(|| {
        partials(&rig)
            .iter()
            .any(|text| text.split("part").count() == 3)
    });
    let first = partials(&rig)
        .into_iter()
        .find(|text| text.split("part").count() == 3)
        .unwrap();
    rig.session.cancel();
    assert!(first.starts_with("part "), "{first}");
    assert_eq!(rig.session.phase(), Phase::Idle);
}

#[test]
fn stopping_keeps_the_windows_the_live_pass_finished_and_reads_only_the_rest() {
    let rig = live_rig(
        counted,
        None,
        None,
        Some(std::time::Duration::from_millis(10)),
    );
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&speech(35));
    until(|| {
        partials(&rig)
            .iter()
            .any(|text| text.split("part").count() == 3)
    });
    let shown = partials(&rig)
        .into_iter()
        .find(|text| text.split("part").count() == 3)
        .unwrap();
    let finished = shown.split(" part").next().unwrap().to_string();
    let text = rig.session.stop().unwrap();
    assert!(
        text.starts_with(&format!("{finished} ")),
        "{text} / {finished}"
    );
    assert_eq!(text.split("part").count(), 3, "{text}");
    assert!(!rig
        .events()
        .iter()
        .any(|event| matches!(event, DictationEvent::Transcribing { .. })));
    assert_eq!(rig.session.phase(), Phase::Idle);
}

#[test]
fn silence_shows_no_words_and_cancel_stops_listening() {
    let rig = live_rig(
        hello,
        None,
        None,
        Some(std::time::Duration::from_millis(10)),
    );
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&vec![0.0; 32_000]);
    std::thread::sleep(std::time::Duration::from_millis(80));
    assert!(partials(&rig).is_empty());
    rig.session.cancel();
    assert_eq!(rig.session.phase(), Phase::Idle);
    rig.speak(&speech(1));
    std::thread::sleep(std::time::Duration::from_millis(60));
    assert!(partials(&rig).is_empty());
}

#[test]
fn start_then_stop_returns_the_transcript_and_goes_idle() {
    let rig = rig();
    assert_eq!(rig.session.phase(), Phase::Idle);
    rig.session.start(base(), rig.sink()).unwrap();
    assert_eq!(rig.session.phase(), Phase::Recording);
    rig.speak(&speech(2));
    assert_eq!(rig.session.stop().unwrap(), "Hello there.");
    assert_eq!(rig.session.phase(), Phase::Idle);
    assert_eq!(rig.wires.stops.load(Ordering::SeqCst), 1);
    let levels: Vec<u64> = rig
        .events()
        .iter()
        .filter_map(|event| match event {
            DictationEvent::Level { elapsed_ms, .. } => Some(*elapsed_ms),
            _ => None,
        })
        .collect();
    assert!(!levels.is_empty());
    assert!(levels.windows(2).all(|pair| pair[0] <= pair[1]));
}

#[test]
fn the_chosen_microphone_is_opened() {
    let rig = rig();
    let request = StartRequest {
        device: Some("mic-1".into()),
        ..base()
    };
    rig.session.start(request, rig.sink()).unwrap();
    rig.session.cancel();
    assert_eq!(
        *rig.wires.opened_with.lock().unwrap(),
        [Some("mic-1".to_string())]
    );
    assert_eq!(rig.session.devices().unwrap()[0].name, "Desk microphone");
}

#[test]
fn starting_while_recording_is_refused() {
    let rig = rig();
    rig.session.start(base(), rig.sink()).unwrap();
    assert_eq!(
        rig.session.start(base(), rig.sink()),
        Err(DictationFailure::Busy)
    );
    assert_eq!(rig.wires.opened_with.lock().unwrap().len(), 1);
    assert_eq!(rig.session.phase(), Phase::Recording);
}

#[test]
fn stopping_twice_reports_that_nothing_is_recording() {
    let rig = rig();
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&speech(1));
    assert!(rig.session.stop().is_ok());
    assert_eq!(rig.session.stop(), Err(DictationFailure::NotRecording));
    assert_eq!(rig.wires.stops.load(Ordering::SeqCst), 1);
}

#[test]
fn cancelling_twice_drops_the_audio_once() {
    let rig = rig();
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&speech(1));
    rig.session.cancel();
    rig.session.cancel();
    assert_eq!(rig.session.phase(), Phase::Idle);
    assert_eq!(rig.wires.stops.load(Ordering::SeqCst), 1);
    assert_eq!(rig.session.stop(), Err(DictationFailure::NotRecording));
    rig.session.start(base(), rig.sink()).unwrap();
    assert_eq!(rig.session.phase(), Phase::Recording);
}

#[test]
fn a_window_that_goes_away_ends_only_its_own_recording() {
    let rig = rig();
    rig.session.start(base(), rig.sink()).unwrap();
    rig.session.cancel_started_by("project-2");
    assert_eq!(rig.session.phase(), Phase::Recording);
    rig.session.cancel_started_by("main");
    assert_eq!(rig.session.phase(), Phase::Idle);
    assert_eq!(rig.wires.stops.load(Ordering::SeqCst), 1);
    let other = StartRequest {
        owner: "project-2".into(),
        ..base()
    };
    rig.session.start(other, rig.sink()).unwrap();
    rig.session.cancel_started_by("main");
    assert_eq!(rig.session.phase(), Phase::Recording);
}

#[test]
fn a_window_that_goes_away_while_the_microphone_opens_gets_no_recording() {
    let gate = Arc::new((Mutex::new(false), std::sync::Condvar::new()));
    let rig = rig_with(hello, None, Some(gate.clone()));
    let session = rig.session.clone();
    let sink = rig.sink();
    let starting = std::thread::spawn(move || session.start(base(), sink));
    let deadline = Instant::now() + Duration::from_secs(10);
    while rig.session.phase() != Phase::Starting && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(2));
    }
    rig.session.cancel_started_by("main");
    *gate.0.lock().unwrap() = true;
    gate.1.notify_all();
    assert_eq!(starting.join().unwrap(), Err(DictationFailure::Cancelled));
    assert_eq!(rig.wires.stops.load(Ordering::SeqCst), 1);
}

#[test]
fn the_microphone_closes_at_the_limit_and_the_words_are_kept() {
    let rig = rig();
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&speech(1));
    rig.speak(&vec![0.0; crate::audio::MAX_SAMPLES]);
    assert!(rig.events().contains(&DictationEvent::Limit));
    let deadline = Instant::now() + Duration::from_secs(10);
    while rig.wires.stops.load(Ordering::SeqCst) == 0 && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(rig.wires.stops.load(Ordering::SeqCst), 1);
    assert_eq!(rig.session.phase(), Phase::Recording);
    assert!(rig.session.stop().unwrap().starts_with("Hello there."));
    assert_eq!(rig.wires.stops.load(Ordering::SeqCst), 1);
}

#[test]
fn a_missing_model_is_reported_with_its_size_before_the_microphone_opens() {
    let rig = rig();
    let request = StartRequest {
        model: ModelId::Small,
        ..base()
    };
    assert_eq!(
        rig.session.start(request, rig.sink()),
        Err(DictationFailure::ModelMissing {
            model: ModelId::Small,
            bytes: ModelId::Small.spec().bytes,
        })
    );
    assert!(rig.wires.opened_with.lock().unwrap().is_empty());
    assert_eq!(rig.session.phase(), Phase::Idle);
}

#[test]
fn microphone_failures_pass_through_and_leave_the_session_idle() {
    for failure in [
        DictationFailure::MicrophoneDenied,
        DictationFailure::NoMicrophone,
    ] {
        let rig = rig_with(hello, Some(failure.clone()), None);
        assert_eq!(rig.session.start(base(), rig.sink()), Err(failure));
        assert_eq!(rig.session.phase(), Phase::Idle);
    }
}

#[test]
fn cancelling_while_the_microphone_opens_wins() {
    let gate = Arc::new((Mutex::new(false), std::sync::Condvar::new()));
    let rig = rig_with(hello, None, Some(gate.clone()));
    let session = rig.session.clone();
    let sink = rig.sink();
    let starting = std::thread::spawn(move || session.start(base(), sink));
    let deadline = Instant::now() + Duration::from_secs(10);
    while rig.session.phase() != Phase::Starting && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(rig.session.phase(), Phase::Starting);
    assert_eq!(
        rig.session.start(base(), rig.sink()),
        Err(DictationFailure::Busy)
    );
    assert_eq!(rig.session.stop(), Err(DictationFailure::Busy));
    rig.session.cancel();
    *gate.0.lock().unwrap() = true;
    gate.1.notify_all();
    assert_eq!(starting.join().unwrap(), Err(DictationFailure::Cancelled));
    assert_eq!(rig.session.phase(), Phase::Idle);
    assert_eq!(rig.wires.stops.load(Ordering::SeqCst), 1);
}

#[test]
fn cancelling_during_transcription_discards_the_text() {
    fn slow(_: usize) -> Result<String, EngineError> {
        std::thread::sleep(Duration::from_millis(150));
        Ok("late".into())
    }
    let rig = rig_with(slow, None, None);
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&speech(1));
    let session = rig.session.clone();
    let stopping = std::thread::spawn(move || session.stop());
    let deadline = Instant::now() + Duration::from_secs(10);
    while rig.session.phase() != Phase::Transcribing && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(
        rig.session.start(base(), rig.sink()),
        Err(DictationFailure::Busy)
    );
    assert_eq!(rig.session.stop(), Err(DictationFailure::Busy));
    rig.session.cancel();
    rig.session.cancel();
    assert_eq!(stopping.join().unwrap(), Err(DictationFailure::Cancelled));
    assert_eq!(rig.session.phase(), Phase::Idle);
}

#[test]
fn engine_failures_come_back_as_messages() {
    fn broken(_: usize) -> Result<String, EngineError> {
        Err(EngineError::Failed("decoder failed".into()))
    }
    fn gave_up(_: usize) -> Result<String, EngineError> {
        Err(EngineError::Cancelled)
    }
    let rig = rig_with(broken, None, None);
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&speech(1));
    assert_eq!(
        rig.session.stop(),
        Err(DictationFailure::failed("decoder failed"))
    );
    let rig = rig_with(gave_up, None, None);
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&speech(1));
    assert_eq!(rig.session.stop(), Err(DictationFailure::Cancelled));
}

#[test]
fn a_silent_recording_transcribes_to_nothing() {
    let rig = rig();
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&vec![0.0; 32_000]);
    assert_eq!(rig.session.stop().unwrap(), "");
}

#[test]
fn long_recordings_report_transcription_progress() {
    let rig = rig();
    rig.session.start(base(), rig.sink()).unwrap();
    rig.speak(&speech(65));
    assert_eq!(
        rig.session.stop().unwrap(),
        "Hello there. Hello there. Hello there."
    );
    let progress: Vec<(usize, usize)> = rig
        .events()
        .iter()
        .filter_map(|event| match event {
            DictationEvent::Transcribing { chunk, chunks } => Some((*chunk, *chunks)),
            _ => None,
        })
        .collect();
    assert_eq!(progress, [(0, 3), (1, 3), (2, 3)]);
}

#[test]
fn an_interrupted_device_is_reported_once() {
    let rig = rig();
    rig.session.start(base(), rig.sink()).unwrap();
    let mut interrupted = rig.wires.interrupted.lock().unwrap().take().unwrap();
    interrupted("unplugged".into());
    interrupted("unplugged again".into());
    let reported: Vec<DictationEvent> = rig
        .events()
        .into_iter()
        .filter(|event| matches!(event, DictationEvent::Interrupted { .. }))
        .collect();
    assert_eq!(
        reported,
        [DictationEvent::Interrupted {
            message: "unplugged".into()
        }]
    );
}

#[test]
fn events_serialize_for_the_composer() {
    assert_eq!(
        serde_json::to_value(DictationEvent::Partial { text: "Hi".into() }).unwrap(),
        serde_json::json!({ "kind": "partial", "text": "Hi" })
    );
    assert_eq!(
        serde_json::to_value(DictationEvent::Level {
            level: 0.5,
            elapsed_ms: 1200
        })
        .unwrap(),
        serde_json::json!({ "kind": "level", "level": 0.5, "elapsedMs": 1200 })
    );
    assert_eq!(
        serde_json::to_value(DictationEvent::Limit).unwrap(),
        serde_json::json!({ "kind": "limit" })
    );
    assert_eq!(
        serde_json::to_value(DictationEvent::Transcribing {
            chunk: 1,
            chunks: 4
        })
        .unwrap(),
        serde_json::json!({ "kind": "transcribing", "chunk": 1, "chunks": 4 })
    );
    assert_eq!(
        serde_json::to_value(Phase::Transcribing).unwrap(),
        serde_json::json!("transcribing")
    );
}
