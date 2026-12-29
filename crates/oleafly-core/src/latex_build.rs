use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Deserializer, Serialize};

pub const MAX_RECIPES: usize = 32;
pub const MAX_STEPS: usize = 32;
pub const MAX_RUN_FIRST_BYTES: usize = 16 * 1024;
pub const MAX_LINE_BYTES: usize = 4 * 1024;
pub const MAX_NAME_CHARS: usize = 60;

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq, Eq)]
pub struct LatexBuild {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recipes: Vec<LatexRecipe>,
    #[serde(flatten)]
    pub extra: HashMap<String, serde_json::Value>,
}

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq, Eq)]
pub struct LatexRecipe {
    #[serde(default)]
    pub name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub run_first: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub use_latexmkrc: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub arguments: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub use_steps: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pdf: Option<String>,
    #[serde(flatten)]
    pub extra: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RecipeError {
    NoName,
    DuplicateName(String),
    TooLarge(String),
    NoSteps(String),
    OpenQuote(String),
    UnsafePdf(String),
}

pub fn lenient_latex_build<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<LatexBuild>, D::Error> {
    let value = Option::<serde_json::Value>::deserialize(deserializer)?;
    Ok(value.and_then(|value| serde_json::from_value(value).ok()))
}

impl LatexBuild {
    pub fn is_empty(&self) -> bool {
        self.active.is_none() && self.recipes.is_empty() && self.extra.is_empty()
    }

    pub fn active_recipe(&self) -> Option<&LatexRecipe> {
        let active = self.active.as_deref()?;
        self.recipes.iter().find(|recipe| recipe.name == active)
    }

    pub fn checked(mut self) -> Result<Self, RecipeError> {
        if self.recipes.len() > MAX_RECIPES {
            return Err(RecipeError::TooLarge(String::new()));
        }
        let mut names = Vec::new();
        for recipe in &mut self.recipes {
            recipe.check()?;
            if names.contains(&recipe.name) {
                return Err(RecipeError::DuplicateName(recipe.name.clone()));
            }
            names.push(recipe.name.clone());
        }
        self.active = self
            .active
            .map(|active| active.trim().to_owned())
            .filter(|active| names.contains(active));
        Ok(self)
    }
}

impl LatexRecipe {
    pub fn runs_steps(&self) -> bool {
        self.use_steps && self.step_lines().next().is_some()
    }

    pub fn runs_programs(&self) -> bool {
        self.use_steps || self.use_latexmkrc || !self.arguments.trim().is_empty()
    }

    pub fn first_code(&self) -> Option<&str> {
        let code = self.run_first.trim();
        (!self.use_steps && !code.is_empty()).then_some(code)
    }

    pub fn changes_latexmk(&self) -> bool {
        self.runs_programs() || self.first_code().is_some()
    }

    pub fn identity(&self) -> String {
        let text = serde_json::to_string(&(
            self.first_code(),
            self.use_latexmkrc,
            &self.arguments,
            self.use_steps,
            &self.steps,
            &self.pdf,
        ))
        .unwrap_or_default();
        crate::content::ContentHash::digest(text.as_bytes()).to_string()
    }

    fn step_lines(&self) -> impl Iterator<Item = &str> {
        self.steps
            .iter()
            .map(|line| line.trim())
            .filter(|line| !line.is_empty() && !line.starts_with('#'))
    }

    pub fn steps_for(&self, places: &BuildPlaces) -> Result<Vec<BuildStep>, RecipeError> {
        self.step_lines()
            .map(|line| BuildStep::parse(line, places))
            .collect()
    }

    pub fn latexmk_arguments(&self) -> Result<Vec<String>, RecipeError> {
        split_command(&self.arguments)
    }

    fn check(&mut self) -> Result<(), RecipeError> {
        self.name = self.name.trim().to_owned();
        if self.name.is_empty() {
            return Err(RecipeError::NoName);
        }
        let too_large = self.name.chars().count() > MAX_NAME_CHARS
            || self.run_first.len() > MAX_RUN_FIRST_BYTES
            || self.arguments.len() > MAX_LINE_BYTES
            || self.steps.len() > MAX_STEPS
            || self.steps.iter().any(|step| step.len() > MAX_LINE_BYTES);
        if too_large {
            return Err(RecipeError::TooLarge(self.name.clone()));
        }
        self.arguments = one_line(&self.arguments);
        self.steps = self
            .steps
            .iter()
            .map(|step| one_line(step))
            .filter(|step| !step.is_empty())
            .collect();
        self.pdf = self
            .pdf
            .take()
            .map(|pdf| pdf.trim().replace('\\', "/"))
            .filter(|pdf| !pdf.is_empty());
        if let Some(pdf) = &self.pdf {
            if !is_project_relative(pdf) {
                return Err(RecipeError::UnsafePdf(pdf.clone()));
            }
        }
        self.latexmk_arguments()?;
        if self.use_steps {
            let mut any = false;
            for line in self.step_lines() {
                any = true;
                if split_command(line.trim_start_matches('-'))?.is_empty() {
                    return Err(RecipeError::NoSteps(self.name.clone()));
                }
            }
            if !any {
                return Err(RecipeError::NoSteps(self.name.clone()));
            }
        }
        Ok(())
    }
}

pub(crate) fn one_line(text: &str) -> String {
    text.trim().replace(['\r', '\n', '\0'], " ")
}

fn is_project_relative(path: &str) -> bool {
    let path = Path::new(path);
    !path.is_absolute()
        && !path.to_string_lossy().contains(':')
        && path
            .components()
            .all(|component| matches!(component, std::path::Component::Normal(_)))
}

pub fn split_command(line: &str) -> Result<Vec<String>, RecipeError> {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut started = false;
    let mut quote = None;
    let mut characters = line.chars().peekable();
    while let Some(character) = characters.next() {
        match quote {
            Some(open) if character == open => quote = None,
            Some('"') if character == '\\' && characters.peek() == Some(&'"') => {
                word.push('"');
                characters.next();
            }
            Some(_) => word.push(character),
            None if character == '"' || character == '\'' => {
                quote = Some(character);
                started = true;
            }
            None if character.is_whitespace() => {
                if started {
                    words.push(std::mem::take(&mut word));
                    started = false;
                }
            }
            None => {
                word.push(character);
                started = true;
            }
        }
    }
    if quote.is_some() {
        return Err(RecipeError::OpenQuote(line.trim().to_owned()));
    }
    if started {
        words.push(word);
    }
    Ok(words)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BuildPlaces {
    pub main: PathBuf,
    pub out_dir: PathBuf,
    pub project: PathBuf,
}

impl BuildPlaces {
    pub fn main_stem(&self) -> String {
        self.main
            .file_stem()
            .map(|stem| stem.to_string_lossy().into_owned())
            .unwrap_or_default()
    }

    fn fill(&self, word: &str) -> String {
        if !word.contains('%') {
            return word.to_owned();
        }
        let name = |path: Option<&std::ffi::OsStr>| {
            path.map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default()
        };
        let main = tool_path(&self.main);
        let folder = self.main.parent().map(tool_path).unwrap_or_default();
        let without_extension = tool_path(&self.main.with_extension(""));
        let out = tool_path(&self.out_dir);
        let project = tool_path(&self.project);
        let places = [
            ("%DOCFILE_EXT%", name(self.main.file_name())),
            ("%DOCFILE%", self.main_stem()),
            ("%DOC_EXT%", main),
            ("%DOC%", without_extension),
            ("%DIR%", folder),
            ("%OUTDIR%", out),
            ("%PROJECT%", project.clone()),
            ("%WORKSPACE_FOLDER%", project),
        ];
        let mut filled = String::with_capacity(word.len());
        let mut rest = word;
        while let Some(at) = rest.find('%') {
            filled.push_str(&rest[..at]);
            rest = &rest[at..];
            match places.iter().find(|(name, _)| rest.starts_with(name)) {
                Some((name, value)) => {
                    filled.push_str(value);
                    rest = &rest[name.len()..];
                }
                None => {
                    filled.push('%');
                    rest = &rest[1..];
                }
            }
        }
        filled.push_str(rest);
        filled
    }
}

fn tool_path(path: &Path) -> String {
    let text = crate::plain_path(path).to_string_lossy().into_owned();
    if cfg!(windows) {
        text.replace('\\', "/")
    } else {
        text
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BuildStep {
    pub program: String,
    pub arguments: Vec<String>,
    pub keep_going: bool,
}

impl BuildStep {
    pub fn parse(line: &str, places: &BuildPlaces) -> Result<Self, RecipeError> {
        let line = line.trim();
        let (keep_going, line) = match line.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, line),
        };
        let mut words = split_command(line)?
            .into_iter()
            .map(|word| places.fill(&word));
        let program = words
            .next()
            .filter(|program| !program.is_empty())
            .ok_or_else(|| RecipeError::NoSteps(line.to_owned()))?;
        Ok(Self {
            program,
            arguments: words.collect(),
            keep_going,
        })
    }

    pub fn names_a_file(&self) -> bool {
        self.program.contains('/') || (cfg!(windows) && self.program.contains('\\'))
    }

    pub fn shown(&self) -> String {
        std::iter::once(&self.program)
            .chain(&self.arguments)
            .map(|word| shown_word(word))
            .collect::<Vec<_>>()
            .join(" ")
    }
}

pub(crate) fn shown_word(word: &str) -> String {
    if word.is_empty() || word.contains(char::is_whitespace) {
        format!("\"{word}\"")
    } else {
        word.to_owned()
    }
}

pub fn wrapped_main(run_first: &str, main_argument: &str) -> String {
    format!(
        "{}\n\\input{{\\detokenize{{{main_argument}}}}}\n",
        run_first.trim_end()
    )
}

pub fn wrap_latexmk_main(args: &mut [String], run_first: &str) -> Option<String> {
    let out_dir = args
        .iter()
        .find_map(|arg| arg.strip_prefix("-outdir="))?
        .trim_end_matches('/')
        .to_owned();
    let main = args.last_mut()?;
    let content = wrapped_main(run_first, main);
    *main = format!("{out_dir}/{}.tex", crate::engine_spec::ENTRY_STEM);
    Some(content)
}

const RECIPE_MARKER: &str = ".oleafly-latex-recipe";

fn build_identity(recipe: Option<&LatexRecipe>, options: &[String]) -> String {
    let recipe = recipe.map(LatexRecipe::identity).unwrap_or_default();
    if options.is_empty() {
        return recipe;
    }
    let text = format!("{recipe}\n{}", options.join("\n"));
    crate::content::ContentHash::digest(text.as_bytes()).to_string()
}

pub fn build_changed(out_dir: &Path, recipe: Option<&LatexRecipe>, options: &[String]) -> bool {
    let kept = std::fs::read_to_string(out_dir.join(RECIPE_MARKER)).unwrap_or_default();
    kept.trim() != build_identity(recipe, options)
}

pub fn record_build(out_dir: &Path, recipe: Option<&LatexRecipe>, options: &[String]) {
    let marker = out_dir.join(RECIPE_MARKER);
    let identity = build_identity(recipe, options);
    if identity.is_empty() {
        let _ = std::fs::remove_file(marker);
    } else {
        let _ = crate::atomic::write_owned_file(&marker, identity.as_bytes());
    }
}

pub const LATEXMKRC_NAMES: [&str; 2] = [".latexmkrc", "latexmkrc"];

pub fn project_latexmkrc(folders: &[&Path]) -> Option<PathBuf> {
    folders.iter().find_map(|folder| {
        LATEXMKRC_NAMES
            .iter()
            .map(|name| folder.join(name))
            .find(|path| path.is_file())
    })
}

pub fn add_latexmk_options(
    args: &mut Vec<String>,
    latexmkrc: Option<&str>,
    compiler: &[String],
    extra: Vec<String>,
) -> bool {
    let Some(outdir) = args.iter().position(|arg| arg.starts_with("-outdir=")) else {
        return false;
    };
    if let Some(latexmkrc) = latexmkrc {
        let mut inserted = vec!["-r".to_owned(), latexmkrc.to_owned()];
        inserted.extend(compiler.iter().cloned());
        args.splice(outdir..outdir, inserted);
    }
    crate::compiler_options::insert_before_document(args, extra);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn recipe(name: &str) -> LatexRecipe {
        LatexRecipe {
            name: name.into(),
            ..LatexRecipe::default()
        }
    }

    fn places() -> BuildPlaces {
        BuildPlaces {
            main: PathBuf::from("/work/my paper/main.tex"),
            out_dir: PathBuf::from("/work/build"),
            project: PathBuf::from("/work"),
        }
    }

    #[test]
    fn commands_split_like_a_shell_but_keep_backslashes() {
        assert_eq!(
            split_command(r#"pdflatex  -x "a b" 'c "d"' "\def\x{1}\input main" "say \"hi\"" "" "#)
                .unwrap(),
            [
                "pdflatex",
                "-x",
                "a b",
                "c \"d\"",
                r"\def\x{1}\input main",
                "say \"hi\"",
                ""
            ]
        );
        assert_eq!(
            split_command(r"C:\tex\bin\x.exe a").unwrap()[0],
            r"C:\tex\bin\x.exe"
        );
        assert_eq!(split_command("  ").unwrap(), Vec::<String>::new());
        assert_eq!(
            split_command("biber \"main"),
            Err(RecipeError::OpenQuote("biber \"main".into()))
        );
    }

    #[test]
    fn a_step_fills_places_after_splitting_so_spaces_stay_in_one_argument() {
        let step = BuildStep::parse(
            "-pdflatex -output-directory=%OUTDIR% %DOC_EXT% %DOCFILE% %DIR% 100% %OTHER%",
            &places(),
        )
        .unwrap();
        assert!(step.keep_going);
        assert_eq!(step.program, "pdflatex");
        assert_eq!(
            step.arguments,
            [
                "-output-directory=/work/build",
                "/work/my paper/main.tex",
                "main",
                "/work/my paper",
                "100%",
                "%OTHER%"
            ]
        );
        assert!(step.shown().contains("\"/work/my paper/main.tex\""));
    }

    #[test]
    fn a_checked_build_is_tidied_and_keeps_only_a_known_active_recipe() {
        let build = LatexBuild {
            active: Some(" Draft ".into()),
            recipes: vec![LatexRecipe {
                arguments: " -file-line-error\n".into(),
                steps: vec!["".into(), " biber main ".into()],
                pdf: Some(r" out\main.pdf ".into()),
                ..recipe(" Draft ")
            }],
            ..LatexBuild::default()
        }
        .checked()
        .unwrap();
        assert_eq!(build.active.as_deref(), Some("Draft"));
        let draft = build.active_recipe().unwrap();
        assert_eq!(draft.arguments, "-file-line-error");
        assert_eq!(draft.steps, ["biber main"]);
        assert_eq!(draft.pdf.as_deref(), Some("out/main.pdf"));

        let gone = LatexBuild {
            active: Some("Final".into()),
            ..build
        }
        .checked()
        .unwrap();
        assert_eq!(gone.active, None);
    }

    #[test]
    fn bad_recipes_are_refused() {
        let check = |recipes: Vec<LatexRecipe>| {
            LatexBuild {
                recipes,
                ..LatexBuild::default()
            }
            .checked()
            .unwrap_err()
        };
        assert_eq!(check(vec![recipe(" ")]), RecipeError::NoName);
        assert_eq!(
            check(vec![recipe("a"), recipe("a")]),
            RecipeError::DuplicateName("a".into())
        );
        assert_eq!(
            check(vec![LatexRecipe {
                use_steps: true,
                steps: vec!["# only a note".into()],
                ..recipe("a")
            }]),
            RecipeError::NoSteps("a".into())
        );
        for pdf in ["../main.pdf", "/tmp/main.pdf", "C:/main.pdf"] {
            assert_eq!(
                check(vec![LatexRecipe {
                    pdf: Some(pdf.into()),
                    ..recipe("a")
                }]),
                RecipeError::UnsafePdf(pdf.into())
            );
        }
    }

    #[test]
    fn only_code_that_tex_reads_works_without_permission() {
        let code = LatexRecipe {
            run_first: r"\PassOptionsToClass{draft}{article}".into(),
            ..recipe("a")
        };
        assert!(!code.runs_programs() && code.changes_latexmk());
        for risky in [
            LatexRecipe {
                use_latexmkrc: true,
                ..recipe("a")
            },
            LatexRecipe {
                arguments: "-shell-escape".into(),
                ..recipe("a")
            },
            LatexRecipe {
                use_steps: true,
                ..recipe("a")
            },
        ] {
            assert!(risky.runs_programs());
        }
        assert!(!recipe("a").changes_latexmk());
        assert_ne!(code.identity(), recipe("a").identity());
    }

    #[test]
    fn the_project_rc_comes_after_oleaflys_and_before_the_output_folder() {
        let mut args = crate::engine_spec::latexmk_args(
            "build",
            "main.tex",
            "_oleafly_entry",
            crate::TexFlavor::Lualatex,
            crate::engine_spec::EngineFlags::default(),
            true,
            "texlive",
        );
        assert!(add_latexmk_options(
            &mut args,
            Some("latexmkrc"),
            &crate::TexFlavor::Lualatex.latexmk_args(),
            vec!["-file-line-error".into()],
        ));
        let at = |value: &str| args.iter().position(|arg| arg == value).unwrap();
        let own = args
            .iter()
            .position(|arg| arg.ends_with("-latexmkrc"))
            .unwrap_or(0);
        let project = at("latexmkrc");
        let flavor = args.iter().rposition(|arg| arg == "-lualatex").unwrap();
        assert!(own < project && project < flavor && flavor < at("-outdir=build"));
        assert_eq!(args[args.len() - 2], "-file-line-error");
        assert_eq!(args.last().unwrap(), "main.tex");
    }

    #[test]
    fn a_damaged_recipe_list_does_not_stop_the_project_from_opening() {
        #[derive(Deserialize)]
        struct Holder {
            #[serde(default, deserialize_with = "lenient_latex_build")]
            latex_build: Option<LatexBuild>,
        }
        let read = |text: &str| serde_json::from_str::<Holder>(text).unwrap().latex_build;
        assert_eq!(read(r#"{"latex_build": 7}"#), None);
        assert_eq!(read("{}"), None);
        let kept = read(r#"{"latex_build":{"active":"a","recipes":[{"name":"a","later":1}]}}"#);
        assert_eq!(kept.unwrap().recipes[0].extra["later"], 1);
    }
}
