#![cfg(feature = "engine")]

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use oleafly_dictation::audio::{downmix, Resampler};
use oleafly_dictation::engine::ModelCache;
use oleafly_dictation::whisper::WhisperEngine;
use oleafly_dictation::ModelId;

struct Wav {
    rate: u32,
    channels: u16,
    samples: Vec<f32>,
}

fn read_wav(bytes: &[u8]) -> Wav {
    assert_eq!(&bytes[0..4], b"RIFF");
    assert_eq!(&bytes[8..12], b"WAVE");
    let mut at = 12;
    let mut format = None;
    while at + 8 <= bytes.len() {
        let id = &bytes[at..at + 4];
        let size = u32::from_le_bytes(bytes[at + 4..at + 8].try_into().unwrap()) as usize;
        let body = &bytes[at + 8..(at + 8 + size).min(bytes.len())];
        if id == b"fmt " {
            let channels = u16::from_le_bytes([body[2], body[3]]);
            let rate = u32::from_le_bytes(body[4..8].try_into().unwrap());
            let bits = u16::from_le_bytes([body[14], body[15]]);
            assert_eq!(bits, 16, "the fixture must be 16-bit PCM");
            format = Some((rate, channels));
        } else if id == b"data" {
            let (rate, channels) = format.expect("fmt chunk before data");
            let samples = body
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| f32::from(i16::from_le_bytes(*pair)) / 32768.0)
                .collect();
            return Wav {
                rate,
                channels,
                samples,
            };
        }
        at += 8 + size + size % 2;
    }
    panic!("the WAV file has no data chunk");
}

fn default_model() -> PathBuf {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_default();
    ModelId::Base
        .spec()
        .path(&home.join(".oleafly").join("dictation").join("models"))
}

#[test]
#[ignore = "needs a downloaded Whisper model and a speech WAV: set OLEAFLY_DICTATION_WAV (16-bit PCM) and optionally OLEAFLY_DICTATION_MODEL and OLEAFLY_DICTATION_EXPECT"]
fn a_spoken_sentence_comes_back_as_text() {
    let wav_path =
        PathBuf::from(std::env::var_os("OLEAFLY_DICTATION_WAV").expect("OLEAFLY_DICTATION_WAV"));
    let model = std::env::var_os("OLEAFLY_DICTATION_MODEL")
        .map(PathBuf::from)
        .unwrap_or_else(default_model);
    assert!(model.is_file(), "no model at {}", model.display());
    let wav = read_wav(&std::fs::read(&wav_path).unwrap());
    let mut mono = Vec::new();
    downmix(&wav.samples, wav.channels, &mut mono);
    let mut resampler = Resampler::new(wav.rate);
    let mut audio = Vec::new();
    for sample in mono {
        resampler.push(sample, &mut audio);
    }
    let cache = ModelCache::new(Box::new(WhisperEngine));
    let text = cache
        .transcribe(
            &model,
            &audio,
            None,
            Some("en"),
            &Arc::new(AtomicBool::new(false)),
            &mut |_, _| {},
        )
        .unwrap();
    assert!(!text.trim().is_empty(), "Whisper returned no text");
    if let Ok(expected) = std::env::var("OLEAFLY_DICTATION_EXPECT") {
        let heard = text.to_lowercase();
        for word in expected.to_lowercase().split_whitespace() {
            assert!(heard.contains(word), "{word:?} missing from {text:?}");
        }
    }
}
