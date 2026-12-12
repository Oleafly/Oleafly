use std::sync::mpsc;
use std::thread::JoinHandle;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{ErrorKind, FromSample, SampleFormat, SizedSample};

use crate::failure::DictationFailure;
use crate::session::{AudioBlock, AudioSink, InputDevice, InterruptSink, Microphone, Recording};

const OPEN_TIMEOUT: Duration = Duration::from_secs(10);

pub struct CpalMicrophone;

fn denied_message(text: &str) -> bool {
    let text = text.to_ascii_lowercase();
    text.contains("0x80070005") || text.contains("access is denied")
}

fn failure(error: &cpal::Error) -> DictationFailure {
    match error.kind() {
        ErrorKind::PermissionDenied => DictationFailure::MicrophoneDenied,
        ErrorKind::DeviceNotAvailable | ErrorKind::HostUnavailable => {
            DictationFailure::NoMicrophone
        }
        _ if cfg!(windows) && denied_message(&error.to_string()) => {
            DictationFailure::MicrophoneDenied
        }
        _ => DictationFailure::failed(format!("The microphone could not be opened: {error}")),
    }
}

impl Microphone for CpalMicrophone {
    fn devices(&self) -> Result<Vec<InputDevice>, DictationFailure> {
        let devices = cpal::default_host()
            .input_devices()
            .map_err(|error| failure(&error))?;
        Ok(devices
            .filter_map(|device| {
                let id = device.id().ok()?.to_string();
                Some(InputDevice {
                    id,
                    name: device.to_string(),
                })
            })
            .collect())
    }

    fn open(
        &self,
        device: Option<&str>,
        audio: AudioSink,
        interrupted: InterruptSink,
    ) -> Result<Box<dyn Recording>, DictationFailure> {
        permission::require()?;
        let wanted = device.map(str::to_string);
        let (ready_sender, ready) = mpsc::sync_channel(1);
        let (stop, stopped) = mpsc::channel::<()>();
        let worker = std::thread::Builder::new()
            .name("oleafly-dictation-capture".into())
            .spawn(
                move || match start_stream(wanted.as_deref(), audio, interrupted) {
                    Ok(stream) => {
                        let _ = ready_sender.send(Ok(()));
                        let _ = stopped.recv();
                        drop(stream);
                    }
                    Err(failure) => {
                        let _ = ready_sender.send(Err(failure));
                    }
                },
            )
            .map_err(|error| {
                DictationFailure::failed(format!("The microphone could not be started: {error}"))
            })?;
        match ready.recv_timeout(OPEN_TIMEOUT) {
            Ok(Ok(())) => Ok(Box::new(CpalRecording {
                stop,
                worker: Some(worker),
            })),
            Ok(Err(failure)) => {
                let _ = worker.join();
                Err(failure)
            }
            Err(_) => Err(DictationFailure::failed(
                "The microphone did not start in time.",
            )),
        }
    }
}

struct CpalRecording {
    stop: mpsc::Sender<()>,
    worker: Option<JoinHandle<()>>,
}

impl Recording for CpalRecording {
    fn stop(mut self: Box<Self>) {
        let _ = self.stop.send(());
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

fn start_stream(
    wanted: Option<&str>,
    audio: AudioSink,
    interrupted: InterruptSink,
) -> Result<cpal::Stream, DictationFailure> {
    let host = cpal::default_host();
    let chosen = wanted
        .and_then(|id| id.parse::<cpal::DeviceId>().ok())
        .and_then(|id| host.device_by_id(&id));
    let device = chosen
        .or_else(|| host.default_input_device())
        .ok_or(DictationFailure::NoMicrophone)?;
    let supported = device
        .default_input_config()
        .map_err(|error| failure(&error))?;
    let config = supported.config();
    let stream = match supported.sample_format() {
        SampleFormat::F32 => input::<f32>(&device, config, audio, interrupted),
        SampleFormat::I16 => input::<i16>(&device, config, audio, interrupted),
        SampleFormat::U16 => input::<u16>(&device, config, audio, interrupted),
        SampleFormat::I32 => input::<i32>(&device, config, audio, interrupted),
        SampleFormat::U32 => input::<u32>(&device, config, audio, interrupted),
        SampleFormat::I8 => input::<i8>(&device, config, audio, interrupted),
        SampleFormat::U8 => input::<u8>(&device, config, audio, interrupted),
        SampleFormat::F64 => input::<f64>(&device, config, audio, interrupted),
        other => Err(DictationFailure::failed(format!(
            "The microphone records in a format dictation cannot read ({other})."
        ))),
    }?;
    stream.play().map_err(|error| failure(&error))?;
    Ok(stream)
}

fn input<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    mut audio: AudioSink,
    mut interrupted: InterruptSink,
) -> Result<cpal::Stream, DictationFailure>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let channels = config.channels;
    let rate = config.sample_rate;
    let mut converted: Vec<f32> = Vec::new();
    device
        .build_input_stream::<T, _, _>(
            config,
            move |data: &[T], _| {
                converted.clear();
                converted.extend(data.iter().map(|sample| f32::from_sample_(*sample)));
                audio(AudioBlock {
                    samples: &converted,
                    channels,
                    rate,
                });
            },
            move |error| {
                if error.kind() != ErrorKind::DeviceChanged {
                    interrupted(error.to_string());
                }
            },
            None,
        )
        .map_err(|error| failure(&error))
}

#[cfg(target_os = "macos")]
mod permission {
    use std::sync::mpsc;

    use objc2::msg_send;
    use objc2::runtime::{AnyClass, Bool};
    use objc2_foundation::NSString;

    use crate::failure::DictationFailure;

    #[link(name = "AVFoundation", kind = "framework")]
    extern "C" {}

    const NOT_DETERMINED: isize = 0;
    const AUTHORIZED: isize = 3;

    pub fn require() -> Result<(), DictationFailure> {
        let Some(class) = AnyClass::get(c"AVCaptureDevice") else {
            return Ok(());
        };
        let media = NSString::from_str("soun");
        // SAFETY: `authorizationStatusForMediaType:` is a class method of AVCaptureDevice that
        // takes an AVMediaType (an NSString) and returns an NSInteger.
        let status: isize = unsafe { msg_send![class, authorizationStatusForMediaType: &*media] };
        match status {
            AUTHORIZED => Ok(()),
            NOT_DETERMINED if ask(class, &media) => Ok(()),
            _ => Err(DictationFailure::MicrophoneDenied),
        }
    }

    fn ask(class: &AnyClass, media: &NSString) -> bool {
        let (answer, answered) = mpsc::sync_channel(1);
        let handler = block2::RcBlock::new(move |granted: Bool| {
            let _ = answer.try_send(granted.as_bool());
        });
        // SAFETY: `requestAccessForMediaType:completionHandler:` takes an AVMediaType and a
        // block of type `void (^)(BOOL)`, which the handler above matches; the block is
        // reference counted, so it outlives this call.
        unsafe {
            let _: () = msg_send![
                class,
                requestAccessForMediaType: media,
                completionHandler: &*handler
            ];
        }
        answered.recv().unwrap_or(false)
    }
}

#[cfg(not(target_os = "macos"))]
mod permission {
    use crate::failure::DictationFailure;

    pub fn require() -> Result<(), DictationFailure> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_access_errors_read_as_a_denied_microphone() {
        assert!(denied_message("WASAPI error 0x80070005"));
        assert!(denied_message("Access is denied. (os error 5)"));
        assert!(!denied_message("The device is in use"));
    }

    #[test]
    fn cpal_errors_map_onto_dictation_failures() {
        assert_eq!(
            failure(&cpal::Error::new(ErrorKind::PermissionDenied)),
            DictationFailure::MicrophoneDenied
        );
        assert_eq!(
            failure(&cpal::Error::new(ErrorKind::DeviceNotAvailable)),
            DictationFailure::NoMicrophone
        );
        assert_eq!(
            failure(&cpal::Error::new(ErrorKind::HostUnavailable)),
            DictationFailure::NoMicrophone
        );
        assert!(matches!(
            failure(&cpal::Error::new(ErrorKind::DeviceBusy)),
            DictationFailure::Failed { .. }
        ));
    }
}
