mod diff;
mod place;
mod review;
mod structure;
mod tokens;

#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::ops::Range;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub use diff::{diff, Budget, Edit};
pub use place::{locate, partly_undone, rewrite, Located, Placement, Rewrite, UnitState};
pub use review::{review_units, utf16_offsets, ReviewUnit, ReviewUnits};

use structure::{expand, join_touching, stronger, Structures};
use tokens::{tokens, Flavor};

pub const SPLIT_BUDGET: u64 = 1_500_000;
pub const MAX_SPLIT_BYTES: usize = 8 * 1024 * 1024;
const ID_CONTEXT: usize = 16;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UnitKind {
    Text,
    Lines,
    Command,
    Math,
    Environment,
    Entry,
}

impl UnitKind {
    fn name(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Lines => "lines",
            Self::Command => "command",
            Self::Math => "math",
            Self::Environment => "environment",
            Self::Entry => "entry",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Unit {
    pub id: String,
    pub kind: UnitKind,
    pub before: Range<usize>,
    pub after: Range<usize>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Split {
    pub units: Vec<Unit>,
    pub exact: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Mode {
    Tex,
    Bib,
    Typst,
    Markdown,
    Prose,
    Lines,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Hunk {
    pub(crate) before: Range<usize>,
    pub(crate) after: Range<usize>,
    pub(crate) kind: UnitKind,
}

fn mode_for(path: &str) -> Mode {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    let extension = name
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .unwrap_or_default();
    match extension.as_str() {
        "tex" | "ltx" | "latex" | "jnw" | "sty" | "cls" | "dtx" | "ins" | "def" | "clo" | "bbx"
        | "cbx" | "lbx" | "rnw" | "rtex" | "tikz" => Mode::Tex,
        "bib" => Mode::Bib,
        "typ" => Mode::Typst,
        "md" | "markdown" | "qmd" | "rmd" => Mode::Markdown,
        "txt" | "text" | "rst" | "org" | "adoc" => Mode::Prose,
        _ => Mode::Lines,
    }
}

pub fn split(path: &str, before: &str, after: &str) -> Split {
    split_with(path, before, after, SPLIT_BUDGET)
}

pub fn split_with(path: &str, before: &str, after: &str, operations: u64) -> Split {
    if before == after {
        return Split {
            units: Vec::new(),
            exact: true,
        };
    }
    if before.len() + after.len() > MAX_SPLIT_BYTES {
        return coarse(path, before, after);
    }
    let mode = mode_for(path);
    let mut budget = Budget::new(operations);
    let before_lines = line_ranges(before);
    let after_lines = line_ranges(after);
    let (before_ids, after_ids) = intern_lines(before, &before_lines, after, &after_lines);
    let Some(line_edits) = diff(&before_ids, &after_ids, &mut budget) else {
        return coarse(path, before, after);
    };
    let mut exact = true;
    let mut hunks = Vec::new();
    for edit in line_edits {
        let old = byte_span(&before_lines, &edit.old, before.len());
        let new = byte_span(&after_lines, &edit.new, after.len());
        let found = match mode {
            Mode::Lines => None,
            Mode::Tex => token_hunks(
                before,
                old.clone(),
                after,
                new.clone(),
                Flavor::Tex,
                &mut budget,
            ),
            _ => token_hunks(
                before,
                old.clone(),
                after,
                new.clone(),
                Flavor::Plain,
                &mut budget,
            ),
        };
        match found {
            Some(found) => hunks.extend(found),
            None => {
                exact &= mode == Mode::Lines;
                hunks.push(Hunk {
                    before: old,
                    after: new,
                    kind: UnitKind::Lines,
                });
            }
        }
    }
    if mode != Mode::Lines {
        hunks = merge_nearby(before, hunks);
        hunks = expand(
            hunks,
            &Structures::scan(mode, before),
            &Structures::scan(mode, after),
            before.len(),
        );
    }
    Split {
        units: identify(path, before, after, hunks),
        exact,
    }
}

fn coarse(path: &str, before: &str, after: &str) -> Split {
    let prefix = before
        .bytes()
        .zip(after.bytes())
        .take_while(|(left, right)| left == right)
        .count();
    let prefix = memchr::memrchr(b'\n', &before.as_bytes()[..prefix]).map_or(0, |index| index + 1);
    let room = before.len().min(after.len()) - prefix;
    let suffix = before
        .bytes()
        .rev()
        .zip(after.bytes().rev())
        .take(room)
        .take_while(|(left, right)| left == right)
        .count();
    let suffix = memchr::memchr(b'\n', &before.as_bytes()[before.len() - suffix..])
        .map_or(0, |index| suffix - index - 1);
    let hunk = Hunk {
        before: prefix..before.len() - suffix,
        after: prefix..after.len() - suffix,
        kind: UnitKind::Lines,
    };
    Split {
        units: identify(path, before, after, vec![hunk]),
        exact: false,
    }
}

pub(crate) fn line_ranges(text: &str) -> Vec<Range<usize>> {
    let mut out = Vec::new();
    let mut start = 0;
    for index in memchr::memchr_iter(b'\n', text.as_bytes()) {
        out.push(start..index + 1);
        start = index + 1;
    }
    if start < text.len() {
        out.push(start..text.len());
    }
    out
}

pub(crate) fn intern_lines<'a>(
    left: &'a str,
    left_lines: &[Range<usize>],
    right: &'a str,
    right_lines: &[Range<usize>],
) -> (Vec<u32>, Vec<u32>) {
    let mut ids: HashMap<&'a str, u32> = HashMap::new();
    let mut id_of = |line: &'a str| {
        let next = u32::try_from(ids.len()).unwrap_or(u32::MAX);
        *ids.entry(line).or_insert(next)
    };
    let left_ids = left_lines
        .iter()
        .map(|range| id_of(&left[range.clone()]))
        .collect();
    let right_ids = right_lines
        .iter()
        .map(|range| id_of(&right[range.clone()]))
        .collect();
    (left_ids, right_ids)
}

fn byte_span(lines: &[Range<usize>], span: &Range<usize>, len: usize) -> Range<usize> {
    if span.is_empty() {
        let at = lines.get(span.start).map_or(len, |line| line.start);
        return at..at;
    }
    lines[span.start].start..lines[span.end - 1].end
}

fn token_hunks(
    before: &str,
    old: Range<usize>,
    after: &str,
    new: Range<usize>,
    flavor: Flavor,
    budget: &mut Budget,
) -> Option<Vec<Hunk>> {
    let old_tokens = tokens(before, old.clone(), flavor);
    let new_tokens = tokens(after, new.clone(), flavor);
    let old_text: Vec<&str> = old_tokens
        .iter()
        .map(|range| &before[range.clone()])
        .collect();
    let new_text: Vec<&str> = new_tokens
        .iter()
        .map(|range| &after[range.clone()])
        .collect();
    let edits = diff(&old_text, &new_text, budget)?;
    Some(
        edits
            .into_iter()
            .map(|edit| Hunk {
                before: byte_span(&old_tokens, &edit.old, old.end),
                after: byte_span(&new_tokens, &edit.new, new.end),
                kind: UnitKind::Text,
            })
            .collect(),
    )
}

fn merge_nearby(before: &str, hunks: Vec<Hunk>) -> Vec<Hunk> {
    let mut current = hunks;
    loop {
        let count = current.len();
        let mut out: Vec<Hunk> = Vec::with_capacity(count);
        for hunk in current {
            if let Some(last) = out.last_mut() {
                let gap = &before[last.before.end..hunk.before.start];
                if mergeable(gap, size(last), size(&hunk)) {
                    last.before.end = hunk.before.end;
                    last.after.end = hunk.after.end;
                    last.kind = stronger(last.kind, hunk.kind);
                    continue;
                }
            }
            out.push(hunk);
        }
        if out.len() == count {
            return join_touching(out);
        }
        current = out;
    }
}

fn size(hunk: &Hunk) -> usize {
    hunk.before.len().max(hunk.after.len())
}

fn mergeable(gap: &str, left: usize, right: usize) -> bool {
    if breaks_paragraph(gap) {
        return false;
    }
    if gap.trim().is_empty() {
        return true;
    }
    gap.split_whitespace().count() <= 1 && gap.len() <= left.min(right)
}

fn breaks_paragraph(text: &str) -> bool {
    let mut newline_seen = false;
    for character in text.chars() {
        match character {
            '\n' if newline_seen => return true,
            '\n' => newline_seen = true,
            ' ' | '\t' | '\r' => {}
            _ => newline_seen = false,
        }
    }
    false
}

pub(crate) fn head(text: &str, limit: usize) -> &str {
    let mut end = limit.min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

pub(crate) fn tail(text: &str, limit: usize) -> &str {
    let mut start = text.len().saturating_sub(limit);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    &text[start..]
}

fn identify(path: &str, before: &str, after: &str, hunks: Vec<Hunk>) -> Vec<Unit> {
    let mut seen: HashMap<[u8; 32], u32> = HashMap::new();
    let mut units = Vec::with_capacity(hunks.len());
    for hunk in &hunks {
        let mut digest = Sha256::new();
        for part in [
            path,
            hunk.kind.name(),
            &before[hunk.before.clone()],
            &after[hunk.after.clone()],
            tail(&before[..hunk.before.start], ID_CONTEXT),
            head(&before[hunk.before.end..], ID_CONTEXT),
        ] {
            digest.update((part.len() as u64).to_le_bytes());
            digest.update(part.as_bytes());
        }
        let key: [u8; 32] = digest.finalize().into();
        let occurrence = seen.entry(key).or_insert(0);
        let mut final_digest = Sha256::new();
        final_digest.update(key);
        final_digest.update(occurrence.to_le_bytes());
        *occurrence += 1;
        let id = final_digest
            .finalize()
            .iter()
            .take(8)
            .map(|byte| format!("{byte:02x}"))
            .collect();
        units.push(Unit {
            id,
            kind: hunk.kind,
            before: hunk.before.clone(),
            after: hunk.after.clone(),
        });
    }
    units
}

pub struct LineIndex {
    starts: Vec<usize>,
}

impl LineIndex {
    pub fn new(text: &str) -> Self {
        let mut starts = vec![0];
        starts.extend(memchr::memchr_iter(b'\n', text.as_bytes()).map(|index| index + 1));
        Self { starts }
    }

    pub fn line(&self, offset: usize) -> u32 {
        u32::try_from(self.starts.partition_point(|start| *start <= offset)).unwrap_or(u32::MAX)
    }

    pub fn span(&self, range: &Range<usize>) -> [u32; 2] {
        let first = self.line(range.start);
        let last = if range.end > range.start {
            self.line(range.end - 1)
        } else {
            first
        };
        [first, last.max(first)]
    }
}
