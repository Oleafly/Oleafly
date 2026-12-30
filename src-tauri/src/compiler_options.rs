use std::collections::BTreeMap;

use oleafly_core::compiler_options::{
    check, CheckedOption, CommandWord, Compiler, CompilerOptions, OptionsError,
};
use oleafly_core::engine_spec::EngineFlags;
use serde::Serialize;

use crate::app_error::AppError;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckedCompilerOptions {
    problem: Option<OptionsError>,
    options: Vec<CheckedOption>,
    command: Vec<CommandWord>,
}

fn compiler(id: &str) -> Result<Compiler, String> {
    Compiler::parse(id).ok_or_else(|| format!("unknown compiler \"{id}\""))
}

fn options_error(error: OptionsError) -> String {
    AppError::new(match error {
        OptionsError::OpenQuote => "tex.compiler_options_open_quote",
        OptionsError::TooLong => "tex.compiler_options_too_long",
    })
    .into()
}

pub(crate) fn active_distribution_kind() -> String {
    crate::tex_distro::resolve_latexmk()
        .map(|latexmk| crate::tex_distro::distribution_kind_for_tool(&latexmk))
        .unwrap_or_default()
}

fn checked(
    lines: &BTreeMap<String, String>,
    halt_on_error: bool,
    distribution_kind: &str,
) -> BTreeMap<&'static str, CheckedCompilerOptions> {
    let flags = EngineFlags {
        halt_on_error,
        ..EngineFlags::default()
    };
    let mut readable = CompilerOptions::default();
    let read: Vec<_> = Compiler::ALL
        .into_iter()
        .map(|compiler| {
            let line = lines.get(compiler.id()).map_or("", String::as_str);
            let options = check(compiler, line, distribution_kind);
            if options.is_ok() {
                let _ = readable.set(compiler, line);
            }
            (compiler, options)
        })
        .collect();
    read.into_iter()
        .map(|(compiler, options)| {
            let checked = CheckedCompilerOptions {
                problem: options.as_ref().err().copied(),
                options: options.unwrap_or_default(),
                command: readable.command(compiler, flags, distribution_kind),
            };
            (compiler.id(), checked)
        })
        .collect()
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| format!("compiler options task failed: {error}"))?
}

#[tauri::command]
pub async fn compiler_options() -> Result<CompilerOptions, String> {
    blocking(|| Ok(crate::config::compiler_options())).await
}

#[tauri::command]
pub async fn check_compiler_options(
    lines: BTreeMap<String, String>,
    halt_on_error: bool,
) -> Result<BTreeMap<&'static str, CheckedCompilerOptions>, String> {
    blocking(move || Ok(checked(&lines, halt_on_error, &active_distribution_kind()))).await
}

#[tauri::command]
pub async fn set_compiler_options(
    lines: BTreeMap<String, String>,
) -> Result<CompilerOptions, String> {
    blocking(move || {
        crate::config::update_compiler_options(|options| {
            lines
                .iter()
                .try_for_each(|(id, line)| options.set(compiler(id)?, line).map_err(options_error))
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_line_is_checked_together_and_an_open_quote_stays_out_of_the_command() {
        let lines = |latexmk: &str| {
            BTreeMap::from([
                ("latexmk".to_owned(), latexmk.to_owned()),
                ("pdflatex".to_owned(), "-8bit -shell-escape".to_owned()),
            ])
        };
        let yours = |checked: &CheckedCompilerOptions| -> Vec<String> {
            let words = checked.command.iter().filter(|word| word.yours);
            words.map(|word| word.text.clone()).collect()
        };
        let draft = checked(&lines("-silent"), true, "");
        assert_eq!(draft.len(), Compiler::ALL.len());
        assert_eq!(yours(&draft["pdflatex"]), ["-silent", "-latexoption=-8bit"]);
        assert_eq!(yours(&draft["xelatex"]), ["-silent"]);
        assert!(yours(&draft["tectonic"]).is_empty());
        assert_eq!(
            serde_json::to_value(&draft["pdflatex"].options).unwrap(),
            serde_json::json!([
                {"text": "-8bit", "use": "added"},
                {"text": "-shell-escape", "use": "runs_programs"}
            ])
        );
        let halts = |word: &CommandWord| word.text == "-halt-on-error";
        assert!(draft["xelatex"].command.iter().any(halts));

        let open = checked(&lines("-silent \""), false, "");
        assert_eq!(open["latexmk"].problem, Some(OptionsError::OpenQuote));
        assert_eq!(yours(&open["pdflatex"]), ["-latexoption=-8bit"]);
        assert!(!open["latexmk"].command.iter().any(halts));
        assert!(compiler("pdftex").is_err());
    }
}
