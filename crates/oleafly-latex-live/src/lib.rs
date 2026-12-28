//! Live LaTeX pages: a TeXyoN engine stays running for a document and
//! typesets again only what an edit touched.

mod bibliography;
mod engine;
mod protocol;
mod session;

pub use bibliography::built_bibliographies;
pub use engine::EngineCommand;
pub use protocol::{
    CompileReport, Destination, Diagnostic, Link, Outcome, PageInfo, PageOverlay, PageRect,
    PixelRect, RasterPage, Severity, SourceEdit, SourceSpot,
};
pub use session::{Frame, LiveSession, Pass, SessionSpec, Sources, Timeouts, View};

/// TeXyoN evaluates TikZ's maths itself, and its last digits differ from
/// TikZ's own: a picture that fills its page can then spill onto another one.
/// It leaves the maths to TikZ while `\tracingonline` is set, which otherwise
/// only copies messages to a terminal nobody reads.
const EXACT_MATHS: &str = "\\tracingonline=1\n";

/// `\include` opens an `.aux` file next to the chapter, and TeXyoN gives up on
/// the whole document when that folder does not exist. A chapter that is not
/// there gets the page break and the warning, as in the PDF, and no `.aux`.
const MISSING_CHAPTERS: &str = concat!(
    "\\makeatletter\\let\\oleafly@include\\include",
    "\\def\\include#1{\\IfFileExists{#1.tex}{\\oleafly@include{#1}}",
    "{\\IfFileExists{#1}{\\oleafly@include{#1}}",
    "{\\clearpage\\@latex@warning@no@line{No file #1.tex}}}}\\makeatother\n",
);

/// How many pages the first run typesets before the session shows them. The
/// engine otherwise answers its first run only after the last page.
pub(crate) const FIRST_PAGES: usize = 4;
/// Read right after those pages. The session says in it whether to go on.
pub const REST_TEX: &str = "_oleafly_rest.tex";
pub(crate) const REST_GO: &str = "%\n";
/// Ends the run without the class's own output routine, which could hold the
/// page it was filling and never let TeX finish.
pub(crate) const REST_STOP: &str =
    "\\global\\output{\\setbox0\\box255 \\deadcycles0 }\\csname tex_end:D\\endcsname\n";

/// Reads [`REST_TEX`] once TeX has left the output routine that shipped the
/// page, which is an inner vertical list where nothing can end the run.
fn first_pages() -> String {
    format!(
        concat!(
            "\\makeatletter\\AddToHook{{shipout/after}}",
            "{{\\ifnum\\ReadonlyShipoutCounter={} \\aftergroup\\oleafly@rest\\fi}}",
            "\\def\\oleafly@rest{{\\let\\oleafly@next\\oleafly@go",
            "\\ifvmode\\ifinner\\def\\oleafly@next{{\\aftergroup\\oleafly@rest}}\\fi\\fi\\oleafly@next}}",
            "\\def\\oleafly@go{{\\@@input {} \\relax}}\\makeatother\n",
        ),
        FIRST_PAGES, REST_TEX
    )
}

/// The entry file for live pages, from the one the PDF is built with. The
/// document is read from the folder it is in, `folder` with a trailing slash.
pub fn live_entry(entry: &str, folder: &str) -> String {
    let read_from_folder = entry.replace(&format!("\\detokenize{{{folder}"), "\\detokenize{");
    format!(
        "{EXACT_MATHS}{MISSING_CHAPTERS}{}{read_from_folder}",
        first_pages()
    )
}

#[derive(Debug, thiserror::Error)]
pub enum LiveError {
    #[error("the live preview engine could not start: {0}")]
    Start(String),
    #[error("the live preview engine stopped")]
    Stopped,
    #[error("the live preview took too long")]
    TimedOut,
    #[error("the live preview engine sent something Oleafly can't read: {0}")]
    Protocol(String),
    /// The engine answered and is still usable, but the request failed.
    #[error("{0}")]
    Refused(String),
}

impl LiveError {
    /// Whether the session can answer another request.
    pub fn recoverable(&self) -> bool {
        matches!(self, Self::Refused(_))
    }
}

impl From<std::io::Error> for LiveError {
    fn from(_: std::io::Error) -> Self {
        Self::Stopped
    }
}

/// A reply the way the engine sends it, for a test that stands in for one.
#[cfg(any(test, feature = "test-support"))]
pub fn engine_reply(reply: &serde_json::Value) -> Vec<u8> {
    let body = rmp_serde::to_vec_named(reply).expect("a reply can be encoded");
    let length = u32::try_from(body.len()).expect("a reply is short");
    [&length.to_le_bytes()[..], &body].concat()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_live_entry_reads_the_document_from_its_folder_after_what_the_engine_needs() {
        let entry = "\\def\\a{}\n\\input{\\detokenize{v2/main.tex}}\n";
        let nested = live_entry(entry, "v2/");
        assert!(nested.starts_with("\\tracingonline=1\n\\makeatletter\\let\\oleafly@include"));
        assert!(nested.ends_with("\\makeatother\n\\def\\a{}\n\\input{\\detokenize{main.tex}}\n"));
        assert!(live_entry(entry, "").ends_with("{\\detokenize{v2/main.tex}}\n"));
    }

    #[test]
    fn what_the_live_entry_defines_has_every_brace_closed() {
        for defined in [MISSING_CHAPTERS, REST_STOP, &first_pages()] {
            let count = |brace| defined.matches(brace).count();
            assert_eq!(count('{'), count('}'), "{defined}");
        }
        assert!(first_pages().contains("Counter=4 \\aftergroup"));
    }
}
