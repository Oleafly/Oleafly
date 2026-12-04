use std::collections::BTreeSet;
use std::ops::Range;

use memchr::memmem;
use serde::{Deserialize, Serialize};

use super::diff::{diff, Budget, Edit};
use super::{head, intern_lines, line_ranges, split, tail, Unit};

const CONTEXT: usize = 32;
const MAX_BRANCHES: usize = 16;
const ANCHOR_BUDGET: u64 = 1_000_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UnitState {
    Applied,
    Undone,
    Edited,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Placement {
    pub state: UnitState,
    pub span: Option<Range<usize>>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Located {
    pub placements: Vec<Placement>,
    pub exact: bool,
}

impl Located {
    pub fn mixed(&self) -> bool {
        self.exact
            && self
                .placements
                .iter()
                .any(|placement| placement.state == UnitState::Applied)
            && self
                .placements
                .iter()
                .any(|placement| placement.state == UnitState::Undone)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rewrite {
    pub text: String,
    pub done: Vec<usize>,
    pub skipped: Vec<usize>,
}

pub fn locate(before: &str, after: &str, units: &[Unit], current: &str) -> Located {
    let every = |state: UnitState, span: fn(&Unit) -> Range<usize>| Located {
        placements: units
            .iter()
            .map(|unit| Placement {
                state,
                span: Some(span(unit)),
            })
            .collect(),
        exact: true,
    };
    if current == after {
        return every(UnitState::Applied, |unit| unit.after.clone());
    }
    if current == before {
        return every(UnitState::Undone, |unit| unit.before.clone());
    }
    if let Some(placements) = walk(before, after, units, current) {
        return Located {
            placements,
            exact: true,
        };
    }
    Located {
        placements: search(before, after, units, current),
        exact: false,
    }
}

pub fn partly_undone(path: &str, before: &str, after: &str, current: &str) -> bool {
    if current == before || current == after {
        return false;
    }
    let prefix = before
        .bytes()
        .zip(after.bytes())
        .take_while(|(left, right)| left == right)
        .count();
    let suffix = before
        .bytes()
        .rev()
        .zip(after.bytes().rev())
        .take(before.len().min(after.len()) - prefix)
        .take_while(|(left, right)| left == right)
        .count();
    let keeps_ends = current.len() >= prefix + suffix
        && current.as_bytes()[..prefix] == after.as_bytes()[..prefix]
        && current.as_bytes()[current.len() - suffix..] == after.as_bytes()[after.len() - suffix..];
    keeps_ends && walk(before, after, &split(path, before, after).units, current).is_some()
}

pub fn rewrite(
    before: &str,
    after: &str,
    units: &[Unit],
    current: &str,
    selected: &[usize],
    target: UnitState,
) -> Rewrite {
    let located = locate(before, after, units, current);
    let mut replacements: Vec<(Range<usize>, &str)> = Vec::new();
    let mut done = Vec::new();
    let mut skipped = Vec::new();
    let mut seen = BTreeSet::new();
    for &index in selected {
        if !seen.insert(index) {
            continue;
        }
        let found = units
            .get(index)
            .zip(located.placements.get(index))
            .and_then(|(unit, placement)| Some((unit, placement.state, placement.span.clone()?)));
        match found {
            Some((_, state, _)) if state == target => done.push(index),
            Some((unit, UnitState::Applied, span)) if target == UnitState::Undone => {
                replacements.push((span, &before[unit.before.clone()]));
                done.push(index);
            }
            Some((unit, UnitState::Undone, span)) if target == UnitState::Applied => {
                replacements.push((span, &after[unit.after.clone()]));
                done.push(index);
            }
            _ => skipped.push(index),
        }
    }
    replacements.sort_by_key(|replacement| std::cmp::Reverse(replacement.0.start));
    let mut text = current.to_owned();
    for (span, replacement) in replacements {
        text.replace_range(span, replacement);
    }
    done.sort_unstable();
    skipped.sort_unstable();
    Rewrite {
        text,
        done,
        skipped,
    }
}

fn common<'a>(after: &'a str, units: &[Unit], index: usize) -> &'a str {
    let start = index
        .checked_sub(1)
        .map_or(0, |previous| units[previous].after.end);
    let end = units
        .get(index)
        .map_or(after.len(), |unit| unit.after.start);
    &after[start..end]
}

struct Step {
    position: usize,
    previous: usize,
    state: UnitState,
}

fn walk(before: &str, after: &str, units: &[Unit], current: &str) -> Option<Vec<Placement>> {
    let bytes = current.as_bytes();
    let first = common(after, units, 0);
    if !current.starts_with(first) {
        return None;
    }
    let mut layers: Vec<Vec<Step>> = vec![vec![Step {
        position: first.len(),
        previous: 0,
        state: UnitState::Applied,
    }]];
    for (index, unit) in units.iter().enumerate() {
        let following = common(after, units, index + 1).as_bytes();
        let choices = [
            (UnitState::Applied, after[unit.after.clone()].as_bytes()),
            (UnitState::Undone, before[unit.before.clone()].as_bytes()),
        ];
        let mut next: Vec<Step> = Vec::new();
        for (from, step) in layers[index].iter().enumerate() {
            let rest = &bytes[step.position..];
            for (state, text) in choices {
                if !rest.starts_with(text) || !rest[text.len()..].starts_with(following) {
                    continue;
                }
                let position = step.position + text.len() + following.len();
                if next.iter().all(|other| other.position != position) {
                    next.push(Step {
                        position,
                        previous: from,
                        state,
                    });
                }
            }
        }
        if next.is_empty() || next.len() > MAX_BRANCHES {
            return None;
        }
        layers.push(next);
    }
    let mut at = layers
        .last()?
        .iter()
        .position(|step| step.position == current.len())?;
    let mut placements = vec![
        Placement {
            state: UnitState::Edited,
            span: None,
        };
        units.len()
    ];
    for (index, unit) in units.iter().enumerate().rev() {
        let step = &layers[index + 1][at];
        let length = match step.state {
            UnitState::Applied => unit.after.len(),
            _ => unit.before.len(),
        };
        let end = step.position - common(after, units, index + 1).len();
        placements[index] = Placement {
            state: step.state,
            span: Some(end - length..end),
        };
        at = step.previous;
    }
    Some(placements)
}

struct Anchors {
    after_lines: Vec<Range<usize>>,
    current_lines: Vec<Range<usize>>,
    pairs: Vec<(usize, usize)>,
    current_len: usize,
}

impl Anchors {
    fn new(after: &str, current: &str) -> Self {
        let after_lines = line_ranges(after);
        let current_lines = line_ranges(current);
        let (after_ids, current_ids) = intern_lines(after, &after_lines, current, &current_lines);
        let mut budget = Budget::new(ANCHOR_BUDGET);
        let edits = diff(&after_ids, &current_ids, &mut budget).unwrap_or_else(|| {
            let prefix = after_ids
                .iter()
                .zip(&current_ids)
                .take_while(|(left, right)| left == right)
                .count();
            let suffix = after_ids[prefix..]
                .iter()
                .rev()
                .zip(current_ids[prefix..].iter().rev())
                .take_while(|(left, right)| left == right)
                .count();
            vec![Edit {
                old: prefix..after_ids.len() - suffix,
                new: prefix..current_ids.len() - suffix,
            }]
        });
        let mut pairs = Vec::new();
        let (mut old, mut new) = (0, 0);
        for edit in edits.iter().chain(std::iter::once(&Edit {
            old: after_ids.len()..after_ids.len(),
            new: current_ids.len()..current_ids.len(),
        })) {
            while old < edit.old.start && new < edit.new.start {
                pairs.push((old, new));
                old += 1;
                new += 1;
            }
            old = edit.old.end;
            new = edit.new.end;
        }
        Self {
            after_lines,
            current_lines,
            pairs,
            current_len: current.len(),
        }
    }

    fn line_of(&self, position: usize) -> usize {
        self.after_lines
            .partition_point(|range| range.end <= position)
    }

    fn lower(&self, origin: usize) -> (usize, usize) {
        let line = self.line_of(origin);
        let count = self.pairs.partition_point(|(after, _)| *after <= line);
        let Some(&(after, current)) = count.checked_sub(1).and_then(|last| self.pairs.get(last))
        else {
            return (0, origin.min(self.current_len));
        };
        if after == line {
            let exact =
                self.current_lines[current].start + (origin - self.after_lines[after].start);
            return (exact, exact);
        }
        let low = self.current_lines[current].end;
        let expected = low + origin.saturating_sub(self.after_lines[after].end);
        (low, expected.min(self.current_len))
    }

    fn upper(&self, finish: usize) -> usize {
        let line = self.line_of(finish);
        let count = self.pairs.partition_point(|(after, _)| *after < line);
        match self.pairs.get(count) {
            Some(&(after, current)) if after == line => {
                self.current_lines[current].start + (finish - self.after_lines[after].start)
            }
            Some(&(_, current)) => self.current_lines[current].start,
            None => self.current_len,
        }
    }
}

fn search(before: &str, after: &str, units: &[Unit], current: &str) -> Vec<Placement> {
    let anchors = Anchors::new(after, current);
    let mut floor = 0;
    let mut out = Vec::with_capacity(units.len());
    for (index, unit) in units.iter().enumerate() {
        let gap_start = index
            .checked_sub(1)
            .map_or(0, |previous| units[previous].after.end);
        let gap_end = units
            .get(index + 1)
            .map_or(after.len(), |next| next.after.start);
        let left = tail(&after[gap_start..unit.after.start], CONTEXT);
        let right = head(&after[unit.after.end..gap_end], CONTEXT);
        let (low, expected) = anchors.lower(unit.after.start - left.len());
        let high = anchors
            .upper(unit.after.end + right.len())
            .min(current.len());
        let low = low.max(floor);
        let mut best: Option<(usize, UnitState, usize)> = None;
        for (state, text) in [
            (UnitState::Applied, &after[unit.after.clone()]),
            (UnitState::Undone, &before[unit.before.clone()]),
        ] {
            let pattern = [left, text, right].concat();
            if high < low || high - low < pattern.len() {
                continue;
            }
            for found in memmem::find_iter(&current.as_bytes()[low..high], pattern.as_bytes()) {
                let start = low + found;
                let closer = best.as_ref().is_none_or(|(other, _, _)| {
                    start.abs_diff(expected) < other.abs_diff(expected)
                });
                if closer {
                    best = Some((start, state, text.len()));
                }
            }
        }
        out.push(match best {
            Some((start, state, length)) => {
                let span = start + left.len()..start + left.len() + length;
                floor = span.end;
                Placement {
                    state,
                    span: Some(span),
                }
            }
            None => Placement {
                state: UnitState::Edited,
                span: None,
            },
        });
    }
    out
}
