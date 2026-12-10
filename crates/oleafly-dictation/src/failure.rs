use serde::Serialize;

use crate::models::ModelId;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum DictationFailure {
    MicrophoneDenied,
    NoMicrophone,
    #[serde(rename_all = "camelCase")]
    ModelMissing {
        model: ModelId,
        bytes: u64,
    },
    Busy,
    NotRecording,
    Cancelled,
    Failed {
        message: String,
    },
}

impl DictationFailure {
    pub fn failed(message: impl Into<String>) -> Self {
        Self::Failed {
            message: message.into(),
        }
    }
}

impl std::fmt::Display for DictationFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::MicrophoneDenied => f.write_str("Microphone access is off."),
            Self::NoMicrophone => f.write_str("No microphone was found."),
            Self::ModelMissing { model, .. } => {
                write!(
                    f,
                    "The {} dictation model is not downloaded.",
                    model.as_str()
                )
            }
            Self::Busy => f.write_str("Dictation is already running."),
            Self::NotRecording => f.write_str("Dictation is not recording."),
            Self::Cancelled => f.write_str("Dictation was cancelled."),
            Self::Failed { message } => f.write_str(message),
        }
    }
}

impl std::error::Error for DictationFailure {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failures_serialize_to_the_codes_the_composer_reads() {
        let missing = DictationFailure::ModelMissing {
            model: ModelId::Small,
            bytes: 7,
        };
        assert_eq!(
            serde_json::to_value(&missing).unwrap(),
            serde_json::json!({ "code": "modelMissing", "model": "small", "bytes": 7 })
        );
        assert_eq!(
            serde_json::to_value(DictationFailure::MicrophoneDenied).unwrap(),
            serde_json::json!({ "code": "microphoneDenied" })
        );
        assert_eq!(
            serde_json::to_value(DictationFailure::failed("boom")).unwrap(),
            serde_json::json!({ "code": "failed", "message": "boom" })
        );
    }

    #[test]
    fn failures_read_as_sentences() {
        assert_eq!(
            DictationFailure::NoMicrophone.to_string(),
            "No microphone was found."
        );
        assert_eq!(
            DictationFailure::ModelMissing {
                model: ModelId::Base,
                bytes: 1
            }
            .to_string(),
            "The base dictation model is not downloaded."
        );
        assert_eq!(DictationFailure::failed("x").to_string(), "x");
        for failure in [
            DictationFailure::MicrophoneDenied,
            DictationFailure::Busy,
            DictationFailure::NotRecording,
            DictationFailure::Cancelled,
        ] {
            assert!(failure.to_string().ends_with('.'));
        }
    }
}
