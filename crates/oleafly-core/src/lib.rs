pub mod app_log;
pub mod atomic;
pub mod biber_env;
pub mod bibkey;
mod bibtex_log;
mod bounded_read;
mod build;
pub mod build_output;
pub mod changes;
pub mod compile_limit;
mod compile_log;
pub mod compiler_options;
pub mod content;
pub mod context;
mod detect;
pub mod download_sources;
pub mod encoding;
pub mod engine_spec;
mod engine_temp;
mod error;
pub mod exclude;
mod font_coverage;
pub mod front_matter;
pub mod hlc;
pub mod ids;
mod image_check;
pub mod latex_build;
mod latexmk_env;
pub mod legacy_text;
pub mod linked_capture;
pub mod locking;
mod manifest;
pub mod markdown_scan;
pub mod own_writes;
pub mod pandoc;
mod pandoc_log;
pub mod pdf_sync;
pub mod portable;
pub mod process_probe;
pub mod project_title;
pub mod sidecar;
pub mod source_places;
pub mod tectonic_folders;
pub mod templates;
#[cfg(any(test, feature = "test-support"))]
pub mod test_support;
pub mod tex_distro;
mod tex_engine_notices;
pub mod tex_errors;
pub mod tex_failure;
mod tex_flavor;
pub mod tex_outputs;
pub mod thesaurus;
mod tree;
pub mod typst_forms;
pub mod typst_html;
pub mod typst_log;
pub mod typst_toolchain;
mod utf8_stream;
pub mod weave;
mod workspace;

pub use bounded_read::{read_bounded, BoundedRead};
pub use build::PreparedBuild;
pub use compile_log::{
    is_nullfont_missing_character, parse_latex_log, LogCategory, LogDiagnostic, LogSeverity,
    MissingCharacterPlaces, MAX_COMPILE_LOG_BYTES,
};
pub use detect::{
    bib_program_magic, compile_dir_for, declared_tex_flavor, detect_main_document,
    project_tex_flavor, rank_main_documents, tex_magic_comments, typst_uses_calepin, Candidate,
    Decision, DeclaredFlavorSource, DetectLimits, DetectOptions, Detection, DetectionSource,
    DocumentKind, Reason, SourceFamily, TexMagicComments, Tier, DETECT_DEADLINE, DETECT_MAX_DEPTH,
    DETECT_MAX_ENTRIES, DETECT_MAX_SOURCES, QUARTO_PROJECT_FILES,
};
#[cfg(windows)]
pub use engine_temp::long_path_name;
pub use engine_temp::{
    document_search_folders, pandoc_search_path, pandoc_search_path_needs_defaults, plain_path,
    short_path_name, tex_safe_path, EngineScratch, EngineScratchBases, PandocResourcePath,
    ENGINE_TEMP_DIR, PANDOC_RESOURCE_PATH_VARIABLE, TEMP_DIRECTORY_VARIABLES,
};
pub use error::{Error, ErrorKind, Result};
pub use image_check::{
    diagnose_image_failures, image_failure_evidence, image_failure_notes, image_findings_lead,
    place_image_findings, BrokenImage, ImageContent, ImageEvidence, ImageFinding, ImageFormat,
    ImageProblem, ASK_AI_ERROR_BUDGET,
};
pub use latexmk_env::{
    bibtex_search_entry, bibtex_search_environment, breaks_tex_search_path, has_unmatched_brace,
    linked_bibtex_search_entry, prepend_search_entry, search_from_compile_dir,
    search_from_project_root, tex_search_folder, BIBTEX_SEARCH_VARIABLES,
};
pub use manifest::valid_typst_input_key;
pub use manifest::{
    is_oleafly_manifest, read_project_json, sniff_oleafly_manifest, CheckpointCaptureMode,
    CheckpointPolicy, Engine, ExportRecord, ProjectManifest, TexSpec, TypstSpec, TypstVariant,
    MAX_MANIFEST_BYTES,
};
pub use pandoc_log::pandoc_log_transcript;
pub use tex_flavor::{detect_tex_flavor, source_tex_flavor, tex_program_flavor, TexFlavor};
pub use tree::{
    is_cloud_placeholder, is_dataless_flags, is_generated_directory, is_placeholder_attributes,
    is_skipped_scan_directory, slash_path, walk_source_tree, GENERATED_DIRECTORIES,
    MAX_DISCOVERY_DEPTH,
};
pub use utf8_stream::{rejoin_split_utf8_lines, Utf8StreamDecoder};
pub use workspace::{
    resolve_project_path, BuildLocation, DoctorCheck, DoctorReport, DoctorStatus, InitOptions,
    ProjectInfo, Workspace,
};
