use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Duration;

use tokio::sync::Mutex;

use crate::engine::{Engine, EngineCommand};
use crate::protocol::{
    CompileReport, Diagnostic, Outcome, PageInfo, PageRect, RasterPage, Request, Response,
    SourceEdit, SourceSpot,
};
use crate::{LiveError, FIRST_PAGES, REST_GO, REST_STOP, REST_TEX};

const FORMAT: &str = "latex";
const DEAD_TYPESETTER: &str = "resident XeTeX failed";
/// How the engine ends a run of a document without a page.
const NO_PAGES: &str = "resident XeTeX did not produce";
/// After such a run it refuses every edit until it has typeset from the top.
const NO_BASE: &str = "an XDV tail requires a base document";
/// Passes a document gets to settle its references, as Tectonic allows.
const MAX_PASSES: usize = 6;

#[derive(Clone, Copy, Debug)]
pub struct Timeouts {
    pub open: Duration,
    /// A compile may download packages.
    pub compile: Duration,
    pub quick: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        Self {
            open: Duration::from_secs(60),
            compile: Duration::from_secs(300),
            quick: Duration::from_secs(20),
        }
    }
}

#[derive(Clone, Debug)]
pub struct SessionSpec {
    pub command: EngineCommand,
    /// The folder relative paths start from.
    pub root: PathBuf,
    /// Files Oleafly supplies, by the name the document opens them with.
    /// The first one is the file the engine starts from.
    pub entry: String,
    pub supplied: BTreeMap<String, String>,
    /// What `\today` says, as local wall-clock seconds since the epoch.
    pub build_date: u64,
    pub timeouts: Timeouts,
}

/// The open documents, by path from the root, as revision numbers, and what
/// changed since the engine last had them.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Sources {
    pub revisions: BTreeMap<String, u64>,
    pub edits: BTreeMap<String, SourceEdit>,
    pub texts: BTreeMap<String, String>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub first: usize,
    pub last: usize,
    /// Pixels per PostScript point.
    pub scale: f32,
}

/// What a run changed, and the whole of what the viewer keeps in full.
#[derive(Clone, Debug)]
pub struct Frame {
    pub published: bool,
    pub page_count: usize,
    pub changed: Vec<usize>,
    pub page_info: Vec<PageInfo>,
    pub rasters: Vec<RasterPage>,
    pub outcome: Outcome,
    pub aborted: Option<String>,
    pub tail_pending: bool,
    pub messages: Vec<String>,
    pub tex_ms: f64,
    pub render_ms: f64,
    pub unsupported_pages: usize,
}

impl Frame {
    /// Two runs in a row as one frame. The engine sends only what a run
    /// changed, so what the first one brought must not get lost.
    fn after(mut self, before: Frame) -> Frame {
        if !before.published {
            return self;
        }
        let Frame {
            mut changed,
            mut page_info,
            mut rasters,
            ..
        } = before;
        rasters.retain(|old| {
            !self.changed.contains(&old.index)
                || self.rasters.iter().any(|new| new.index == old.index)
        });
        if !self.published {
            self.page_count = before.page_count;
            self.published = true;
        }
        changed.append(&mut self.changed);
        changed.sort_unstable();
        changed.dedup();
        page_info.append(&mut self.page_info);
        rasters.append(&mut self.rasters);
        Frame {
            changed,
            page_info,
            rasters,
            ..self
        }
    }
}

#[derive(Clone, Debug)]
pub struct Pass {
    pub frame: Frame,
    /// Another pass would typeset something differently.
    pub rerun: bool,
}

struct Supplied {
    revision: u64,
    text: String,
    sent: bool,
}

/// How far the first run of a document got.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Opening {
    Untouched,
    /// The engine was told to stop after the first pages, whether or not the
    /// document got that far.
    Held,
    Done,
}

struct Progress {
    opening: Opening,
    /// What the last run was asked for, to run again without an edit.
    last: Option<(BTreeMap<String, u64>, View)>,
}

#[derive(Default)]
struct Held {
    log: Vec<String>,
    diagnostics: Vec<Diagnostic>,
}

pub struct LiveSession {
    engine: Engine,
    timeouts: Timeouts,
    supplied: Mutex<BTreeMap<String, Supplied>>,
    held: Mutex<Held>,
    progress: Mutex<Progress>,
}

impl LiveSession {
    pub async fn open(spec: SessionSpec) -> Result<Self, LiveError> {
        let engine = Engine::start(&spec.command)?;
        Self::open_on(engine, spec).await
    }

    async fn open_on(engine: Engine, spec: SessionSpec) -> Result<Self, LiveError> {
        if !spec.supplied.contains_key(&spec.entry) {
            return Err(LiveError::Start("the entry file is missing".into()));
        }
        let root = spec.root.to_string_lossy();
        let opened = engine
            .ask(
                &Request::Open {
                    format: FORMAT,
                    primary: &spec.entry,
                    root: &root,
                    raster: true,
                    patches: true,
                    build_date: spec.build_date,
                },
                spec.timeouts.open,
            )
            .await;
        match opened {
            Ok(Response::Ok) => {}
            Ok(other) => return Err(unexpected(&other)),
            Err(LiveError::Refused(message)) => return Err(LiveError::Start(message)),
            Err(error) => {
                let words = engine.last_words();
                return Err(if words.is_empty() {
                    error
                } else {
                    LiveError::Start(words)
                });
            }
        }
        Ok(Self {
            engine,
            timeouts: spec.timeouts,
            supplied: Mutex::new(
                spec.supplied
                    .into_iter()
                    .map(|(name, text)| {
                        (
                            name,
                            Supplied {
                                revision: 1,
                                text,
                                sent: false,
                            },
                        )
                    })
                    .collect(),
            ),
            held: Mutex::default(),
            progress: Mutex::new(Progress {
                opening: Opening::Untouched,
                last: None,
            }),
        })
    }

    pub fn pid(&self) -> u32 {
        self.engine.pid()
    }

    pub fn running(&self) -> bool {
        self.engine.running()
    }

    pub fn stop(&self) {
        self.engine.kill();
    }

    /// Replaces a supplied file, or adds one. Returns whether it changed.
    pub async fn supply(&self, name: &str, text: String) -> bool {
        let mut supplied = self.supplied.lock().await;
        match supplied.get_mut(name) {
            Some(file) if file.text == text => false,
            Some(file) => {
                *file = Supplied {
                    revision: file.revision + 1,
                    text,
                    sent: false,
                };
                true
            }
            None => {
                supplied.insert(
                    name.to_owned(),
                    Supplied {
                        revision: 1,
                        text,
                        sent: false,
                    },
                );
                true
            }
        }
    }

    /// Typesets the pages in view. The pages past them are left for
    /// [`Self::finish`] when the frame says so.
    pub async fn compile(&self, sources: &Sources, view: View) -> Result<Frame, LiveError> {
        let mut progress = self.progress.lock().await;
        let early = progress.opening == Opening::Untouched && view.last < FIRST_PAGES;
        self.supply(REST_TEX, if early { REST_STOP } else { REST_GO }.into())
            .await;
        let mut frame = self.typeset(sources, view).await?;
        progress.last = Some((sources.revisions.clone(), view));
        if frame.aborted.as_deref() == Some(NO_BASE) {
            frame = self.full_pass().await?.frame;
        }
        if early && frame.aborted.is_some() {
            self.supply(REST_TEX, REST_GO.into()).await;
            // The engine keeps the text of a run that gave up.
            let sources = Sources {
                revisions: sources.revisions.clone(),
                ..Sources::default()
            };
            frame = self.typeset(&sources, view).await?;
        } else if early && frame.published {
            frame.tail_pending |= frame.page_count >= FIRST_PAGES;
            progress.opening = Opening::Held;
            return Ok(frame);
        }
        if frame.published {
            progress.opening = Opening::Done;
        }
        Ok(frame)
    }

    async fn typeset(&self, sources: &Sources, view: View) -> Result<Frame, LiveError> {
        let mut supplied = self.supplied.lock().await;
        let mut revisions = sources.revisions.clone();
        let mut texts = sources.texts.clone();
        for (name, file) in supplied.iter() {
            if sources.revisions.contains_key(name) {
                continue;
            }
            revisions.insert(name.clone(), file.revision);
            if !file.sent {
                texts.insert(name.clone(), file.text.clone());
            }
        }
        let response = self
            .engine
            .ask(
                &Request::Compile {
                    files: &revisions,
                    edits: &sources.edits,
                    texts: &texts,
                    viewport: (view.first, view.last.max(view.first)),
                    scale: view.scale,
                },
                self.timeouts.compile,
            )
            .await;
        let answered = response.is_ok();
        for file in supplied.values_mut() {
            file.sent = answered;
        }
        drop(supplied);
        match response? {
            Response::Compiled(report) => self.absorb(*report).await,
            other => Err(unexpected(&other)),
        }
    }

    /// Typesets what a compile left past the pages in view. More can be left
    /// when the frame says so.
    pub async fn finish(&self) -> Result<Option<Frame>, LiveError> {
        let held = self.progress.lock().await.opening == Opening::Held;
        if held {
            return self.catch_up().await;
        }
        match self
            .engine
            .ask(&Request::ContinueTail, self.timeouts.compile)
            .await?
        {
            Response::Idle => Ok(None),
            Response::Compiled(report) => self.absorb(*report).await.map(Some),
            other => Err(unexpected(&other)),
        }
    }

    /// The engine takes supplied files only along with a compile. This is one
    /// without an edit, for a new bibliography, or to let the engine past the
    /// first pages.
    async fn catch_up(&self) -> Result<Option<Frame>, LiveError> {
        let mut progress = self.progress.lock().await;
        let Some((revisions, view)) = progress.last.clone() else {
            return Ok(None);
        };
        if progress.opening == Opening::Held {
            self.supply(REST_TEX, REST_GO.into()).await;
        }
        if self.supplied.lock().await.values().all(|file| file.sent) {
            return Ok(None);
        }
        let sources = Sources {
            revisions,
            ..Sources::default()
        };
        let frame = self.typeset(&sources, view).await?;
        if frame.published {
            progress.opening = Opening::Done;
        }
        Ok(Some(frame))
    }

    /// Typesets from the top, so numbers, references and contents are read again.
    pub async fn pass(&self) -> Result<Pass, LiveError> {
        let before = self.catch_up().await?;
        let mut pass = self.full_pass().await?;
        if let Some(before) = before {
            pass.frame = pass.frame.after(before);
        }
        Ok(pass)
    }

    async fn full_pass(&self) -> Result<Pass, LiveError> {
        match self
            .engine
            .ask(&Request::FullPass, self.timeouts.compile)
            .await?
        {
            Response::Passed { report, rerun } => Ok(Pass {
                frame: self.absorb(*report).await?,
                rerun,
            }),
            other => Err(unexpected(&other)),
        }
    }

    pub async fn raster(&self, pages: &[usize], scale: f32) -> Result<Vec<RasterPage>, LiveError> {
        match self
            .engine
            .ask(&Request::Raster { pages, scale }, self.timeouts.quick)
            .await?
        {
            Response::Rastered { pages } => Ok(pages),
            other => Err(unexpected(&other)),
        }
    }

    /// The pages as they are, as a PDF. It has the text and the outline the
    /// drawn pages don't. The engine refuses while pages are left to typeset.
    pub async fn snapshot(&self, now: u64) -> Result<Vec<u8>, LiveError> {
        match self
            .engine
            .ask(&Request::Export { now }, self.timeouts.compile)
            .await?
        {
            Response::Exported { data } => Ok(data),
            other => Err(unexpected(&other)),
        }
    }

    /// The document as a PDF, after enough passes to settle its references.
    pub async fn export(&self, now: u64) -> Result<Vec<u8>, LiveError> {
        for _ in 0..MAX_PASSES {
            let pass = self.pass().await?;
            if let Some(reason) = pass.frame.aborted {
                return Err(LiveError::Refused(reason));
            }
            if !pass.rerun {
                break;
            }
        }
        self.snapshot(now).await
    }

    pub async fn page_of(&self, path: &str, line: usize) -> Result<Option<PageRect>, LiveError> {
        match self
            .engine
            .ask(&Request::ForwardSearch { path, line }, self.timeouts.quick)
            .await?
        {
            Response::Located { rect, .. } => Ok(rect),
            other => Err(unexpected(&other)),
        }
    }

    pub async fn source_of(
        &self,
        page_index: usize,
        h_bp: f64,
        v_bp: f64,
    ) -> Result<Option<SourceSpot>, LiveError> {
        let request = Request::BackwardSearch {
            page_index,
            h_bp,
            v_bp,
        };
        match self.engine.ask(&request, self.timeouts.quick).await? {
            Response::Located { source, .. } => Ok(source),
            other => Err(unexpected(&other)),
        }
    }

    /// Stops the running request, which then answers with an unpublished frame.
    pub async fn cancel(&self) -> Result<(), LiveError> {
        self.engine.cancel().await
    }

    /// Ends the engine after it has answered what it is doing.
    pub async fn shutdown(&self) {
        let _ = self
            .engine
            .ask(&Request::Shutdown, Duration::from_secs(2))
            .await;
        self.engine.kill();
    }

    pub async fn log(&self) -> String {
        self.held.lock().await.log.join("\n")
    }

    pub async fn diagnostics(&self) -> Vec<Diagnostic> {
        self.held.lock().await.diagnostics.clone()
    }

    async fn absorb(&self, report: CompileReport) -> Result<Frame, LiveError> {
        // The engine process outlives its typesetter, and then refuses every run.
        if report
            .aborted
            .as_ref()
            .is_some_and(|reason| reason.starts_with(DEAD_TYPESETTER))
        {
            self.engine.kill();
            return Err(LiveError::Stopped);
        }
        let mut held = self.held.lock().await;
        report.log.apply(&mut held.log)?;
        report.diagnostics.apply(&mut held.diagnostics)?;
        let empty = report
            .aborted
            .as_ref()
            .is_some_and(|reason| reason.starts_with(NO_PAGES));
        Ok(Frame {
            published: report.published || empty,
            page_count: report.page_count,
            changed: report.changed,
            page_info: report.page_info,
            rasters: report.rasters,
            outcome: report.outcome,
            aborted: report.aborted.filter(|_| !empty),
            tail_pending: report.tail_pending,
            messages: report.messages,
            tex_ms: report.tex_ms,
            render_ms: report.render_ms,
            unsupported_pages: report.unsupported_pages,
        })
    }
}

fn unexpected(response: &Response) -> LiveError {
    let mut name = format!("{response:?}");
    name.truncate(name.find([' ', '(', '{']).unwrap_or(name.len()));
    LiveError::Protocol(format!("an unexpected {name} reply"))
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex as StdMutex};

    use serde_json::{json, Value};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::*;

    type Asked = Arc<StdMutex<Vec<Value>>>;

    /// An engine that answers each request with what `answer` says, and
    /// closes its end when that is nothing.
    async fn session_with(
        answer: impl Fn(&Value) -> Option<Value> + Send + 'static,
    ) -> (Result<LiveSession, LiveError>, Asked) {
        let (ours, theirs) = tokio::io::duplex(1 << 20);
        let (reader, writer) = tokio::io::split(ours);
        let (mut requests, mut replies) = tokio::io::split(theirs);
        let asked = Asked::default();
        let heard = asked.clone();
        tokio::spawn(async move {
            while let Ok(length) = requests.read_u32_le().await {
                let mut body = vec![0; length as usize];
                requests.read_exact(&mut body).await.unwrap();
                let request: Value = rmp_serde::from_slice(&body).unwrap();
                let reply = answer(&request);
                heard.lock().unwrap().push(request);
                let Some(reply) = reply else { return };
                let reply = rmp_serde::to_vec_named(&reply).unwrap();
                replies.write_u32_le(reply.len() as u32).await.unwrap();
                replies.write_all(&reply).await.unwrap();
            }
        });
        let spec = SessionSpec {
            command: EngineCommand {
                program: "unused".into(),
                pack: None,
                working_dir: ".".into(),
                offline: false,
                environment: Vec::new(),
            },
            root: "project".into(),
            entry: "entry.tex".into(),
            supplied: BTreeMap::from([("entry.tex".to_owned(), "\\input{main}".to_owned())]),
            build_date: 5,
            timeouts: Timeouts {
                open: Duration::from_secs(5),
                compile: Duration::from_millis(300),
                quick: Duration::from_secs(5),
            },
        };
        let engine = Engine::over(Box::new(writer), Box::new(reader));
        (LiveSession::open_on(engine, spec).await, asked)
    }

    fn compiled(part: Value) -> Value {
        let mut reply = json!({ "status": "compiled", "published": true, "pageCount": 1 });
        reply
            .as_object_mut()
            .unwrap()
            .extend(part.as_object().unwrap().clone());
        reply
    }

    const VIEW: View = View {
        first: 0,
        last: 0,
        scale: 1.0,
    };

    /// Past the pages a first run stops after.
    const FAR: View = View {
        first: 30,
        last: 31,
        scale: 1.0,
    };

    fn typed(revision: u64) -> Sources {
        Sources {
            revisions: BTreeMap::from([("main.tex".to_owned(), revision)]),
            ..Sources::default()
        }
    }

    #[tokio::test]
    async fn supplied_files_are_sent_once_and_again_when_they_change() {
        let (session, asked) = session_with(|request| {
            Some(if request["op"] == "open" {
                json!({ "status": "ok" })
            } else {
                compiled(json!({}))
            })
        })
        .await;
        let session = session.unwrap();
        session.compile(&typed(1), VIEW).await.unwrap();
        session.compile(&typed(2), VIEW).await.unwrap();
        assert!(session.supply("entry.bbl", "one".into()).await);
        assert!(!session.supply("entry.bbl", "one".into()).await);
        session.compile(&typed(2), VIEW).await.unwrap();
        let asked = asked.lock().unwrap();
        assert_eq!(asked[0]["root"], "project");
        assert_eq!(asked[0]["buildDate"], 5);
        assert_eq!(
            asked[1]["texts"],
            json!({ "entry.tex": "\\input{main}", REST_TEX: REST_STOP })
        );
        assert_eq!(
            asked[1]["files"],
            json!({ "entry.tex": 1, "main.tex": 1, REST_TEX: 1 })
        );
        assert_eq!(asked[2]["texts"], json!({ REST_TEX: REST_GO }));
        assert_eq!(asked[3]["texts"], json!({ "entry.bbl": "one" }));
        assert_eq!(
            asked[3]["files"],
            json!({ "entry.bbl": 1, "entry.tex": 1, "main.tex": 2, REST_TEX: 2 })
        );
    }

    /// A document of 40 pages, as the engine answers for it.
    fn long_document(request: &Value) -> Option<Value> {
        Some(match request["op"].as_str() {
            Some("open") => json!({ "status": "ok" }),
            Some("compile") if request["texts"][REST_TEX] == REST_STOP => {
                compiled(json!({ "pageCount": 4 }))
            }
            Some("compile") => compiled(json!({ "pageCount": 4, "tailPending": true })),
            _ => compiled(json!({ "pageCount": 40 })),
        })
    }

    #[tokio::test]
    async fn a_long_document_shows_its_first_pages_before_the_rest_is_typeset() {
        let (session, asked) = session_with(long_document).await;
        let session = session.unwrap();
        let first = session.compile(&typed(1), VIEW).await.unwrap();
        assert_eq!((first.page_count, first.tail_pending), (4, true));
        let going_on = session.finish().await.unwrap().unwrap();
        assert!(going_on.tail_pending);
        let whole = session.finish().await.unwrap().unwrap();
        assert_eq!((whole.page_count, whole.tail_pending), (40, false));
        let asked = asked.lock().unwrap();
        assert_eq!(asked[2]["texts"], json!({ REST_TEX: REST_GO }));
        assert_eq!(asked[2]["files"]["main.tex"], 1);
        assert_eq!(asked[3]["op"], "continueTail");
        assert_eq!(asked.len(), 4);
    }

    #[tokio::test]
    async fn an_edit_during_the_first_pages_takes_the_rest_along() {
        let (session, asked) = session_with(long_document).await;
        let session = session.unwrap();
        session.compile(&typed(1), VIEW).await.unwrap();
        assert!(session.compile(&typed(2), VIEW).await.unwrap().tail_pending);
        session.finish().await.unwrap();
        let asked = asked.lock().unwrap();
        assert_eq!(asked[2]["texts"], json!({ REST_TEX: REST_GO }));
        assert_eq!(asked[3]["op"], "continueTail");
    }

    #[tokio::test]
    async fn a_short_document_can_grow_past_the_first_pages_in_a_pass() {
        let (session, asked) = session_with(|request| {
            Some(match request["op"].as_str() {
                Some("open") => json!({ "status": "ok" }),
                Some("fullPass") => {
                    let mut reply = compiled(json!({ "rerun": false, "pageCount": 5 }));
                    reply["status"] = json!("passed");
                    reply
                }
                _ => compiled(json!({ "pageCount": 3 })),
            })
        })
        .await;
        let session = session.unwrap();
        assert!(!session.compile(&typed(1), VIEW).await.unwrap().tail_pending);
        assert_eq!(session.pass().await.unwrap().frame.page_count, 5);
        session.pass().await.unwrap();
        let asked = asked.lock().unwrap();
        let ops: Vec<_> = asked[1..].iter().map(|request| &request["op"]).collect();
        assert_eq!(ops, ["compile", "compile", "fullPass", "fullPass"]);
        assert_eq!(asked[1]["texts"][REST_TEX], REST_STOP);
        assert_eq!(asked[2]["texts"], json!({ REST_TEX: REST_GO }));
    }

    #[tokio::test]
    async fn a_new_bibliography_reaches_the_engine_before_the_pass_that_needs_it() {
        let (session, asked) = session_with(|request| {
            Some(match request["op"].as_str() {
                Some("open") => json!({ "status": "ok" }),
                Some("fullPass") => {
                    let mut reply =
                        compiled(json!({ "rerun": false, "pageCount": 9, "changed": [3] }));
                    reply["status"] = json!("passed");
                    reply
                }
                _ => compiled(json!({ "pageCount": 8, "changed": [1, 3] })),
            })
        })
        .await;
        let session = session.unwrap();
        session.compile(&typed(1), FAR).await.unwrap();
        session.supply("entry.bbl", "one".into()).await;
        let pass = session.pass().await.unwrap();
        assert_eq!((pass.frame.page_count, pass.frame.changed), (9, vec![1, 3]));
        session.supply("entry.bbl", "one".into()).await;
        session.pass().await.unwrap();
        let asked = asked.lock().unwrap();
        let ops: Vec<_> = asked[1..].iter().map(|request| &request["op"]).collect();
        assert_eq!(ops, ["compile", "compile", "fullPass", "fullPass"]);
        assert_eq!(asked[2]["texts"], json!({ "entry.bbl": "one" }));
        assert_eq!(asked[2]["files"]["main.tex"], 1);
    }

    #[tokio::test]
    async fn a_reader_past_the_first_pages_gets_the_whole_document_at_once() {
        let (session, asked) = session_with(long_document).await;
        session.unwrap().compile(&typed(1), FAR).await.unwrap();
        assert_eq!(asked.lock().unwrap()[1]["texts"][REST_TEX], REST_GO);
    }

    #[tokio::test]
    async fn a_document_that_gives_up_at_the_pause_is_typeset_without_one() {
        let (session, asked) = session_with(|request| {
            Some(if request["op"] == "open" {
                json!({ "status": "ok" })
            } else if request["texts"][REST_TEX] == REST_STOP {
                compiled(json!({ "published": false, "pageCount": 0, "aborted": "XeTeX aborted" }))
            } else {
                compiled(json!({ "pageCount": 9 }))
            })
        })
        .await;
        let frame = session.unwrap().compile(&typed(1), VIEW).await.unwrap();
        assert_eq!((frame.page_count, frame.aborted), (9, None));
        assert_eq!(asked.lock().unwrap().len(), 3);
    }

    #[tokio::test]
    async fn problems_and_the_log_are_kept_whole_from_patches() {
        let said = |message: &str| json!({ "severity": "error", "path": "main.tex", "line": 2, "message": message });
        let (session, _) = session_with(move |request| {
            Some(match request["op"].as_str() {
                Some("open") => json!({ "status": "ok" }),
                Some("compile") => compiled(json!({
                    "tailPending": true,
                    "log": { "keep": 0, "append": ["a", "b"] },
                    "diagnostics": { "keep": 0, "append": [said("one"), said("two")] },
                })),
                Some("continueTail") => compiled(json!({
                    "log": { "keep": 1, "append": ["c"] },
                    "diagnostics": { "keep": 1, "append": [] },
                })),
                _ => json!({ "status": "idle" }),
            })
        })
        .await;
        let session = session.unwrap();
        assert!(session.compile(&typed(1), FAR).await.unwrap().tail_pending);
        assert_eq!(session.diagnostics().await.len(), 2);
        assert!(!session.finish().await.unwrap().unwrap().tail_pending);
        assert_eq!(session.log().await, "a\nc");
        assert_eq!(session.diagnostics().await[0].message, "one");
        assert_eq!(session.diagnostics().await.len(), 1);
    }

    #[tokio::test]
    async fn an_export_passes_until_nothing_changes() {
        let left = StdMutex::new(3);
        let (session, asked) = session_with(move |request| {
            Some(match request["op"].as_str() {
                Some("open") => json!({ "status": "ok" }),
                Some("fullPass") => {
                    let mut left = left.lock().unwrap();
                    *left -= 1;
                    let mut reply = compiled(json!({ "rerun": *left > 0 }));
                    reply["status"] = json!("passed");
                    reply
                }
                _ => json!({ "status": "exported", "data": [37, 80, 68, 70] }),
            })
        })
        .await;
        assert_eq!(session.unwrap().export(1).await.unwrap(), b"%PDF");
        let ops: Vec<Value> = asked
            .lock()
            .unwrap()
            .iter()
            .map(|request| request["op"].clone())
            .collect();
        assert_eq!(ops, ["open", "fullPass", "fullPass", "fullPass", "export"]);
    }

    #[tokio::test]
    async fn a_refused_request_leaves_the_session_usable() {
        let (session, _) = session_with(|request| {
            Some(match request["op"].as_str() {
                Some("open") => json!({ "status": "ok" }),
                Some("raster") => json!({ "status": "error", "message": "no such page" }),
                _ => compiled(json!({})),
            })
        })
        .await;
        let session = session.unwrap();
        let error = session.raster(&[9], 1.0).await.unwrap_err();
        assert!(error.recoverable());
        assert_eq!(error.to_string(), "no such page");
        assert!(session.compile(&typed(1), VIEW).await.is_ok());
    }

    #[tokio::test]
    async fn an_engine_that_dies_or_hangs_ends_the_session() {
        let (session, _) =
            session_with(|request| (request["op"] == "open").then(|| json!({ "status": "ok" })))
                .await;
        let session = session.unwrap();
        assert!(matches!(
            session.compile(&typed(1), VIEW).await,
            Err(LiveError::Stopped)
        ));
        assert!(matches!(session.finish().await, Err(LiveError::Stopped)));

        let (ours, _theirs) = tokio::io::duplex(1 << 16);
        let (reader, writer) = tokio::io::split(ours);
        let engine = Engine::over(Box::new(writer), Box::new(reader));
        let late = engine
            .ask(&Request::FullPass, Duration::from_millis(20))
            .await;
        assert!(matches!(late, Err(LiveError::TimedOut)));
        assert!(matches!(
            engine.ask(&Request::FullPass, Duration::from_secs(1)).await,
            Err(LiveError::Stopped)
        ));
    }

    #[tokio::test]
    async fn a_run_that_gives_up_can_be_tried_again_but_a_dead_typesetter_ends_the_session() {
        let (session, _) = session_with(|request| {
            let gave_up = |reason: &str| {
                compiled(json!({ "published": false, "pageCount": 0, "aborted": reason }))
            };
            Some(match request["files"]["main.tex"].as_u64() {
                None => json!({ "status": "ok" }),
                Some(1) => gave_up("XeTeX aborted; resident state rewound to rung zero"),
                Some(2) => compiled(json!({})),
                _ => gave_up("resident XeTeX failed: resident XeTeX session is dead"),
            })
        })
        .await;
        let session = session.unwrap();
        assert!(!session.compile(&typed(1), VIEW).await.unwrap().published);
        assert!(session.compile(&typed(2), VIEW).await.unwrap().published);
        assert!(matches!(
            session.compile(&typed(3), VIEW).await,
            Err(LiveError::Stopped)
        ));
    }

    #[tokio::test]
    async fn an_empty_document_has_no_pages_and_gets_them_once_it_has_text() {
        let gave_up =
            |reason: &str| json!({ "published": false, "pageCount": 0, "aborted": reason });
        let (session, asked) = session_with(move |request| {
            Some(match request["op"].as_str() {
                Some("open") => json!({ "status": "ok" }),
                Some("fullPass") => {
                    let mut reply = compiled(json!({ "rerun": false }));
                    reply["status"] = json!("passed");
                    reply
                }
                _ if request["files"]["main.tex"] == 1 => {
                    compiled(gave_up("resident XeTeX did not produce entry.xdv"))
                }
                _ => compiled(gave_up("an XDV tail requires a base document")),
            })
        })
        .await;
        let session = session.unwrap();
        let empty = session.compile(&typed(1), VIEW).await.unwrap();
        assert_eq!(
            (empty.published, empty.page_count, empty.aborted),
            (true, 0, None)
        );
        let written = session.compile(&typed(2), VIEW).await.unwrap();
        assert_eq!((written.published, written.page_count), (true, 1));
        assert_eq!(asked.lock().unwrap().last().unwrap()["op"], "fullPass");
    }

    #[tokio::test]
    async fn an_engine_that_refuses_to_open_says_why() {
        let (session, _) =
            session_with(|_| Some(json!({ "status": "error", "message": "protocol 4" }))).await;
        assert_eq!(
            session.err().unwrap().to_string(),
            "the live preview engine could not start: protocol 4"
        );
    }
}
