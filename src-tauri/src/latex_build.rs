use std::path::{Path, PathBuf};
use std::sync::Arc;

use oleafly_core::latex_build::{
    add_latexmk_options, project_latexmkrc, wrap_latexmk_main, BuildPlaces, BuildStep, LatexBuild,
    LatexRecipe, RecipeError,
};

use crate::app_error::AppError;
use crate::document_engine::{EngineDescriptor, LatexmkFlavor};
use crate::project::ProjectMeta;

pub(crate) fn describe(descriptor: &mut EngineDescriptor, meta: &ProjectMeta) {
    if descriptor.source_format == "latex" {
        descriptor.latex_build = meta.latex_build.clone().filter(|build| !build.is_empty());
    }
}

pub(crate) fn for_compile(meta: &ProjectMeta) -> Result<Option<Arc<LatexRecipe>>, String> {
    let Some(recipe) = meta
        .latex_build
        .as_ref()
        .and_then(LatexBuild::active_recipe)
    else {
        return Ok(None);
    };
    if recipe.runs_programs() {
        if meta.engine != "latexmk" {
            return Err(AppError::new("tex.recipe_needs_system_tex")
                .param("recipe", &recipe.name)
                .into());
        }
        if !meta.allow_shell_escape {
            return Err(AppError::new("tex.recipe_needs_permission")
                .param("recipe", &recipe.name)
                .into());
        }
    }
    Ok(recipe.changes_latexmk().then(|| Arc::new(recipe.clone())))
}

pub(crate) fn drop_programs(meta: &mut ProjectMeta) {
    let runs_programs = meta
        .latex_build
        .as_ref()
        .and_then(LatexBuild::active_recipe)
        .is_some_and(LatexRecipe::runs_programs);
    if let (true, Some(build)) = (runs_programs, meta.latex_build.as_mut()) {
        build.active = None;
    }
}

pub(crate) fn code_only(recipe: Option<&Arc<LatexRecipe>>) -> Option<Arc<LatexRecipe>> {
    let recipe = recipe?;
    recipe.first_code()?;
    Some(Arc::new(LatexRecipe {
        name: recipe.name.clone(),
        run_first: recipe.run_first.clone(),
        ..LatexRecipe::default()
    }))
}

pub(crate) fn recipe_error(error: RecipeError) -> String {
    let (code, value) = match error {
        RecipeError::NoName => ("tex.recipe_no_name", String::new()),
        RecipeError::DuplicateName(name) => ("tex.recipe_duplicate", name),
        RecipeError::TooLarge(name) => ("tex.recipe_too_large", name),
        RecipeError::NoSteps(name) => ("tex.recipe_no_steps", name),
        RecipeError::OpenQuote(line) => ("tex.recipe_open_quote", line),
        RecipeError::UnsafePdf(path) => ("tex.recipe_pdf_path", path),
    };
    AppError::new(code).param("value", value).into()
}

pub(crate) struct LatexmkJob<'a> {
    pub args: &'a mut Vec<String>,
    pub working_dir: &'a Path,
    pub project_dir: &'a Path,
    pub flavor: LatexmkFlavor,
}

pub(crate) fn latexmk_with(
    job: LatexmkJob<'_>,
    recipe: &LatexRecipe,
) -> Result<Option<String>, String> {
    let latexmkrc = if recipe.use_latexmkrc {
        let found = project_latexmkrc(&[job.working_dir, job.project_dir]).ok_or_else(|| {
            String::from(AppError::new("tex.recipe_no_latexmkrc").param("recipe", &recipe.name))
        })?;
        Some(rc_argument(&found, job.working_dir)?)
    } else {
        None
    };
    add_latexmk_options(
        job.args,
        latexmkrc.as_deref(),
        &job.flavor.latexmk_args(),
        recipe.latexmk_arguments().map_err(recipe_error)?,
    );
    Ok(recipe
        .first_code()
        .and_then(|code| wrap_latexmk_main(job.args, code)))
}

fn rc_argument(latexmkrc: &Path, working_dir: &Path) -> Result<String, String> {
    if let Ok(relative) = latexmkrc.strip_prefix(working_dir) {
        return Ok(relative.to_string_lossy().replace('\\', "/"));
    }
    oleafly_core::engine_spec::latexmk_owned_path_text(
        latexmkrc,
        cfg!(windows),
        &oleafly_core::short_path_name,
    )
    .ok_or_else(|| {
        AppError::new("tex.latexmk_path_characters")
            .param("path", latexmkrc.display())
            .into()
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RecipeSteps {
    pub steps: Vec<BuildStep>,
    pub places: BuildPlaces,
    pub pdf: Option<PathBuf>,
}

pub(crate) fn steps_for(
    recipe: &LatexRecipe,
    places: BuildPlaces,
) -> Result<Option<RecipeSteps>, String> {
    if !recipe.runs_steps() {
        return Ok(None);
    }
    Ok(Some(RecipeSteps {
        steps: recipe.steps_for(&places).map_err(recipe_error)?,
        pdf: recipe.pdf.as_ref().map(|pdf| places.project.join(pdf)),
        places,
    }))
}

pub(crate) fn step_program(
    step: &BuildStep,
    working_dir: &Path,
    project_dir: &Path,
    beside: &Path,
) -> Result<PathBuf, String> {
    let missing = || {
        String::from(AppError::new("tex.recipe_program_missing").param("program", &step.program))
    };
    if step.names_a_file() {
        return [working_dir, project_dir]
            .iter()
            .map(|folder| folder.join(&step.program))
            .find(|path| path.is_file())
            .ok_or_else(missing);
    }
    program_on_path(&step.program, project_dir, beside).ok_or_else(missing)
}

fn program_on_path(program: &str, project_dir: &Path, beside: &Path) -> Option<PathBuf> {
    let path = crate::biber_toolchain::compile_path_env_for(beside, project_dir);
    std::env::split_paths(&path)
        .filter(|folder| folder.is_absolute())
        .find_map(|folder| {
            let exact = folder.join(program);
            let runnable = !cfg!(windows) || exact.extension().is_some();
            if runnable && exact.is_file() {
                return Some(exact);
            }
            oleafly_core::tex_distro::find_tool_in_dir(&folder, program)
        })
}

pub(crate) fn require_bibliography_program(
    program: &str,
    project_dir: &Path,
    latexmk: &Path,
) -> Result<(), String> {
    match program_on_path(program, project_dir, latexmk) {
        Some(_) => Ok(()),
        None => Err(AppError::new("tex.bib_program_missing")
            .param("program", program)
            .into()),
    }
}

const SIDE_FILES: [&str; 2] = ["synctex.gz", "log"];

pub(crate) fn adopt_step_output(
    steps: &RecipeSteps,
    working_dir: &Path,
    pdf: &Path,
    started: std::time::SystemTime,
    failed: bool,
) -> std::io::Result<bool> {
    let Some(found) = built_pdf(steps, working_dir, pdf, started, failed) else {
        return Ok(false);
    };
    if found != pdf {
        std::fs::copy(&found, pdf)?;
    }
    for extension in SIDE_FILES {
        let kept = pdf.with_extension(extension);
        let stem = steps.places.main_stem();
        let beside = found.with_extension(extension);
        let in_build = steps.places.out_dir.join(format!("{stem}.{extension}"));
        let source = [beside, in_build]
            .into_iter()
            .find(|path| *path != kept && path.is_file());
        if let Some(source) = source {
            std::fs::copy(source, kept)?;
        }
    }
    Ok(true)
}

fn built_pdf(
    steps: &RecipeSteps,
    working_dir: &Path,
    pdf: &Path,
    started: std::time::SystemTime,
    failed: bool,
) -> Option<PathBuf> {
    let started = started
        .checked_sub(std::time::Duration::from_secs(2))
        .unwrap_or(started);
    let is_new = |path: &PathBuf| {
        std::fs::metadata(path)
            .and_then(|metadata| metadata.modified())
            .is_ok_and(|modified| modified >= started)
    };
    let counts = |path: &PathBuf| path.is_file() && (!failed || is_new(path));
    if let Some(named) = &steps.pdf {
        return Some(named.clone()).filter(counts);
    }
    let file = format!("{}.pdf", steps.places.main_stem());
    let in_build = steps.places.out_dir.join(&file);
    if counts(&in_build) {
        return Some(in_build);
    }
    let main_folder = steps.places.main.parent().map(|folder| folder.join(&file));
    [
        Some(pdf.to_owned()),
        Some(working_dir.join(&file)),
        main_folder,
    ]
    .into_iter()
    .flatten()
    .find(is_new)
}

#[tauri::command]
pub async fn set_latex_build(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    build: LatexBuild,
) -> Result<ProjectMeta, String> {
    change(app, state, project_id, move |current| {
        *current = LatexBuild {
            extra: std::mem::take(&mut current.extra),
            ..build
        };
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn set_latex_recipe(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    name: Option<String>,
) -> Result<ProjectMeta, String> {
    change(app, state, project_id, move |current| {
        current.active = name;
        Ok(())
    })
    .await
}

async fn change(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    update: impl FnOnce(&mut LatexBuild) -> Result<(), String> + Send + 'static,
) -> Result<ProjectMeta, String> {
    crate::collab::settings::refuse_server_viewer(&project_id)?;
    let _guard = state.compile_lock.lock().await;
    let owned = project_id.clone();
    let meta = tauri::async_runtime::spawn_blocking(move || {
        crate::project::update_latex_build_unlocked(&owned, update)
    })
    .await
    .map_err(|error| error.to_string())??;
    let _ = crate::project::publish_project_state_changed(
        &app,
        &state,
        &project_id,
        meta.clone(),
        "engine-changed",
        false,
        crate::project::project_mutation_generation(project_id.clone()).ok(),
    );
    Ok(meta)
}

#[cfg(test)]
#[path = "latex_build_tests.rs"]
mod tests;
