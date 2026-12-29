use std::collections::{HashMap, HashSet};
use std::io::Read as _;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

use crate::project_location::ProjectLocation;

pub(crate) const STATE_FILE: &str = "pdf-annotations.json";
const VERSION: u32 = 1;
pub(crate) const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_COMMENT: usize = 4000;
const MAX_QUOTE: usize = 2000;
const MAX_CONTEXT: usize = 32;
const MAX_EXCERPT: usize = 6000;
const MAX_BOXES: usize = 400;
const MAX_PATH_BYTES: usize = 1024;
const MAX_BUILD_BYTES: usize = 256;
const MAX_MODEL: usize = 200;
const MAX_APPLIED: usize = 20_000;
const MAX_ID_BYTES: usize = 64;
const MAX_ADDS: usize = 200;
const MAX_UPDATES: usize = 2000;
const MAX_IDS: usize = 10_000;
const MAX_COORDINATE: f64 = 1_000_000.0;

static STORE_LOCK: Mutex<()> = Mutex::new(());
static REVISION: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfAnnotationKind {
    Comment,
    Delete,
    Replace,
    Insert,
    Region,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfAnnotationOrigin {
    Pdf,
    Review,
    AiReview,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfAnnotationStatus {
    Draft,
    Sent,
    Addressed,
    Resolved,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfAnnotationPlacement {
    #[default]
    Placed,
    NeedsPlacing,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfAnnotationIntent {
    Rewrite,
    Shorten,
    Clarify,
    Cite,
    Correct,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfAnnotationCategory {
    Grammar,
    Clarity,
    Notation,
    UnsupportedClaim,
    MissingCitation,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfAnnotationDecision {
    Accepted,
    Rejected,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PdfAnnotationQuote {
    text: String,
    before: String,
    after: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationSource {
    path: String,
    start_line: u32,
    end_line: u32,
    excerpt: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationBox {
    page: u32,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationApplied {
    path: String,
    before: String,
    after: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    by_assistant: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationRestore {
    id: String,
    number: u64,
    status: PdfAnnotationStatus,
    placement: PdfAnnotationPlacement,
    created_at: i64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotation {
    id: String,
    number: u64,
    kind: PdfAnnotationKind,
    comment: String,
    #[serde(default)]
    quote: PdfAnnotationQuote,
    page: u32,
    source: Option<PdfAnnotationSource>,
    boxes: Vec<PdfAnnotationBox>,
    build: Option<String>,
    origin: PdfAnnotationOrigin,
    status: PdfAnnotationStatus,
    #[serde(default)]
    placement: PdfAnnotationPlacement,
    created_at: i64,
    updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    intent: Option<PdfAnnotationIntent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rationale: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    category: Option<PdfAnnotationCategory>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    decision: Option<PdfAnnotationDecision>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    applied: Option<PdfAnnotationApplied>,
    #[serde(flatten)]
    extra: Map<String, Value>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewPdfAnnotation {
    kind: PdfAnnotationKind,
    comment: String,
    #[serde(default)]
    quote: PdfAnnotationQuote,
    page: u32,
    #[serde(default)]
    source: Option<PdfAnnotationSource>,
    #[serde(default)]
    boxes: Vec<PdfAnnotationBox>,
    #[serde(default)]
    build: Option<String>,
    origin: PdfAnnotationOrigin,
    #[serde(default)]
    intent: Option<PdfAnnotationIntent>,
    #[serde(default)]
    rationale: Option<String>,
    #[serde(default)]
    category: Option<PdfAnnotationCategory>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    decision: Option<PdfAnnotationDecision>,
    #[serde(default)]
    applied: Option<PdfAnnotationApplied>,
    #[serde(default)]
    restore: Option<PdfAnnotationRestore>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationUpdate {
    id: String,
    #[serde(default)]
    expected_updated_at: Option<i64>,
    #[serde(default)]
    comment: Option<String>,
    #[serde(default)]
    kind: Option<PdfAnnotationKind>,
    #[serde(default)]
    status: Option<PdfAnnotationStatus>,
    #[serde(default)]
    placement: Option<PdfAnnotationPlacement>,
    #[serde(default)]
    quote: Option<PdfAnnotationQuote>,
    #[serde(default)]
    page: Option<u32>,
    #[serde(default, deserialize_with = "present")]
    source: Option<Option<PdfAnnotationSource>>,
    #[serde(default)]
    boxes: Option<Vec<PdfAnnotationBox>>,
    #[serde(default, deserialize_with = "present")]
    build: Option<Option<String>>,
    #[serde(default, deserialize_with = "present")]
    intent: Option<Option<PdfAnnotationIntent>>,
    #[serde(default, deserialize_with = "present")]
    rationale: Option<Option<String>>,
    #[serde(default, deserialize_with = "present")]
    category: Option<Option<PdfAnnotationCategory>>,
    #[serde(default, deserialize_with = "present")]
    model: Option<Option<String>>,
    #[serde(default, deserialize_with = "present")]
    decision: Option<Option<PdfAnnotationDecision>>,
    #[serde(default, deserialize_with = "present")]
    applied: Option<Option<PdfAnnotationApplied>>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationList {
    items: Vec<PdfAnnotation>,
    read_only: bool,
    set_aside: bool,
    revision: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationsAdded {
    added: Vec<PdfAnnotation>,
    items: Vec<PdfAnnotation>,
    revision: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationItems {
    items: Vec<PdfAnnotation>,
    revision: u64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Store {
    version: u32,
    #[serde(default)]
    next_number: u64,
    #[serde(default)]
    items: Vec<PdfAnnotation>,
    #[serde(flatten)]
    extra: Map<String, Value>,
}

impl Default for Store {
    fn default() -> Self {
        Self {
            version: VERSION,
            next_number: 1,
            items: Vec::new(),
            extra: Map::new(),
        }
    }
}

struct Loaded {
    store: Store,
    read_only: bool,
    set_aside: bool,
}

struct Changed<T> {
    outcome: T,
    items: Vec<PdfAnnotation>,
    revision: u64,
}

impl From<Changed<()>> for PdfAnnotationItems {
    fn from(changed: Changed<()>) -> Self {
        Self {
            items: changed.items,
            revision: changed.revision,
        }
    }
}

impl Store {
    fn settled(mut self) -> Self {
        let after_items = self
            .items
            .iter()
            .map(|item| item.number.saturating_add(1))
            .max()
            .unwrap_or(1);
        self.next_number = self.next_number.max(after_items);
        self
    }

    fn add(&mut self, annotations: Vec<NewPdfAnnotation>) -> Result<Vec<PdfAnnotation>, String> {
        if annotations.len() > MAX_ADDS {
            return Err("Too many PDF annotations to add at once".to_owned());
        }
        for annotation in &annotations {
            check_new(annotation)?;
        }
        let now = now_ms();
        annotations
            .into_iter()
            .map(|annotation| self.insert(annotation, now))
            .collect()
    }

    fn restorable(&self, restore: &PdfAnnotationRestore) -> bool {
        valid_identity(&restore.id, restore.number)
            && !self
                .items
                .iter()
                .any(|item| item.id == restore.id || item.number == restore.number)
    }

    fn keep_valid(&mut self) -> usize {
        let before = self.items.len();
        let mut ids = HashSet::new();
        let mut numbers = HashSet::new();
        self.items.retain(|item| {
            valid_identity(&item.id, item.number)
                && item.valid()
                && ids.insert(item.id.clone())
                && numbers.insert(item.number)
        });
        before - self.items.len()
    }

    fn insert(&mut self, annotation: NewPdfAnnotation, now: i64) -> Result<PdfAnnotation, String> {
        let restore = annotation
            .restore
            .filter(|restore| self.restorable(restore));
        let (id, number, status, placement, created_at) = match restore {
            Some(restore) => {
                self.next_number = self.next_number.max(restore.number + 1);
                (
                    restore.id,
                    restore.number,
                    restore.status,
                    restore.placement,
                    restore.created_at,
                )
            }
            None => {
                let number = self.next_number;
                self.next_number = number
                    .checked_add(1)
                    .ok_or("PDF annotation numbers are exhausted")?;
                (
                    oleafly_core::ids::random_uuid(),
                    number,
                    PdfAnnotationStatus::Draft,
                    PdfAnnotationPlacement::Placed,
                    now,
                )
            }
        };
        let created = PdfAnnotation {
            id,
            number,
            kind: annotation.kind,
            comment: annotation.comment,
            quote: clamp_quote(annotation.quote),
            page: annotation.page,
            source: annotation.source.map(clamp_source),
            boxes: clamp_boxes(annotation.boxes),
            build: annotation.build,
            origin: annotation.origin,
            status,
            placement,
            created_at,
            updated_at: now.max(created_at),
            intent: annotation.intent,
            rationale: annotation.rationale,
            category: annotation.category,
            model: annotation.model,
            decision: annotation.decision,
            applied: annotation.applied,
            extra: Map::new(),
        };
        let position = self
            .items
            .iter()
            .position(|item| item.number > number)
            .unwrap_or(self.items.len());
        self.items.insert(position, created.clone());
        Ok(created)
    }

    fn update(&mut self, updates: Vec<PdfAnnotationUpdate>) -> Result<(), String> {
        if updates.len() > MAX_UPDATES {
            return Err("Too many PDF annotation changes at once".to_owned());
        }
        for update in &updates {
            check_update(update)?;
        }
        let now = now_ms();
        let index: HashMap<String, usize> = self
            .items
            .iter()
            .enumerate()
            .map(|(position, item)| (item.id.clone(), position))
            .collect();
        for update in updates {
            let Some(&position) = index.get(&update.id) else {
                continue;
            };
            let item = &mut self.items[position];
            if update
                .expected_updated_at
                .is_some_and(|expected| expected != item.updated_at)
            {
                continue;
            }
            item.apply(update, now);
        }
        Ok(())
    }

    fn delete(&mut self, ids: &[String]) -> Result<(), String> {
        if ids.len() > MAX_IDS {
            return Err("Too many PDF annotations to delete at once".to_owned());
        }
        let ids: HashSet<&str> = ids.iter().map(String::as_str).collect();
        self.items.retain(|item| !ids.contains(item.id.as_str()));
        Ok(())
    }
}

impl PdfAnnotation {
    fn valid(&self) -> bool {
        serde_json::to_value(self)
            .and_then(serde_json::from_value::<NewPdfAnnotation>)
            .is_ok_and(|annotation| check_new(&annotation).is_ok())
    }

    fn bring_in(&mut self, place: impl Fn(&str) -> Option<String>) {
        self.quote = clamp_quote(std::mem::take(&mut self.quote));
        self.boxes = clamp_boxes(std::mem::take(&mut self.boxes));
        self.source = self.source.take().and_then(|source| {
            Some(clamp_source(PdfAnnotationSource {
                path: place(&source.path)?,
                ..source
            }))
        });
        self.applied = self.applied.take().and_then(|applied| {
            Some(PdfAnnotationApplied {
                path: place(&applied.path)?,
                ..applied
            })
        });
    }

    fn apply(&mut self, update: PdfAnnotationUpdate, now: i64) {
        if let Some(comment) = update.comment {
            self.comment = comment;
        }
        if let Some(kind) = update.kind {
            self.kind = kind;
        }
        if let Some(status) = update.status {
            self.status = status;
        }
        if let Some(placement) = update.placement {
            self.placement = placement;
        }
        if let Some(quote) = update.quote {
            self.quote = clamp_quote(quote);
        }
        if let Some(page) = update.page {
            self.page = page;
        }
        if let Some(source) = update.source {
            self.source = source.map(clamp_source);
        }
        if let Some(boxes) = update.boxes {
            self.boxes = clamp_boxes(boxes);
        }
        if let Some(build) = update.build {
            self.build = build;
        }
        if let Some(intent) = update.intent {
            self.intent = intent;
        }
        if let Some(rationale) = update.rationale {
            self.rationale = rationale;
        }
        if let Some(category) = update.category {
            self.category = category;
        }
        if let Some(model) = update.model {
            self.model = model;
        }
        if let Some(decision) = update.decision {
            self.decision = decision;
        }
        if let Some(applied) = update.applied {
            self.applied = applied;
        }
        self.updated_at = now.max(self.updated_at.saturating_add(1));
    }
}

fn present<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

fn check_chars(text: &str, max: usize, name: &str) -> Result<(), String> {
    if text.chars().count() > max {
        return Err(format!(
            "A PDF annotation {name} can be at most {max} characters"
        ));
    }
    Ok(())
}

fn check_page(page: u32) -> Result<(), String> {
    if page == 0 {
        return Err("PDF annotation pages start at 1".to_owned());
    }
    Ok(())
}

fn valid_identity(id: &str, number: u64) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_BYTES
        && !id.chars().any(char::is_control)
        && number != 0
        && number != u64::MAX
}

fn valid_path(path: &str) -> bool {
    !path.is_empty() && path.len() <= MAX_PATH_BYTES && !path.contains('\0')
}

fn check_source(source: &PdfAnnotationSource) -> Result<(), String> {
    if !valid_path(&source.path) {
        return Err("A PDF annotation source path is not valid".to_owned());
    }
    if source.start_line == 0 || source.end_line < source.start_line {
        return Err("A PDF annotation source line range is not valid".to_owned());
    }
    Ok(())
}

fn check_build(build: Option<&String>) -> Result<(), String> {
    if build.is_some_and(|build| build.len() > MAX_BUILD_BYTES) {
        return Err("A PDF annotation build name is too long".to_owned());
    }
    Ok(())
}

fn check_boxes(boxes: &[PdfAnnotationBox]) -> Result<(), String> {
    let valid = |value: f64| value.is_finite() && value.abs() <= MAX_COORDINATE;
    let bad = boxes.iter().any(|item| {
        item.page == 0
            || ![item.x, item.y, item.width, item.height]
                .into_iter()
                .all(valid)
            || item.width < 0.0
            || item.height < 0.0
    });
    if bad {
        return Err("A PDF annotation box is not valid".to_owned());
    }
    Ok(())
}

fn check_review(
    rationale: Option<&str>,
    model: Option<&str>,
    applied: Option<&PdfAnnotationApplied>,
) -> Result<(), String> {
    if let Some(rationale) = rationale {
        check_chars(rationale, MAX_COMMENT, "rationale")?;
    }
    if let Some(model) = model {
        check_chars(model, MAX_MODEL, "model name")?;
    }
    if let Some(applied) = applied {
        if !valid_path(&applied.path) {
            return Err("A PDF annotation edit path is not valid".to_owned());
        }
        check_chars(&applied.before, MAX_APPLIED, "edit")?;
        check_chars(&applied.after, MAX_APPLIED, "edit")?;
    }
    Ok(())
}

fn check_new(annotation: &NewPdfAnnotation) -> Result<(), String> {
    check_chars(&annotation.comment, MAX_COMMENT, "comment")?;
    check_page(annotation.page)?;
    if let Some(source) = &annotation.source {
        check_source(source)?;
    }
    check_build(annotation.build.as_ref())?;
    check_boxes(&annotation.boxes)?;
    check_review(
        annotation.rationale.as_deref(),
        annotation.model.as_deref(),
        annotation.applied.as_ref(),
    )
}

fn check_update(update: &PdfAnnotationUpdate) -> Result<(), String> {
    if let Some(comment) = &update.comment {
        check_chars(comment, MAX_COMMENT, "comment")?;
    }
    if let Some(page) = update.page {
        check_page(page)?;
    }
    if let Some(Some(source)) = &update.source {
        check_source(source)?;
    }
    if let Some(build) = &update.build {
        check_build(build.as_ref())?;
    }
    if let Some(boxes) = &update.boxes {
        check_boxes(boxes)?;
    }
    check_review(
        update.rationale.as_ref().and_then(Option::as_deref),
        update.model.as_ref().and_then(Option::as_deref),
        update.applied.as_ref().and_then(Option::as_ref),
    )
}

fn clamp_front(mut text: String, max: usize) -> String {
    if let Some((end, _)) = text.char_indices().nth(max) {
        text.truncate(end);
    }
    text
}

fn clamp_back(mut text: String, max: usize) -> String {
    let extra = text.chars().count().saturating_sub(max);
    if let Some((start, _)) = text.char_indices().nth(extra).filter(|_| extra > 0) {
        text.drain(..start);
    }
    text
}

fn clamp_quote(quote: PdfAnnotationQuote) -> PdfAnnotationQuote {
    PdfAnnotationQuote {
        text: clamp_front(quote.text, MAX_QUOTE),
        before: clamp_back(quote.before, MAX_CONTEXT),
        after: clamp_front(quote.after, MAX_CONTEXT),
    }
}

fn clamp_source(source: PdfAnnotationSource) -> PdfAnnotationSource {
    PdfAnnotationSource {
        excerpt: clamp_front(source.excerpt, MAX_EXCERPT),
        ..source
    }
}

fn clamp_boxes(mut boxes: Vec<PdfAnnotationBox>) -> Vec<PdfAnnotationBox> {
    boxes.truncate(MAX_BOXES);
    boxes
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX)
        })
}

fn lock_store() -> MutexGuard<'static, ()> {
    STORE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn stored_version(bytes: &[u8]) -> Option<u64> {
    serde_json::from_slice::<Value>(bytes)
        .ok()?
        .get("version")?
        .as_u64()
}

fn is_newer(bytes: &[u8]) -> bool {
    stored_version(bytes).is_some_and(|version| version > u64::from(VERSION))
}

fn unreadable(error: impl std::fmt::Display) -> String {
    format!("Could not read the PDF annotations: {error}")
}

fn save(location: &ProjectLocation, bytes: &[u8]) -> Result<(), String> {
    let path = crate::paths::private_state_file(location, STATE_FILE)?;
    crate::sandbox::atomic_write(&path, bytes)
        .map_err(|error| format!("Could not save the PDF annotations: {error}"))
}

fn read_state(location: &ProjectLocation) -> Result<Option<Vec<u8>>, String> {
    let directory = location.private_state_dir();
    if crate::paths::existing_real_directory(&directory, "project data")?.is_none() {
        return Ok(None);
    }
    let path = directory.join(STATE_FILE);
    match std::fs::symlink_metadata(&path) {
        Ok(metadata) if metadata.is_file() => {}
        Ok(_) => return Err(unreadable("not an ordinary file")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(unreadable(error)),
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&path)
        .and_then(|file| file.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes))
        .map_err(unreadable)?;
    Ok(Some(bytes))
}

fn too_big(bytes: &[u8]) -> bool {
    bytes.len() as u64 > MAX_FILE_BYTES
}

pub(crate) fn exported(location: &ProjectLocation) -> Result<Option<Vec<u8>>, String> {
    let Some(bytes) = read_state(location)? else {
        return Ok(None);
    };
    if too_big(&bytes) {
        return Err(unreadable("the file is too large"));
    }
    if is_newer(&bytes) {
        return Ok(Some(bytes));
    }
    let store = serde_json::from_slice::<Store>(&bytes).map_err(unreadable)?;
    Ok((!store.items.is_empty()).then_some(bytes))
}

pub(crate) fn import(
    location: &ProjectLocation,
    bytes: &[u8],
    place: impl Fn(&str) -> Option<String>,
) -> Result<usize, String> {
    if is_newer(bytes) {
        return save(location, bytes).map(|()| 0);
    }
    let mut store = serde_json::from_slice::<Store>(bytes).map_err(unreadable)?;
    let dropped = store.keep_valid();
    for item in &mut store.items {
        item.bring_in(&place);
    }
    write_store(location, &store.settled())?;
    Ok(dropped)
}

fn load_store(location: &ProjectLocation) -> Result<Loaded, String> {
    let path = location.private_state_dir().join(STATE_FILE);
    let fresh = |set_aside| Loaded {
        store: Store::default(),
        read_only: false,
        set_aside,
    };
    let Some(bytes) = read_state(location)? else {
        return Ok(fresh(false));
    };
    if too_big(&bytes) {
        crate::cloud::state::set_aside(&path);
        return Ok(fresh(true));
    }
    let newer = is_newer(&bytes);
    match serde_json::from_slice::<Store>(&bytes) {
        Ok(store) => Ok(Loaded {
            store: store.settled(),
            read_only: newer,
            set_aside: false,
        }),
        Err(_) if newer => Err(
            "These PDF annotations were saved by a newer version of Oleafly. Update Oleafly to open them."
                .to_owned(),
        ),
        Err(_) => {
            crate::cloud::state::set_aside(&path);
            Ok(fresh(true))
        }
    }
}

fn write_store(location: &ProjectLocation, store: &Store) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(store).map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(
            "This project has too many PDF annotations to save more. Delete some first.".to_owned(),
        );
    }
    save(location, &bytes)
}

fn list(project_id: &str) -> Result<PdfAnnotationList, String> {
    let location = crate::project_location::locate(project_id)?;
    let _guard = lock_store();
    let loaded = load_store(&location)?;
    Ok(PdfAnnotationList {
        items: loaded.store.items,
        read_only: loaded.read_only,
        set_aside: loaded.set_aside,
        revision: REVISION.load(Ordering::SeqCst),
    })
}

fn change<T>(
    project_id: &str,
    edit: impl FnOnce(&mut Store) -> Result<T, String>,
) -> Result<Changed<T>, String> {
    let location = crate::project_location::locate(project_id)?;
    let held = lock_store();
    commit(&held, &location, edit)
}

fn commit<T>(
    _held: &MutexGuard<'static, ()>,
    location: &ProjectLocation,
    edit: impl FnOnce(&mut Store) -> Result<T, String>,
) -> Result<Changed<T>, String> {
    let Loaded {
        mut store,
        read_only,
        ..
    } = load_store(location)?;
    if read_only {
        return Err(
            "These PDF annotations were saved by a newer version of Oleafly, so they can't be changed here."
                .to_owned(),
        );
    }
    let outcome = edit(&mut store)?;
    store.version = VERSION;
    write_store(location, &store)?;
    Ok(Changed {
        outcome,
        items: store.items,
        revision: REVISION.fetch_add(1, Ordering::SeqCst).wrapping_add(1),
    })
}

fn add(
    project_id: &str,
    annotations: Vec<NewPdfAnnotation>,
) -> Result<PdfAnnotationsAdded, String> {
    if annotations.is_empty() {
        let PdfAnnotationList {
            items, revision, ..
        } = list(project_id)?;
        return Ok(PdfAnnotationsAdded {
            added: Vec::new(),
            items,
            revision,
        });
    }
    let changed = change(project_id, |store| store.add(annotations))?;
    Ok(PdfAnnotationsAdded {
        added: changed.outcome,
        items: changed.items,
        revision: changed.revision,
    })
}

fn update(
    project_id: &str,
    updates: Vec<PdfAnnotationUpdate>,
) -> Result<PdfAnnotationItems, String> {
    change(project_id, |store| store.update(updates)).map(PdfAnnotationItems::from)
}

fn delete(project_id: &str, ids: &[String]) -> Result<PdfAnnotationItems, String> {
    change(project_id, |store| store.delete(ids)).map(PdfAnnotationItems::from)
}

#[tauri::command]
pub async fn pdf_annotations_list(project_id: String) -> Result<PdfAnnotationList, String> {
    tauri::async_runtime::spawn_blocking(move || list(&project_id))
        .await
        .map_err(|error| format!("PDF annotations task failed: {error}"))?
}

const CHANGED_EVENT: &str = "pdf-annotations-changed";

trait Written {
    fn written_revision(&self) -> Option<u64>;
}

impl Written for PdfAnnotationItems {
    fn written_revision(&self) -> Option<u64> {
        Some(self.revision)
    }
}

impl Written for PdfAnnotationsAdded {
    fn written_revision(&self) -> Option<u64> {
        (!self.added.is_empty()).then_some(self.revision)
    }
}

fn announce<R: tauri::Runtime, T: Written>(
    app: &tauri::AppHandle<R>,
    project_id: &str,
    written: Result<T, String>,
) -> Result<T, String> {
    use tauri::Emitter as _;
    if let Some(revision) = written.as_ref().ok().and_then(Written::written_revision) {
        let _ = app.emit(
            CHANGED_EVENT,
            serde_json::json!({ "projectId": project_id, "revision": revision }),
        );
    }
    written
}

#[tauri::command]
pub async fn pdf_annotations_add(
    app: tauri::AppHandle,
    project_id: String,
    annotations: Vec<NewPdfAnnotation>,
) -> Result<PdfAnnotationsAdded, String> {
    let id = project_id.clone();
    let written = tauri::async_runtime::spawn_blocking(move || add(&project_id, annotations))
        .await
        .map_err(|error| format!("PDF annotations task failed: {error}"))?;
    let added = announce(&app, &id, written)?;
    crate::app_usage::feature_event(
        "doc.pdf.annotate",
        "doc.pdf_annotate",
        "doc",
        Some(true),
        None,
        &[],
    );
    Ok(added)
}

#[tauri::command]
pub async fn pdf_annotations_update(
    app: tauri::AppHandle,
    project_id: String,
    updates: Vec<PdfAnnotationUpdate>,
) -> Result<PdfAnnotationItems, String> {
    let id = project_id.clone();
    let written = tauri::async_runtime::spawn_blocking(move || update(&project_id, updates))
        .await
        .map_err(|error| format!("PDF annotations task failed: {error}"))?;
    announce(&app, &id, written)
}

#[tauri::command]
pub async fn pdf_annotations_delete(
    app: tauri::AppHandle,
    project_id: String,
    ids: Vec<String>,
) -> Result<PdfAnnotationItems, String> {
    let id = project_id.clone();
    let written = tauri::async_runtime::spawn_blocking(move || delete(&project_id, &ids))
        .await
        .map_err(|error| format!("PDF annotations task failed: {error}"))?;
    announce(&app, &id, written)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project_location::ProjectKind;
    use serde_json::json;
    use std::path::PathBuf;
    use std::sync::mpsc::Receiver;
    use std::time::Duration;

    const REVIEW_KEYS: [&str; 6] = [
        "intent",
        "rationale",
        "category",
        "model",
        "decision",
        "applied",
    ];

    struct Fixture {
        id: &'static str,
        root: PathBuf,
        _library: crate::collab::testing::TempLibrary,
    }

    impl Fixture {
        fn new(id: &'static str) -> Self {
            let library = crate::collab::testing::TempLibrary::new();
            let root = library.project(
                id,
                &[(
                    "project.json",
                    r#"{"name":"Thesis","main_doc":"main.tex","engine":"latexmk"}"#,
                )],
            );
            Self {
                id,
                root,
                _library: library,
            }
        }

        fn state_file(&self) -> PathBuf {
            self.root.join(".oleafly").join(STATE_FILE)
        }

        fn saved(&self) -> Value {
            serde_json::from_slice(&std::fs::read(self.state_file()).unwrap()).unwrap()
        }

        fn location(&self) -> ProjectLocation {
            crate::project_location::locate(self.id).unwrap()
        }

        fn items(&self) -> Vec<PdfAnnotation> {
            list(self.id).unwrap().items
        }
    }

    fn note(comment: &str) -> NewPdfAnnotation {
        NewPdfAnnotation {
            kind: PdfAnnotationKind::Comment,
            comment: comment.to_owned(),
            quote: PdfAnnotationQuote {
                text: "the quoted words".to_owned(),
                before: "words before ".to_owned(),
                after: " words after".to_owned(),
            },
            page: 2,
            source: Some(PdfAnnotationSource {
                path: "main.tex".to_owned(),
                start_line: 4,
                end_line: 5,
                excerpt: "the quoted words".to_owned(),
            }),
            boxes: vec![PdfAnnotationBox {
                page: 2,
                x: 0.1,
                y: 0.2,
                width: 0.3,
                height: 0.04,
            }],
            build: Some("pdf-v1:1:aa".to_owned()),
            origin: PdfAnnotationOrigin::Pdf,
            intent: None,
            rationale: None,
            category: None,
            model: None,
            decision: None,
            applied: None,
            restore: None,
        }
    }

    fn applied(before: &str, after: &str) -> PdfAnnotationApplied {
        PdfAnnotationApplied {
            path: "main.tex".to_owned(),
            before: before.to_owned(),
            after: after.to_owned(),
            by_assistant: false,
        }
    }

    fn reviewed(comment: &str) -> NewPdfAnnotation {
        NewPdfAnnotation {
            origin: PdfAnnotationOrigin::AiReview,
            intent: Some(PdfAnnotationIntent::Rewrite),
            rationale: Some("The sentence runs on.".to_owned()),
            category: Some(PdfAnnotationCategory::UnsupportedClaim),
            model: Some("local-model".to_owned()),
            decision: Some(PdfAnnotationDecision::Accepted),
            applied: Some(applied("before words", "after words")),
            ..note(comment)
        }
    }

    fn restore(id: &str, number: u64) -> PdfAnnotationRestore {
        PdfAnnotationRestore {
            id: id.to_owned(),
            number,
            status: PdfAnnotationStatus::Sent,
            placement: PdfAnnotationPlacement::NeedsPlacing,
            created_at: 1_000,
        }
    }

    fn restoring(id: &str, number: u64) -> NewPdfAnnotation {
        NewPdfAnnotation {
            restore: Some(restore(id, number)),
            ..note("restored")
        }
    }

    #[test]
    fn annotations_that_would_outgrow_the_readable_size_are_refused() {
        let fixture = Fixture::new("pdf-annotations-full");
        let mut large = note(&"\u{1d11e}".repeat(MAX_COMMENT));
        large.quote.text = "\u{1d11e}".repeat(MAX_QUOTE);
        large.source.as_mut().unwrap().excerpt = "\u{1d11e}".repeat(MAX_EXCERPT);
        let mut kept = 0;
        let refused = (0..20).find_map(|_| {
            let added = add(fixture.id, vec![large.clone(); MAX_ADDS]);
            kept += added.as_ref().map_or(0, |added| added.added.len());
            added.err()
        });

        assert!(refused.is_some_and(|error| error.contains("too many PDF annotations")));
        assert!(kept > 0);
        let listed = list(fixture.id).unwrap();
        assert!(!listed.set_aside);
        assert_eq!(listed.items.len(), kept);
        let ids: Vec<String> = listed.items.iter().map(|item| item.id.clone()).collect();
        assert!(delete(fixture.id, &ids[..1]).is_ok());
    }

    fn add_one(project_id: &str, annotation: NewPdfAnnotation) -> Result<PdfAnnotation, String> {
        add(project_id, vec![annotation]).map(|mut reply| reply.added.remove(0))
    }

    fn numbers(items: &[PdfAnnotation]) -> Vec<u64> {
        items.iter().map(|item| item.number).collect()
    }

    fn updates(value: Value) -> Vec<PdfAnnotationUpdate> {
        serde_json::from_value(value).unwrap()
    }

    type ReviewFields<'a> = (
        Option<PdfAnnotationIntent>,
        Option<&'a str>,
        Option<PdfAnnotationCategory>,
        Option<&'a str>,
        Option<PdfAnnotationDecision>,
        Option<&'a PdfAnnotationApplied>,
    );

    fn review_fields(item: &PdfAnnotation) -> ReviewFields<'_> {
        (
            item.intent,
            item.rationale.as_deref(),
            item.category,
            item.model.as_deref(),
            item.decision,
            item.applied.as_ref(),
        )
    }

    fn assert_fresh(item: &PdfAnnotation) {
        assert_eq!(item.status, PdfAnnotationStatus::Draft);
        assert_eq!(item.placement, PdfAnnotationPlacement::Placed);
        assert_ne!(item.created_at, 1_000);
        assert_eq!(item.created_at, item.updated_at);
    }

    fn revision_now() -> u64 {
        REVISION.load(Ordering::SeqCst)
    }

    fn listen(app: &tauri::App<tauri::test::MockRuntime>) -> Receiver<String> {
        let (sender, heard) = std::sync::mpsc::channel();
        tauri::Listener::listen_any(app, CHANGED_EVENT, move |event| {
            let _ = sender.send(event.payload().to_owned());
        });
        heard
    }

    fn heard_revision(heard: &Receiver<String>, project_id: &str) -> u64 {
        let event: Value =
            serde_json::from_str(&heard.recv_timeout(Duration::from_secs(5)).unwrap()).unwrap();
        assert_eq!(event["projectId"], project_id);
        event["revision"].as_u64().unwrap()
    }

    fn heard_nothing(heard: &Receiver<String>) -> bool {
        heard.recv_timeout(Duration::from_millis(200)).is_err()
    }

    #[test]
    fn numbers_only_go_up_even_after_the_highest_is_deleted() {
        let project = Fixture::new("pdf-annotations-numbers");
        assert!(project.items().is_empty());
        assert!(!project.state_file().exists());

        let first = add_one(project.id, note("one")).unwrap();
        let second = add_one(project.id, note("two")).unwrap();
        assert_eq!((first.number, second.number), (1, 2));
        assert_ne!(first.id, second.id);
        assert_eq!(first.status, PdfAnnotationStatus::Draft);
        assert_eq!(first.placement, PdfAnnotationPlacement::Placed);
        assert_eq!(first.created_at, first.updated_at);

        let left = delete(project.id, &[second.id]).unwrap().items;
        assert_eq!(numbers(&left), vec![1]);
        assert_eq!(add_one(project.id, note("three")).unwrap().number, 3);

        let reloaded = project.items();
        assert_eq!(numbers(&reloaded), vec![1, 3]);
        let highest = reloaded.last().unwrap().id.clone();
        delete(project.id, &[highest]).unwrap();
        assert_eq!(add_one(project.id, note("four")).unwrap().number, 4);
    }

    #[test]
    fn a_stale_counter_is_raised_past_the_stored_numbers() {
        let project = Fixture::new("pdf-annotations-counter");
        let first = add_one(project.id, note("one")).unwrap();
        let mut stored = project.saved();
        stored["nextNumber"] = 1.into();
        stored["items"][0]["number"] = 7.into();
        std::fs::write(project.state_file(), stored.to_string()).unwrap();
        assert_eq!(add_one(project.id, note("two")).unwrap().number, 8);
        assert_eq!(numbers(&project.items()), vec![7, 8]);
        assert_eq!(project.items()[0].id, first.id);
    }

    #[test]
    fn an_update_changes_only_the_fields_it_names() {
        let project = Fixture::new("pdf-annotations-update");
        let first = add_one(project.id, note("one")).unwrap();
        let second = add_one(project.id, note("two")).unwrap();

        let items = update(
            project.id,
            updates(json!([
                { "id": first.id, "status": "sent", "comment": "changed", "build": null },
                { "id": "missing", "comment": "ignored" },
            ])),
        )
        .unwrap()
        .items;
        assert_eq!(items.len(), 2);
        let changed = &items[0];
        assert_eq!(changed.status, PdfAnnotationStatus::Sent);
        assert_eq!(changed.comment, "changed");
        assert_eq!(changed.build, None);
        assert_eq!(changed.source, first.source);
        assert_eq!(changed.boxes, first.boxes);
        assert_eq!(changed.kind, first.kind);
        assert_eq!(changed.page, first.page);
        assert_eq!(changed.created_at, first.created_at);
        assert!(changed.updated_at > first.updated_at);
        assert_eq!(items[1], second);

        let moved = vec![PdfAnnotationUpdate {
            id: first.id.clone(),
            page: Some(5),
            boxes: Some(Vec::new()),
            placement: Some(PdfAnnotationPlacement::NeedsPlacing),
            quote: Some(PdfAnnotationQuote {
                text: "placed again".to_owned(),
                before: "x".repeat(MAX_CONTEXT + 4),
                after: String::new(),
            }),
            ..PdfAnnotationUpdate::default()
        }];
        let items = update(project.id, moved).unwrap().items;
        assert_eq!(items[0].quote.text, "placed again");
        assert_eq!(items[0].quote.before.chars().count(), MAX_CONTEXT);
        assert_eq!(items[0].page, 5);
        assert!(items[0].boxes.is_empty());
        assert_eq!(items[0].placement, PdfAnnotationPlacement::NeedsPlacing);
        assert_eq!(items[0].status, PdfAnnotationStatus::Sent);
        assert_eq!(items[0].comment, "changed");
        assert_eq!(project.items(), items);
    }

    #[test]
    fn an_update_made_against_an_older_copy_is_skipped() {
        let project = Fixture::new("pdf-annotations-stale");
        let first = add_one(project.id, note("one")).unwrap();
        let resolved = update(
            project.id,
            updates(json!([{ "id": first.id, "status": "resolved" }])),
        )
        .unwrap()
        .items;
        let late = update(
            project.id,
            updates(json!([{
                "id": first.id,
                "expectedUpdatedAt": first.updated_at,
                "placement": "needsPlacing",
                "boxes": [],
            }])),
        )
        .unwrap()
        .items;
        assert_eq!(late, resolved);
        assert_eq!(late[0].status, PdfAnnotationStatus::Resolved);
        assert_eq!(late[0].placement, PdfAnnotationPlacement::Placed);

        let current = update(
            project.id,
            updates(json!([{
                "id": first.id,
                "expectedUpdatedAt": resolved[0].updated_at,
                "page": 9,
            }])),
        )
        .unwrap()
        .items;
        assert_eq!(current[0].page, 9);
    }

    #[test]
    fn delete_removes_only_the_named_annotations() {
        let project = Fixture::new("pdf-annotations-delete");
        let first = add_one(project.id, note("one")).unwrap();
        let second = add_one(project.id, note("two")).unwrap();
        let third = add_one(project.id, note("three")).unwrap();
        let left = delete(project.id, &[first.id, third.id, "missing".to_owned()])
            .unwrap()
            .items;
        assert_eq!(left, vec![second]);
        assert_eq!(project.items(), left);
    }

    #[test]
    fn derived_text_is_clamped_by_characters_but_a_long_comment_is_refused() {
        let project = Fixture::new("pdf-annotations-clamp");
        let mut big = note("short");
        big.quote = PdfAnnotationQuote {
            text: "字".repeat(MAX_QUOTE + 1),
            before: format!("{}{}", "a".repeat(40), "é".repeat(MAX_CONTEXT)),
            after: format!("{}{}", "ü".repeat(MAX_CONTEXT), "z".repeat(40)),
        };
        big.source.as_mut().unwrap().excerpt = "😀".repeat(MAX_EXCERPT + 5);
        big.boxes = vec![big.boxes[0].clone(); MAX_BOXES + 3];

        let stored = add_one(project.id, big).unwrap();
        assert_eq!(stored.quote.text, "字".repeat(MAX_QUOTE));
        assert_eq!(stored.quote.before, "é".repeat(MAX_CONTEXT));
        assert_eq!(stored.quote.after, "ü".repeat(MAX_CONTEXT));
        assert_eq!(
            stored.source.as_ref().unwrap().excerpt,
            "😀".repeat(MAX_EXCERPT)
        );
        assert_eq!(stored.boxes.len(), MAX_BOXES);

        assert!(add_one(project.id, note(&"é".repeat(MAX_COMMENT + 1))).is_err());
        let exact = add_one(project.id, note(&"é".repeat(MAX_COMMENT))).unwrap();
        assert_eq!(exact.comment.chars().count(), MAX_COMMENT);
        let too_long = vec![PdfAnnotationUpdate {
            id: exact.id.clone(),
            comment: Some("ß".repeat(MAX_COMMENT + 1)),
            ..PdfAnnotationUpdate::default()
        }];
        assert!(update(project.id, too_long).is_err());
        assert_eq!(project.items()[1].comment, exact.comment);
    }

    #[test]
    fn malformed_input_from_the_window_is_refused() {
        let project = Fixture::new("pdf-annotations-input");
        let mut long_build = note("one");
        long_build.build = Some("b".repeat(MAX_BUILD_BYTES + 1));
        assert!(add_one(project.id, long_build).is_err());

        let mut long_path = note("one");
        long_path.source.as_mut().unwrap().path = "a/".repeat(MAX_PATH_BYTES);
        assert!(add_one(project.id, long_path).is_err());

        let mut backwards = note("one");
        let source = backwards.source.as_mut().unwrap();
        source.start_line = 9;
        source.end_line = 3;
        assert!(add_one(project.id, backwards).is_err());

        let mut page_zero = note("one");
        page_zero.page = 0;
        assert!(add_one(project.id, page_zero).is_err());

        let mut bad_box = note("one");
        bad_box.boxes[0].width = f64::NAN;
        assert!(add_one(project.id, bad_box).is_err());

        let first = add_one(project.id, note("one")).unwrap();
        let many = (0..=MAX_UPDATES)
            .map(|_| PdfAnnotationUpdate {
                id: first.id.clone(),
                ..PdfAnnotationUpdate::default()
            })
            .collect();
        assert!(update(project.id, many).is_err());
        assert_eq!(numbers(&project.items()), vec![1]);
    }

    #[test]
    fn a_damaged_file_is_set_aside_and_a_new_one_started() {
        let project = Fixture::new("pdf-annotations-corrupt");
        add_one(project.id, note("one")).unwrap();
        std::fs::write(project.state_file(), b"{ not json").unwrap();

        let listed = list(project.id).unwrap();
        assert!(listed.set_aside);
        assert!(listed.items.is_empty());
        assert!(!project.state_file().exists());
        let aside: Vec<_> = std::fs::read_dir(project.state_file().parent().unwrap())
            .unwrap()
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with("pdf-annotations.json.unreadable-"))
            .collect();
        assert_eq!(aside.len(), 1);
        let kept = std::fs::read(project.state_file().with_file_name(&aside[0])).unwrap();
        assert_eq!(kept, b"{ not json");

        assert_eq!(add_one(project.id, note("two")).unwrap().number, 1);
        assert!(!list(project.id).unwrap().set_aside);
    }

    #[test]
    fn a_file_from_a_newer_version_is_read_only_and_keeps_its_fields() {
        let project = Fixture::new("pdf-annotations-newer");
        add_one(project.id, note("one")).unwrap();
        let mut stored = project.saved();
        stored["version"] = 2.into();
        stored["items"][0]["colour"] = "teal".into();
        let bytes = stored.to_string();
        std::fs::write(project.state_file(), &bytes).unwrap();

        let listed = list(project.id).unwrap();
        assert!(listed.read_only);
        assert_eq!(listed.items[0].extra["colour"], "teal");
        assert!(add_one(project.id, note("two")).is_err());
        assert_eq!(
            std::fs::read_to_string(project.state_file()).unwrap(),
            bytes
        );

        stored["items"][0]["status"] = "archived".into();
        std::fs::write(project.state_file(), stored.to_string()).unwrap();
        assert!(list(project.id).unwrap_err().contains("newer version"));
        assert!(project.state_file().exists());
    }

    #[test]
    fn an_export_copies_the_file_and_never_changes_it() {
        let project = Fixture::new("pdf-annotations-export");
        let export = || exported(&project.location());
        assert_eq!(export().unwrap(), None);
        assert!(!project.root.join(".oleafly").exists());

        let first = add_one(project.id, note("one")).unwrap();
        let bytes = std::fs::read(project.state_file()).unwrap();
        assert_eq!(export().unwrap(), Some(bytes));
        delete(project.id, &[first.id]).unwrap();
        assert_eq!(export().unwrap(), None);

        for (text, copied) in [
            ("{ not json", false),
            (r#"{"version":9,"items":"new"}"#, true),
        ] {
            std::fs::write(project.state_file(), text).unwrap();
            assert_eq!(export().is_ok_and(|found| found.is_some()), copied);
            assert_eq!(std::fs::read_to_string(project.state_file()).unwrap(), text);
        }
        let file = std::fs::File::create(project.state_file()).unwrap();
        file.set_len(MAX_FILE_BYTES + 1).unwrap();
        assert!(export().unwrap_err().contains("too large"));
        assert!(project.state_file().exists());
    }

    #[test]
    fn an_import_keeps_every_valid_annotation_and_follows_renamed_files() {
        let project = Fixture::new("pdf-annotations-import");
        add_one(project.id, note("one")).unwrap();
        let mut edit = reviewed("two");
        edit.applied = Some(PdfAnnotationApplied {
            path: "why?.tex".to_owned(),
            ..applied("a", "b")
        });
        add_one(project.id, edit).unwrap();
        let mut stored = project.saved();
        stored["items"][0]["status"] = "resolved".into();
        stored["items"][0]["reviewRound"] = 3.into();
        stored["items"][0]["source"]["path"] = "why?.tex".into();
        let good = stored.clone();
        let items = stored["items"].as_array_mut().unwrap();
        let broken = |key: &str, value: Value| {
            let mut item = good["items"][0].clone();
            item["id"] = key.into();
            item["number"] = 50.into();
            item[key] = value;
            item
        };
        items.push(good["items"][0].clone());
        items.push(broken("page", 0.into()));
        items.push(broken("comment", "x".repeat(MAX_COMMENT + 1).into()));
        items.push(broken(
            "source",
            json!({ "path": "", "startLine": 1, "endLine": 1, "excerpt": "" }),
        ));
        items.push(broken("id", "".into()));

        std::fs::remove_dir_all(project.root.join(".oleafly")).unwrap();
        let renamed = |path: &str| Some(path.replace('?', "_"));
        let bring =
            |value: &Value| import(&project.location(), value.to_string().as_bytes(), renamed);
        assert_eq!(bring(&stored).unwrap(), 5);
        let saved = project.saved();
        assert_eq!(numbers(&project.items()), vec![1, 2]);
        assert_eq!(saved["items"][0]["source"]["path"], "why_.tex");
        assert_eq!(saved["items"][1]["applied"]["path"], "why_.tex");
        assert_eq!(saved["items"][1]["source"]["path"], "main.tex");
        for key in [
            "id",
            "status",
            "reviewRound",
            "createdAt",
            "updatedAt",
            "boxes",
        ] {
            assert_eq!(saved["items"][0][key], good["items"][0][key], "{key}");
        }
        assert_eq!(add_one(project.id, note("three")).unwrap().number, 3);

        let newer = json!({ "version": 2, "items": "changed" });
        assert_eq!(bring(&newer).unwrap(), 0);
        assert_eq!(project.saved(), newer);
        assert!(bring(&json!("nothing")).is_err());
        assert_eq!(project.saved(), newer);
    }

    #[test]
    fn an_import_is_held_to_the_limits_of_an_annotation_made_here() {
        let project = Fixture::new("pdf-annotations-import-limits");
        add_one(project.id, reviewed("one")).unwrap();
        let mut stored = project.saved();
        let item = &mut stored["items"][0];
        item["quote"]["text"] = "q".repeat(MAX_QUOTE + 1).into();
        item["source"]["excerpt"] = "e".repeat(MAX_EXCERPT + 1).into();
        item["boxes"] = vec![item["boxes"][0].clone(); MAX_BOXES + 1].into();
        let mut outside = item.clone();
        outside["id"] = "outside".into();
        outside["number"] = 2.into();
        outside["source"]["path"] = "/etc/passwd".into();
        outside["applied"]["path"] = "../other/main.tex".into();
        stored["items"].as_array_mut().unwrap().push(outside);

        let inside = |path: &str| {
            (!path.starts_with('/') && !path.starts_with("..")).then(|| path.to_owned())
        };
        let bytes = stored.to_string();
        assert_eq!(import(&project.location(), bytes.as_bytes(), inside), Ok(0));
        let items = project.items();
        assert_eq!(items[0].quote.text.len(), MAX_QUOTE);
        assert_eq!(items[0].source.as_ref().unwrap().excerpt.len(), MAX_EXCERPT);
        assert_eq!(items[0].boxes.len(), MAX_BOXES);
        assert!(items[0].applied.is_some());
        assert_eq!((&items[1].source, &items[1].applied), (&None, &None));
        assert_eq!(items[1].comment, "one");
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_annotation_file_is_never_read_or_exported() {
        let project = Fixture::new("pdf-annotations-file-symlink");
        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("secret.json");
        std::fs::write(&secret, r#"{"version":9,"token":"secret"}"#).unwrap();
        let state = project.root.join(".oleafly");
        std::fs::create_dir(&state).unwrap();
        std::os::unix::fs::symlink(&secret, state.join(STATE_FILE)).unwrap();
        assert!(exported(&project.location()).is_err());
        assert!(list(project.id).is_err());

        std::fs::remove_dir_all(&state).unwrap();
        std::fs::rename(&secret, outside.path().join(STATE_FILE)).unwrap();
        std::os::unix::fs::symlink(outside.path(), &state).unwrap();
        assert!(exported(&project.location()).is_err());
        assert!(list(project.id).is_err());
    }

    #[test]
    fn unknown_fields_survive_a_save_from_this_version() {
        let project = Fixture::new("pdf-annotations-extra");
        let first = add_one(project.id, note("one")).unwrap();
        let mut stored = project.saved();
        stored["items"][0]["reviewRound"] = 3.into();
        stored["sharedWith"] = "nobody".into();
        std::fs::write(project.state_file(), stored.to_string()).unwrap();

        update(
            project.id,
            updates(json!([{ "id": first.id, "comment": "edited" }])),
        )
        .unwrap();
        let saved = project.saved();
        assert_eq!(saved["items"][0]["reviewRound"], 3);
        assert_eq!(saved["sharedWith"], "nobody");
        assert_eq!(saved["items"][0]["comment"], "edited");
    }

    #[test]
    fn a_library_project_keeps_annotations_in_its_private_state_folder() {
        let project = Fixture::new("pdf-annotations-library");
        add_one(project.id, note("one")).unwrap();
        let saved = project.saved();
        assert_eq!(saved["version"], 1);
        assert_eq!(saved["nextNumber"], 2);
        assert_eq!(saved["items"][0]["origin"], "pdf");
        assert_eq!(saved["items"][0]["placement"], "placed");
        assert_eq!(saved["items"][0]["source"]["startLine"], 4);
        assert!(!project.root.join(STATE_FILE).exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_state_folder_is_refused() {
        let project = Fixture::new("pdf-annotations-symlink");
        let location = project.location();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), project.root.join(".oleafly")).unwrap();
        assert!(add_one(project.id, note("one")).is_err());
        assert!(!outside.path().join(STATE_FILE).exists());

        let held = lock_store();
        let before = revision_now();
        assert!(commit(&held, &location, |store| store.add(vec![note("two")])).is_err());
        assert_eq!(revision_now(), before);
    }

    #[test]
    fn a_linked_project_keeps_annotations_out_of_its_folder() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (linked, folder) = fixture.link("thesis");
        assert!(list(&linked).unwrap().items.is_empty());

        add_one(&linked, note("one")).unwrap();
        let location = crate::project_location::locate(&linked).unwrap();
        assert_eq!(location.kind, ProjectKind::Linked);
        assert!(location.private_state_dir().join(STATE_FILE).is_file());
        assert!(!folder.join(".oleafly").exists());
        assert!(!folder.join(STATE_FILE).exists());
        assert_eq!(numbers(&list(&linked).unwrap().items), vec![1]);
    }

    #[test]
    fn every_window_hears_which_project_a_saved_change_belongs_to() {
        let app = tauri::test::mock_app();
        let heard = listen(&app);
        let reply = PdfAnnotationItems {
            items: Vec::new(),
            revision: 7,
        };
        assert_eq!(
            announce(app.handle(), "thesis", Ok(reply.clone())),
            Ok(reply)
        );
        assert_eq!(
            heard.recv_timeout(Duration::from_secs(5)).unwrap(),
            r#"{"projectId":"thesis","revision":7}"#
        );
        assert_eq!(
            announce::<_, PdfAnnotationItems>(app.handle(), "thesis", Err("locked".into())),
            Err("locked".into())
        );
        assert!(heard_nothing(&heard));
    }

    #[test]
    fn review_fields_round_trip_through_add_list_and_update() {
        let project = Fixture::new("pdf-annotations-review");
        let added = add_one(project.id, reviewed("one")).unwrap();
        assert_eq!(
            review_fields(&added),
            (
                Some(PdfAnnotationIntent::Rewrite),
                Some("The sentence runs on."),
                Some(PdfAnnotationCategory::UnsupportedClaim),
                Some("local-model"),
                Some(PdfAnnotationDecision::Accepted),
                Some(&applied("before words", "after words")),
            )
        );
        let listed = project.items();
        assert_eq!(listed, vec![added.clone()]);
        assert!(listed[0].extra.is_empty());
        let saved = project.saved();
        assert_eq!(saved["items"][0]["intent"], "rewrite");
        assert_eq!(saved["items"][0]["rationale"], "The sentence runs on.");
        assert_eq!(saved["items"][0]["category"], "unsupportedClaim");
        assert_eq!(saved["items"][0]["model"], "local-model");
        assert_eq!(saved["items"][0]["decision"], "accepted");
        assert_eq!(
            saved["items"][0]["applied"],
            json!({ "path": "main.tex", "before": "before words", "after": "after words" })
        );

        let set = update(
            project.id,
            updates(json!([{
                "id": added.id,
                "intent": "cite",
                "rationale": "Needs a source.",
                "category": "missingCitation",
                "model": "second-model",
                "decision": "rejected",
                "applied": { "path": "chapters/intro.tex", "before": "a", "after": "b", "byAssistant": true },
            }])),
        )
        .unwrap()
        .items;
        let changed = PdfAnnotationApplied {
            path: "chapters/intro.tex".to_owned(),
            before: "a".to_owned(),
            after: "b".to_owned(),
            by_assistant: true,
        };
        assert_eq!(
            review_fields(&set[0]),
            (
                Some(PdfAnnotationIntent::Cite),
                Some("Needs a source."),
                Some(PdfAnnotationCategory::MissingCitation),
                Some("second-model"),
                Some(PdfAnnotationDecision::Rejected),
                Some(&changed),
            )
        );
        assert_eq!(set[0].comment, "one");
        assert!(set[0].extra.is_empty());
        assert_eq!(project.saved()["items"][0]["applied"]["byAssistant"], true);

        let kept = update(
            project.id,
            updates(json!([{ "id": added.id, "comment": "edited" }])),
        )
        .unwrap()
        .items;
        assert_eq!(kept[0].comment, "edited");
        assert_eq!(review_fields(&kept[0]), review_fields(&set[0]));

        let cleared = update(
            project.id,
            updates(json!([{
                "id": added.id,
                "intent": null,
                "rationale": null,
                "category": null,
                "model": null,
                "decision": null,
                "applied": null,
            }])),
        )
        .unwrap()
        .items;
        assert_eq!(
            review_fields(&cleared[0]),
            (None, None, None, None, None, None)
        );
        assert!(cleared[0].extra.is_empty());
        assert_eq!(project.items(), cleared);
        let saved = project.saved();
        for key in REVIEW_KEYS {
            assert!(saved["items"][0].get(key).is_none(), "{key} was saved");
        }
    }

    #[test]
    fn review_values_and_replies_use_the_names_the_window_expects() {
        let intents: Vec<PdfAnnotationIntent> =
            serde_json::from_value(json!(["rewrite", "shorten", "clarify", "cite", "correct"]))
                .unwrap();
        assert_eq!(
            intents,
            vec![
                PdfAnnotationIntent::Rewrite,
                PdfAnnotationIntent::Shorten,
                PdfAnnotationIntent::Clarify,
                PdfAnnotationIntent::Cite,
                PdfAnnotationIntent::Correct,
            ]
        );
        let categories: Vec<PdfAnnotationCategory> = serde_json::from_value(json!([
            "grammar",
            "clarity",
            "notation",
            "unsupportedClaim",
            "missingCitation"
        ]))
        .unwrap();
        assert_eq!(
            categories,
            vec![
                PdfAnnotationCategory::Grammar,
                PdfAnnotationCategory::Clarity,
                PdfAnnotationCategory::Notation,
                PdfAnnotationCategory::UnsupportedClaim,
                PdfAnnotationCategory::MissingCitation,
            ]
        );
        let decisions: Vec<PdfAnnotationDecision> =
            serde_json::from_value(json!(["accepted", "rejected"])).unwrap();
        assert_eq!(
            decisions,
            vec![
                PdfAnnotationDecision::Accepted,
                PdfAnnotationDecision::Rejected
            ]
        );
        assert!(serde_json::from_value::<PdfAnnotationIntent>(json!("expand")).is_err());

        let sent: NewPdfAnnotation = serde_json::from_value(json!({
            "kind": "replace",
            "comment": "Shorter.",
            "page": 3,
            "origin": "aiReview",
            "intent": "shorten",
            "rationale": "Too long.",
            "category": "clarity",
            "model": "local-model",
            "decision": "accepted",
            "applied": { "path": "main.tex", "before": "a long sentence", "after": "a sentence" },
            "restore": {
                "id": "kept-id",
                "number": 4,
                "status": "resolved",
                "placement": "needsPlacing",
                "createdAt": 12,
            },
        }))
        .unwrap();
        assert_eq!(sent.intent, Some(PdfAnnotationIntent::Shorten));
        assert_eq!(sent.category, Some(PdfAnnotationCategory::Clarity));
        assert_eq!(sent.decision, Some(PdfAnnotationDecision::Accepted));
        assert_eq!(sent.applied.as_ref().unwrap().after, "a sentence");
        assert_eq!(
            sent.restore,
            Some(PdfAnnotationRestore {
                id: "kept-id".to_owned(),
                number: 4,
                status: PdfAnnotationStatus::Resolved,
                placement: PdfAnnotationPlacement::NeedsPlacing,
                created_at: 12,
            })
        );
        let plain: NewPdfAnnotation = serde_json::from_value(json!({
            "kind": "comment", "comment": "", "page": 1, "origin": "pdf",
        }))
        .unwrap();
        assert_eq!(
            plain,
            NewPdfAnnotation {
                comment: String::new(),
                quote: PdfAnnotationQuote::default(),
                page: 1,
                source: None,
                boxes: Vec::new(),
                build: None,
                ..note("")
            }
        );

        assert_eq!(
            serde_json::to_value(PdfAnnotationList {
                read_only: true,
                revision: 3,
                ..PdfAnnotationList::default()
            })
            .unwrap(),
            json!({ "items": [], "readOnly": true, "setAside": false, "revision": 3 })
        );
        assert_eq!(
            serde_json::to_value(PdfAnnotationsAdded {
                added: Vec::new(),
                items: Vec::new(),
                revision: 4,
            })
            .unwrap(),
            json!({ "added": [], "items": [], "revision": 4 })
        );
        assert_eq!(
            serde_json::to_value(PdfAnnotationItems {
                items: Vec::new(),
                revision: 5,
            })
            .unwrap(),
            json!({ "items": [], "revision": 5 })
        );
    }

    #[test]
    fn an_older_file_without_review_fields_still_loads() {
        let project = Fixture::new("pdf-annotations-older");
        add_one(project.id, note("one")).unwrap();
        let written = project.saved();
        let item = written["items"][0].as_object().unwrap();
        for key in REVIEW_KEYS {
            assert!(!item.contains_key(key), "{key} was saved");
        }

        let older = json!({
            "version": 1,
            "nextNumber": 2,
            "items": [{
                "id": "from-before",
                "number": 1,
                "kind": "comment",
                "comment": "written by an older build",
                "page": 1,
                "source": null,
                "boxes": [],
                "build": null,
                "origin": "pdf",
                "status": "sent",
                "createdAt": 5,
                "updatedAt": 6,
            }],
        });
        std::fs::write(project.state_file(), older.to_string()).unwrap();
        let listed = list(project.id).unwrap();
        assert!(!listed.set_aside);
        let item = &listed.items[0];
        assert_eq!(item.comment, "written by an older build");
        assert_eq!(item.placement, PdfAnnotationPlacement::Placed);
        assert_eq!(review_fields(item), (None, None, None, None, None, None));
        assert!(item.extra.is_empty());
    }

    #[test]
    fn long_review_text_is_refused_on_add_and_on_update() {
        let project = Fixture::new("pdf-annotations-review-limits");
        let path = |path: &str| PdfAnnotationApplied {
            path: path.to_owned(),
            ..applied("before", "after")
        };
        let refused = vec![
            NewPdfAnnotation {
                rationale: Some("é".repeat(MAX_COMMENT + 1)),
                ..reviewed("rationale")
            },
            NewPdfAnnotation {
                model: Some("m".repeat(MAX_MODEL + 1)),
                ..reviewed("model")
            },
            NewPdfAnnotation {
                applied: Some(applied(&"b".repeat(MAX_APPLIED + 1), "after")),
                ..reviewed("before")
            },
            NewPdfAnnotation {
                applied: Some(applied("before", &"a".repeat(MAX_APPLIED + 1))),
                ..reviewed("after")
            },
            NewPdfAnnotation {
                applied: Some(path("")),
                ..reviewed("empty path")
            },
            NewPdfAnnotation {
                applied: Some(path(&"a/".repeat(MAX_PATH_BYTES))),
                ..reviewed("long path")
            },
            NewPdfAnnotation {
                applied: Some(path("main\0.tex")),
                ..reviewed("nul path")
            },
        ];
        for annotation in refused {
            assert!(add_one(project.id, annotation).is_err());
        }
        assert!(!project.state_file().exists());

        let exact = add_one(
            project.id,
            NewPdfAnnotation {
                rationale: Some("é".repeat(MAX_COMMENT)),
                model: Some("模".repeat(MAX_MODEL)),
                applied: Some(applied(
                    &"字".repeat(MAX_APPLIED),
                    &"字".repeat(MAX_APPLIED),
                )),
                ..reviewed("exact")
            },
        )
        .unwrap();
        assert_eq!(exact.model.as_ref().unwrap().chars().count(), MAX_MODEL);

        let changes = [
            json!({ "rationale": "é".repeat(MAX_COMMENT + 1) }),
            json!({ "model": "m".repeat(MAX_MODEL + 1) }),
            json!({ "applied": { "path": "main.tex", "before": "b".repeat(MAX_APPLIED + 1), "after": "" } }),
            json!({ "applied": { "path": "main.tex", "before": "", "after": "a".repeat(MAX_APPLIED + 1) } }),
            json!({ "applied": { "path": "", "before": "", "after": "" } }),
            json!({ "applied": { "path": "a/".repeat(MAX_PATH_BYTES), "before": "", "after": "" } }),
            json!({ "applied": { "path": "main\u{0}.tex", "before": "", "after": "" } }),
        ];
        for mut change in changes {
            change["id"] = exact.id.clone().into();
            assert!(update(project.id, updates(json!([change]))).is_err());
        }
        assert_eq!(project.items(), vec![exact]);
    }

    #[test]
    fn a_batch_gets_consecutive_numbers_in_one_write() {
        let project = Fixture::new("pdf-annotations-batch");
        add_one(project.id, note("one")).unwrap();
        let reply = add(
            project.id,
            vec![note("two"), reviewed("three"), note("four")],
        )
        .unwrap();
        assert_eq!(numbers(&reply.added), vec![2, 3, 4]);
        assert_eq!(numbers(&reply.items), vec![1, 2, 3, 4]);
        assert_eq!(reply.added[..], reply.items[1..]);
        assert_eq!(reply.items, project.items());
        let saved = project.saved();
        assert_eq!(saved["nextNumber"], 5);
        assert_eq!(saved["items"].as_array().unwrap().len(), 4);
        assert_eq!(saved["items"][2]["intent"], "rewrite");

        let location = project.location();
        let held = lock_store();
        let before = revision_now();
        let changed = commit(&held, &location, |store| {
            store.add(vec![note("five"), note("six")])
        })
        .unwrap();
        assert_eq!(changed.revision, before + 1);
        assert_eq!(revision_now(), before + 1);
        assert_eq!(numbers(&changed.outcome), vec![5, 6]);
        assert_eq!(numbers(&changed.items), vec![1, 2, 3, 4, 5, 6]);
    }

    #[test]
    fn a_batch_with_one_bad_annotation_adds_nothing() {
        let project = Fixture::new("pdf-annotations-batch-invalid");
        let mut page_zero = note("bad");
        page_zero.page = 0;
        assert!(add(project.id, vec![note("one"), note("two"), page_zero]).is_err());
        assert!(!project.state_file().exists());

        add_one(project.id, note("kept")).unwrap();
        let bytes = std::fs::read(project.state_file()).unwrap();
        let long = NewPdfAnnotation {
            rationale: Some("r".repeat(MAX_COMMENT + 1)),
            ..reviewed("long")
        };
        assert!(add(project.id, vec![note("one"), long]).is_err());
        assert_eq!(std::fs::read(project.state_file()).unwrap(), bytes);
        assert_eq!(numbers(&project.items()), vec![1]);
    }

    #[test]
    fn a_batch_over_the_limit_is_refused() {
        let project = Fixture::new("pdf-annotations-batch-limit");
        assert!(add(project.id, vec![note("many"); MAX_ADDS + 1]).is_err());
        assert!(!project.state_file().exists());

        let reply = add(project.id, vec![note("many"); MAX_ADDS]).unwrap();
        assert_eq!(reply.added.len(), MAX_ADDS);
        assert_eq!(
            reply.added.last().unwrap().number,
            u64::try_from(MAX_ADDS).unwrap()
        );
    }

    #[test]
    fn an_empty_batch_writes_nothing() {
        let project = Fixture::new("pdf-annotations-batch-empty");
        let empty = add(project.id, Vec::new()).unwrap();
        assert!(empty.added.is_empty());
        assert!(empty.items.is_empty());
        assert!(!project.state_file().exists());

        let first = add(project.id, vec![note("one")]).unwrap();
        let bytes = std::fs::read(project.state_file()).unwrap();
        let again = add(project.id, Vec::new()).unwrap();
        assert!(again.added.is_empty());
        assert_eq!(again.items, first.items);
        assert!(again.revision >= first.revision);
        assert_eq!(std::fs::read(project.state_file()).unwrap(), bytes);
    }

    #[test]
    fn each_saved_write_raises_the_revision_by_one_and_a_refused_one_does_not() {
        let project = Fixture::new("pdf-annotations-revision-step");
        let location = project.location();
        let held = lock_store();
        let before = revision_now();
        let first = commit(&held, &location, |store| store.add(vec![note("one")])).unwrap();
        assert_eq!(first.revision, before + 1);

        let mut page_zero = note("bad");
        page_zero.page = 0;
        assert!(commit(&held, &location, |store| store.add(vec![page_zero])).is_err());
        assert!(commit(&held, &location, |_| Err::<(), _>("refused".to_owned())).is_err());
        assert_eq!(revision_now(), before + 1);

        let second = commit(&held, &location, |store| store.delete(&[])).unwrap();
        assert_eq!(second.revision, before + 2);
        assert_eq!(revision_now(), before + 2);

        let mut stored = project.saved();
        stored["version"] = 2.into();
        std::fs::write(project.state_file(), stored.to_string()).unwrap();
        assert!(commit(&held, &location, |store| store.delete(&[])).is_err());
        assert_eq!(revision_now(), before + 2);
    }

    #[test]
    fn replies_carry_rising_revisions_and_list_reads_the_latest() {
        let project = Fixture::new("pdf-annotations-revision-replies");
        let added = add(project.id, vec![note("one")]).unwrap();
        assert!(list(project.id).unwrap().revision >= added.revision);
        let updated = update(
            project.id,
            updates(json!([{ "id": added.added[0].id, "comment": "two" }])),
        )
        .unwrap();
        let deleted = delete(project.id, &[added.added[0].id.clone()]).unwrap();
        assert!(added.revision < updated.revision);
        assert!(updated.revision < deleted.revision);
        assert!(list(project.id).unwrap().revision >= deleted.revision);
        assert!(add(project.id, Vec::new()).unwrap().revision >= deleted.revision);
    }

    #[test]
    fn the_event_carries_the_revision_of_the_reply() {
        let project = Fixture::new("pdf-annotations-event-revision");
        let app = tauri::test::mock_app();
        let heard = listen(&app);

        let added = announce(
            app.handle(),
            project.id,
            add(project.id, vec![note("one"), note("two")]),
        )
        .unwrap();
        assert_eq!(heard_revision(&heard, project.id), added.revision);
        assert!(heard_nothing(&heard));

        let updated = announce(
            app.handle(),
            project.id,
            update(
                project.id,
                updates(json!([{ "id": added.added[0].id, "status": "sent" }])),
            ),
        )
        .unwrap();
        assert_eq!(heard_revision(&heard, project.id), updated.revision);

        let deleted = announce(
            app.handle(),
            project.id,
            delete(project.id, &[added.added[1].id.clone()]),
        )
        .unwrap();
        assert_eq!(heard_revision(&heard, project.id), deleted.revision);

        let empty = announce(app.handle(), project.id, add(project.id, Vec::new())).unwrap();
        assert!(empty.added.is_empty());
        let mut page_zero = note("bad");
        page_zero.page = 0;
        assert!(announce(app.handle(), project.id, add(project.id, vec![page_zero])).is_err());
        assert!(heard_nothing(&heard));
    }

    #[test]
    fn a_restored_annotation_gets_its_id_number_and_place_back() {
        let project = Fixture::new("pdf-annotations-restore");
        let added = add(project.id, vec![note("one"), note("two"), note("three")])
            .unwrap()
            .added;
        let gone = update(
            project.id,
            updates(
                json!([{ "id": added[1].id, "status": "resolved", "placement": "needsPlacing" }]),
            ),
        )
        .unwrap()
        .items[1]
            .clone();
        delete(project.id, std::slice::from_ref(&gone.id)).unwrap();

        let before = now_ms();
        let back = add_one(
            project.id,
            NewPdfAnnotation {
                restore: Some(PdfAnnotationRestore {
                    id: gone.id.clone(),
                    number: gone.number,
                    status: gone.status,
                    placement: gone.placement,
                    created_at: gone.created_at,
                }),
                ..note("two")
            },
        )
        .unwrap();
        assert_eq!(back.id, gone.id);
        assert_eq!(back.number, 2);
        assert_eq!(back.status, PdfAnnotationStatus::Resolved);
        assert_eq!(back.placement, PdfAnnotationPlacement::NeedsPlacing);
        assert_eq!(back.created_at, gone.created_at);
        assert!(back.updated_at >= before);
        let items = project.items();
        assert_eq!(numbers(&items), vec![1, 2, 3]);
        assert_eq!(items[1], back);
        assert_eq!(add_one(project.id, note("four")).unwrap().number, 4);

        delete(project.id, &[added[0].id.clone(), back.id.clone()]).unwrap();
        let ahead = now_ms() + 60_000;
        let batch = add(
            project.id,
            vec![
                note("five"),
                NewPdfAnnotation {
                    restore: Some(PdfAnnotationRestore {
                        created_at: ahead,
                        ..restore(&added[0].id, 1)
                    }),
                    ..note("one")
                },
                restoring(&back.id, 2),
            ],
        )
        .unwrap();
        assert_eq!(numbers(&batch.added), vec![5, 1, 2]);
        assert_eq!(batch.added[1].id, added[0].id);
        assert_eq!(batch.added[1].updated_at, ahead);
        assert_eq!(batch.added[2].id, back.id);
        assert_eq!(numbers(&batch.items), vec![1, 2, 3, 4, 5]);
        assert_eq!(project.saved()["nextNumber"], 6);
    }

    #[test]
    fn a_restore_whose_id_or_number_is_taken_is_added_fresh() {
        let project = Fixture::new("pdf-annotations-restore-taken");
        let added = add(project.id, vec![note("one"), note("two")])
            .unwrap()
            .added;
        let fresh = add(
            project.id,
            vec![
                restoring(&added[0].id, 9),
                restoring("free-id", added[1].number),
                restoring(&added[1].id, added[0].number),
            ],
        )
        .unwrap()
        .added;
        assert_eq!(numbers(&fresh), vec![3, 4, 5]);
        for item in &fresh {
            assert_fresh(item);
            assert!(![added[0].id.as_str(), added[1].id.as_str(), "free-id"]
                .contains(&item.id.as_str()));
        }

        let twice = add(
            project.id,
            vec![restoring("twice", 7), restoring("twice", 8)],
        )
        .unwrap()
        .added;
        assert_eq!((twice[0].id.as_str(), twice[0].number), ("twice", 7));
        assert_eq!(twice[0].status, PdfAnnotationStatus::Sent);
        assert_ne!(twice[1].id, "twice");
        assert_eq!(twice[1].number, 8);
        assert_fresh(&twice[1]);
        assert_eq!(numbers(&project.items()), vec![1, 2, 3, 4, 5, 7, 8]);
    }

    #[test]
    fn a_restore_with_a_bad_id_or_number_is_added_fresh() {
        let project = Fixture::new("pdf-annotations-restore-invalid");
        let too_long = "i".repeat(MAX_ID_BYTES + 1);
        let bad = [
            ("", 3),
            (too_long.as_str(), 4),
            ("bell\u{7}", 5),
            ("line\nbreak", 6),
            ("zero", 0),
            ("last", u64::MAX),
        ];
        let added = add(
            project.id,
            bad.iter()
                .map(|(id, number)| restoring(id, *number))
                .collect(),
        )
        .unwrap()
        .added;
        assert_eq!(numbers(&added), vec![1, 2, 3, 4, 5, 6]);
        for item in &added {
            assert_fresh(item);
            assert!(!bad.iter().any(|(id, _)| *id == item.id));
        }

        let longest = "i".repeat(MAX_ID_BYTES);
        let kept = add_one(project.id, restoring(&longest, 40)).unwrap();
        assert_eq!((kept.id.as_str(), kept.number), (longest.as_str(), 40));
        let lower = add_one(project.id, restoring("lower", 20)).unwrap();
        assert_eq!(lower.number, 20);
        assert_eq!(numbers(&project.items()), vec![1, 2, 3, 4, 5, 6, 20, 40]);
        assert_eq!(project.saved()["nextNumber"], 41);
        assert_eq!(add_one(project.id, note("next")).unwrap().number, 41);
    }
}
