use std::borrow::Cow;
use std::ops::Range;
use std::time::{Duration, Instant};

pub const SAMPLE_RATE: u32 = 16_000;
const RATE: usize = SAMPLE_RATE as usize;
pub const MAX_SAMPLES: usize = RATE * 600;
pub const WINDOW_SAMPLES: usize = RATE * 30;
const CUT_SEARCH_SAMPLES: usize = RATE * 5;
const CUT_FRAME_SAMPLES: usize = RATE / 50;
const VOICE_FRAME_SAMPLES: usize = RATE / 50;
const MIN_SPEECH_SAMPLES: usize = RATE * 3 / 10;
const ABOVE_FLOOR_DB: f32 = 6.0;
const SUSTAINED_FRAMES: usize = 4;
const MIN_VOICED_FRAMES: usize = 15;
pub const LEVEL_INTERVAL: Duration = Duration::from_millis(50);
const FLOOR_DB: f32 = -60.0;
const SILENCE_DB: f32 = -50.0;
const TARGET_PEAK: f32 = 0.9;
const MOST_GAIN: f32 = 30.0;

pub fn loudness(rms: f32) -> f32 {
    if rms <= 0.0 {
        return 0.0;
    }
    ((20.0 * rms.log10() - FLOOR_DB) / -FLOOR_DB).clamp(0.0, 1.0)
}

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let squares: f64 = samples
        .iter()
        .map(|sample| f64::from(*sample) * f64::from(*sample))
        .sum();
    (squares / samples.len() as f64).sqrt() as f32
}

pub struct Resampler {
    step: f64,
    emitted: u64,
    position: f64,
    sum: f64,
    weight: f64,
}

impl Resampler {
    pub fn new(input_rate: u32) -> Self {
        Self {
            step: f64::from(input_rate.max(1)) / f64::from(SAMPLE_RATE),
            emitted: 0,
            position: 0.0,
            sum: 0.0,
            weight: 0.0,
        }
    }

    fn boundary(&self) -> f64 {
        (self.emitted + 1) as f64 * self.step
    }

    pub fn push(&mut self, sample: f32, out: &mut Vec<f32>) {
        let value = f64::from(sample);
        let end = self.position + 1.0;
        let mut start = self.position;
        while end >= self.boundary() {
            let boundary = self.boundary();
            let part = boundary - start;
            self.sum += value * part;
            self.weight += part;
            let average = if self.weight > 0.0 {
                self.sum / self.weight
            } else {
                value
            };
            out.push(average as f32);
            self.sum = 0.0;
            self.weight = 0.0;
            self.emitted += 1;
            start = boundary;
        }
        let part = end - start;
        self.sum += value * part;
        self.weight += part;
        self.position = end;
    }
}

pub fn downmix(interleaved: &[f32], channels: u16, out: &mut Vec<f32>) {
    let channels = usize::from(channels.max(1));
    if channels == 1 {
        out.extend_from_slice(interleaved);
        return;
    }
    out.extend(
        interleaved
            .chunks_exact(channels)
            .map(|frame| frame.iter().sum::<f32>() / channels as f32),
    );
}

#[derive(Default)]
pub struct LevelMeter {
    squares: f64,
    count: u64,
    last: Option<Instant>,
}

impl LevelMeter {
    pub fn push(&mut self, samples: &[f32], now: Instant) -> Option<f32> {
        self.squares += samples
            .iter()
            .map(|sample| f64::from(*sample) * f64::from(*sample))
            .sum::<f64>();
        self.count += samples.len() as u64;
        let due = self
            .last
            .is_none_or(|last| now.saturating_duration_since(last) >= LEVEL_INTERVAL);
        if !due || self.count == 0 {
            return None;
        }
        let rms = (self.squares / self.count as f64).sqrt() as f32;
        self.squares = 0.0;
        self.count = 0;
        self.last = Some(now);
        Some(loudness(rms))
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CaptureStep {
    pub level: Option<f32>,
    pub elapsed_ms: u64,
    pub reached_limit: bool,
}

pub struct Capture {
    samples: Vec<f32>,
    resampler: Option<(u32, Resampler)>,
    meter: LevelMeter,
    scratch: Vec<f32>,
    limit: usize,
    limited: bool,
}

impl Default for Capture {
    fn default() -> Self {
        Self::with_limit(MAX_SAMPLES)
    }
}

impl Capture {
    pub fn with_limit(limit: usize) -> Self {
        Self {
            samples: Vec::new(),
            resampler: None,
            meter: LevelMeter::default(),
            scratch: Vec::new(),
            limit,
            limited: false,
        }
    }

    pub fn elapsed_ms(&self) -> u64 {
        self.samples.len() as u64 * 1000 / u64::from(SAMPLE_RATE)
    }

    pub fn accept(&mut self, block: &[f32], channels: u16, rate: u32, now: Instant) -> CaptureStep {
        if self.limited {
            return CaptureStep {
                level: None,
                elapsed_ms: self.elapsed_ms(),
                reached_limit: false,
            };
        }
        if self
            .resampler
            .as_ref()
            .is_none_or(|(known, _)| *known != rate)
        {
            self.resampler = Some((rate, Resampler::new(rate)));
        }
        self.scratch.clear();
        downmix(block, channels, &mut self.scratch);
        let level = self.meter.push(&self.scratch, now);
        if let Some((_, resampler)) = self.resampler.as_mut() {
            for sample in &self.scratch {
                resampler.push(*sample, &mut self.samples);
            }
        }
        let reached_limit = self.samples.len() >= self.limit;
        if reached_limit {
            self.samples.truncate(self.limit);
            self.limited = true;
        }
        CaptureStep {
            level,
            elapsed_ms: self.elapsed_ms(),
            reached_limit,
        }
    }

    pub fn samples_from(&self, start: usize) -> Vec<f32> {
        self.samples.get(start..).unwrap_or_default().to_vec()
    }

    pub fn into_samples(self) -> Vec<f32> {
        self.samples
    }
}

fn frame_decibels(frame: &[f32]) -> f32 {
    20.0 * rms(frame).max(1e-9).log10()
}

pub fn holds_speech(samples: &[f32]) -> bool {
    if samples.len() < MIN_SPEECH_SAMPLES {
        return false;
    }
    let levels: Vec<f32> = samples
        .chunks(VOICE_FRAME_SAMPLES)
        .map(frame_decibels)
        .collect();
    let mut sorted = levels.clone();
    sorted.sort_by(f32::total_cmp);
    let floor = sorted[sorted.len() / 10];
    let mut voiced = 0;
    let mut run = 0;
    for level in levels {
        if level > SILENCE_DB && level > floor + ABOVE_FLOOR_DB {
            run += 1;
            if run == SUSTAINED_FRAMES {
                voiced += SUSTAINED_FRAMES;
            } else if run > SUSTAINED_FRAMES {
                voiced += 1;
            }
        } else {
            run = 0;
        }
    }
    voiced >= MIN_VOICED_FRAMES
}

pub fn leveled(samples: &[f32]) -> Cow<'_, [f32]> {
    let peak = samples
        .iter()
        .fold(0.0_f32, |peak, sample| peak.max(sample.abs()));
    if peak <= 0.0 || peak >= TARGET_PEAK / 2.0 {
        return Cow::Borrowed(samples);
    }
    let gain = (TARGET_PEAK / peak).min(MOST_GAIN);
    Cow::Owned(samples.iter().map(|sample| sample * gain).collect())
}

pub fn chunk_ranges(samples: &[f32]) -> Vec<Range<usize>> {
    chunk_ranges_with(
        samples,
        WINDOW_SAMPLES,
        CUT_SEARCH_SAMPLES,
        CUT_FRAME_SAMPLES,
    )
}

fn chunk_ranges_with(
    samples: &[f32],
    window: usize,
    search: usize,
    frame: usize,
) -> Vec<Range<usize>> {
    let mut ranges = Vec::new();
    let mut start = 0;
    while samples.len() - start > window {
        let end = start + window;
        let from = end.saturating_sub(search).max(start + frame);
        let cut = quietest_cut(samples, from, end, frame);
        ranges.push(start..cut);
        start = cut;
    }
    if start < samples.len() {
        ranges.push(start..samples.len());
    }
    ranges
}

fn quietest_cut(samples: &[f32], from: usize, to: usize, frame: usize) -> usize {
    let mut best = to;
    let mut quietest = f32::INFINITY;
    let mut at = from;
    while at + frame <= to {
        let energy = rms(&samples[at..at + frame]);
        if energy < quietest {
            quietest = energy;
            best = at + frame / 2;
        }
        at += frame;
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(rate: u32, seconds: f32, amplitude: f32) -> Vec<f32> {
        let count = (rate as f32 * seconds) as usize;
        (0..count)
            .map(|index| {
                amplitude * (index as f32 * 440.0 * std::f32::consts::TAU / rate as f32).sin()
            })
            .collect()
    }

    fn resample(input: &[f32], rate: u32) -> Vec<f32> {
        let mut resampler = Resampler::new(rate);
        let mut out = Vec::new();
        for sample in input {
            resampler.push(*sample, &mut out);
        }
        out
    }

    #[test]
    fn resampling_keeps_the_duration_for_common_device_rates() {
        for rate in [8_000, 16_000, 22_050, 44_100, 48_000, 96_000] {
            let input = vec![0.25; rate as usize * 2];
            let out = resample(&input, rate);
            assert!(
                out.len().abs_diff(32_000) <= 1,
                "{rate} Hz gave {} samples",
                out.len()
            );
            assert!(out.iter().all(|sample| (sample - 0.25).abs() < 1e-5));
        }
    }

    #[test]
    fn resampling_at_the_target_rate_passes_samples_through() {
        let input: Vec<f32> = (0..100).map(|index| index as f32 / 100.0).collect();
        let out = resample(&input, SAMPLE_RATE);
        assert_eq!(out.len(), input.len());
        for (left, right) in out.iter().zip(&input) {
            assert!((left - right).abs() < 1e-6);
        }
    }

    #[test]
    fn downsampling_averages_each_output_window() {
        let input = [1.0, 3.0, 5.0, 7.0, 9.0, 11.0];
        assert_eq!(resample(&input, 48_000), [3.0, 9.0]);
        let uneven = resample(&[0.0, 1.0, 0.0, 1.0], 32_000);
        assert_eq!(uneven, [0.5, 0.5]);
    }

    #[test]
    fn resampling_across_blocks_matches_one_pass() {
        let input = tone(44_100, 0.3, 0.5);
        let whole = resample(&input, 44_100);
        let mut resampler = Resampler::new(44_100);
        let mut pieces = Vec::new();
        for block in input.chunks(441) {
            for sample in block {
                resampler.push(*sample, &mut pieces);
            }
        }
        assert_eq!(whole, pieces);
    }

    #[test]
    fn downmixing_averages_the_channels_of_each_frame() {
        let mut out = Vec::new();
        downmix(&[1.0, 3.0, -1.0, 1.0], 2, &mut out);
        assert_eq!(out, [2.0, 0.0]);
        out.clear();
        downmix(&[0.5, 0.25], 1, &mut out);
        assert_eq!(out, [0.5, 0.25]);
        out.clear();
        downmix(&[0.5, 0.25], 0, &mut out);
        assert_eq!(out, [0.5, 0.25]);
    }

    #[test]
    fn loudness_maps_sixty_decibels_onto_zero_to_one() {
        assert_eq!(loudness(0.0), 0.0);
        assert_eq!(loudness(1.0), 1.0);
        assert_eq!(loudness(2.0), 1.0);
        assert!((loudness(0.001) - 0.0).abs() < 1e-6);
        assert!((loudness(0.031_622_776) - 0.5).abs() < 1e-3);
    }

    #[test]
    fn the_meter_reports_at_most_twenty_levels_a_second() {
        let start = Instant::now();
        let mut meter = LevelMeter::default();
        let block = [0.5_f32; 160];
        assert!(meter.push(&block, start).is_some());
        assert_eq!(meter.push(&block, start + Duration::from_millis(10)), None);
        assert_eq!(meter.push(&block, start + Duration::from_millis(49)), None);
        let level = meter
            .push(&block, start + Duration::from_millis(50))
            .unwrap();
        assert!((level - loudness(0.5)).abs() < 1e-5);
        assert_eq!(meter.push(&[], start + Duration::from_millis(200)), None);
    }

    #[test]
    fn a_capture_resamples_downmixes_and_counts_time() {
        let mut capture = Capture::default();
        let stereo: Vec<f32> = tone(48_000, 0.5, 0.5)
            .into_iter()
            .flat_map(|sample| [sample, sample])
            .collect();
        let step = capture.accept(&stereo, 2, 48_000, Instant::now());
        assert!(step.level.is_some());
        assert_eq!(step.elapsed_ms, 500);
        assert!(!step.reached_limit);
        assert_eq!(capture.into_samples().len(), 8_000);
    }

    #[test]
    fn a_capture_follows_a_device_that_changes_rate() {
        let mut capture = Capture::default();
        let now = Instant::now();
        capture.accept(&[0.1; 4_800], 1, 48_000, now);
        capture.accept(&[0.1; 1_600], 1, 16_000, now);
        assert_eq!(capture.into_samples().len(), 3_200);
    }

    #[test]
    fn a_capture_stops_at_its_limit_and_says_so_once() {
        let mut capture = Capture::with_limit(1_000);
        let now = Instant::now();
        let first = capture.accept(&[0.1; 800], 1, 16_000, now);
        assert!(!first.reached_limit);
        let second = capture.accept(&[0.1; 800], 1, 16_000, now);
        assert!(second.reached_limit);
        let third = capture.accept(&[0.1; 800], 1, 16_000, now);
        assert!(!third.reached_limit);
        assert_eq!(third.level, None);
        assert_eq!(third.elapsed_ms, 62);
        assert_eq!(capture.into_samples().len(), 1_000);
    }

    #[test]
    fn the_default_limit_is_ten_minutes() {
        assert_eq!(MAX_SAMPLES, 16_000 * 60 * 10);
    }

    fn noise(seconds: f32, amplitude: f32) -> Vec<f32> {
        let mut state = 0x2545_f491_u32;
        (0..(RATE as f32 * seconds) as usize)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                amplitude * (state as f32 / u32::MAX as f32 * 2.0 - 1.0)
            })
            .collect()
    }

    #[test]
    fn steady_room_noise_and_short_clicks_hold_no_speech() {
        assert!(!holds_speech(&noise(6.0, 0.01)));
        assert!(!holds_speech(&noise(6.0, 0.003)));
        let mut clicks = noise(6.0, 0.003);
        for start in (0..clicks.len() - 320).step_by(RATE / 3) {
            for sample in &mut clicks[start..start + 320] {
                *sample += 0.4;
            }
        }
        assert!(!holds_speech(&clicks));
        let mut talk = noise(4.0, 0.003);
        let word = tone(SAMPLE_RATE, 0.4, 0.05);
        talk[RATE..RATE + word.len()]
            .iter_mut()
            .zip(&word)
            .for_each(|(sample, voice)| *sample += voice);
        assert!(holds_speech(&talk));
    }

    #[test]
    fn silence_and_short_clips_hold_no_speech() {
        assert!(!holds_speech(&[]));
        assert!(!holds_speech(&vec![0.0; RATE * 2]));
        assert!(!holds_speech(&vec![0.001; RATE * 2]));
        assert!(!holds_speech(&tone(SAMPLE_RATE, 0.2, 0.5)));
        let mut speech = vec![0.0; RATE];
        speech.extend(tone(SAMPLE_RATE, 0.4, 0.3));
        assert!(holds_speech(&speech));
        let mut click = vec![0.0; RATE];
        click.extend(tone(SAMPLE_RATE, 0.2, 0.3));
        click.extend(vec![0.0; RATE]);
        assert!(!holds_speech(&click));
    }

    #[test]
    fn quiet_speech_is_raised_to_a_normal_level_and_loud_speech_is_left_alone() {
        let quiet = tone(SAMPLE_RATE, 0.2, 0.05);
        let raised = leveled(&quiet);
        let peak = raised
            .iter()
            .fold(0.0_f32, |peak, sample| peak.max(sample.abs()));
        assert!((peak - TARGET_PEAK).abs() < 1e-3, "{peak}");
        let whisper = tone(SAMPLE_RATE, 0.2, 0.001);
        let capped = leveled(&whisper);
        let peak = capped
            .iter()
            .fold(0.0_f32, |peak, sample| peak.max(sample.abs()));
        assert!((peak - 0.001 * MOST_GAIN).abs() < 1e-3, "{peak}");
        let loud = tone(SAMPLE_RATE, 0.2, 0.6);
        assert!(matches!(leveled(&loud), Cow::Borrowed(_)));
        assert!(matches!(leveled(&[0.0; 160]), Cow::Borrowed(_)));
    }

    #[test]
    fn a_short_recording_is_one_chunk() {
        let samples = vec![0.1; RATE * 12];
        let whole = chunk_ranges(&samples);
        assert_eq!(whole.len(), 1);
        assert_eq!(whole[0], 0..samples.len());
        assert!(chunk_ranges(&[]).is_empty());
        let exact = chunk_ranges(&vec![0.1; WINDOW_SAMPLES]);
        assert_eq!(exact.len(), 1);
        assert_eq!(exact[0], 0..WINDOW_SAMPLES);
    }

    #[test]
    fn long_recordings_split_at_the_quietest_moment_before_each_window_ends() {
        let mut samples = vec![0.5; RATE * 70];
        let pause = RATE * 27;
        samples[pause..pause + RATE / 5].fill(0.0);
        let ranges = chunk_ranges(&samples);
        assert_eq!(ranges.len(), 3);
        assert!(ranges[0].end > pause && ranges[0].end < pause + RATE / 5);
        for pair in ranges.windows(2) {
            assert_eq!(pair[0].end, pair[1].start);
        }
        assert_eq!(ranges.last().unwrap().end, samples.len());
        assert!(ranges.iter().all(|range| range.len() <= WINDOW_SAMPLES));
    }

    #[test]
    fn a_ten_minute_recording_needs_at_least_twenty_windows() {
        let samples = vec![0.2; MAX_SAMPLES];
        let ranges = chunk_ranges(&samples);
        assert!(ranges.len() >= 20);
        assert!(ranges
            .iter()
            .all(|range| !range.is_empty() && range.len() <= WINDOW_SAMPLES));
        assert_eq!(ranges.iter().map(Range::len).sum::<usize>(), MAX_SAMPLES);
    }

    #[test]
    fn a_cut_without_a_full_frame_falls_on_the_window_end() {
        assert_eq!(quietest_cut(&[0.0; 10], 8, 10, 4), 10);
        assert_eq!(
            chunk_ranges_with(&[0.1; 25], 10, 3, 2),
            [0..8, 8..16, 16..25]
        );
    }
}
