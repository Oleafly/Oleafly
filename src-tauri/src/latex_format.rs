use std::path::PathBuf;

use oleafly_core::latex_format::{format_latex, LatexFormatError, LatexFormatOptions};

#[tauri::command]
pub async fn format_latex_source(
    path: String,
    text: String,
    options: LatexFormatOptions,
) -> Result<String, LatexFormatError> {
    tauri::async_runtime::spawn_blocking(move || {
        format_latex(&text, &PathBuf::from(path), &options)
    })
    .await
    .unwrap_or(Err(LatexFormatError::Failed))
}
