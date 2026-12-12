use std::borrow::Cow;

use serde_json::Value;
use tauri::ipc::InvokeBody;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum BodyError {
    TooLarge,
    TooLargeForJson,
    NotBytes,
}

/// The raw request body. Linux builds that fall back to `postMessage` IPC
/// deliver it as a JSON array of numbers.
pub(crate) fn body_bytes(
    body: &InvokeBody,
    max: usize,
    json_limit: usize,
) -> Result<Cow<'_, [u8]>, BodyError> {
    match body {
        InvokeBody::Raw(bytes) if bytes.len() > max => Err(BodyError::TooLarge),
        InvokeBody::Raw(bytes) => Ok(Cow::Borrowed(bytes.as_slice())),
        InvokeBody::Json(Value::Array(values)) if values.len() > json_limit => {
            Err(BodyError::TooLargeForJson)
        }
        InvokeBody::Json(Value::Array(values)) => values
            .iter()
            .map(|value| {
                value
                    .as_u64()
                    .and_then(|number| u8::try_from(number).ok())
                    .ok_or(BodyError::NotBytes)
            })
            .collect::<Result<Vec<u8>, BodyError>>()
            .map(Cow::Owned),
        InvokeBody::Json(_) => Err(BodyError::NotBytes),
    }
}
