use std::ops::Range;

use super::{Hunk, Mode, UnitKind};
use crate::context::latex::{balanced_group_end, is_command_character, mask_ignored};

const GROUP_REACH: usize = 64 * 1024;

const MATH_ENVIRONMENTS: [&str; 22] = [
    "equation",
    "equation*",
    "align",
    "align*",
    "alignat",
    "alignat*",
    "flalign",
    "flalign*",
    "gather",
    "gather*",
    "multline",
    "multline*",
    "eqnarray",
    "eqnarray*",
    "math",
    "displaymath",
    "dmath",
    "dmath*",
    "dgroup",
    "dgroup*",
    "subequations",
    "darray",
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Rule {
    Whole,
    Delimiters(Vec<Range<usize>>),
    Outside(Vec<Range<usize>>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Structure {
    pub(crate) span: Range<usize>,
    pub(crate) kind: UnitKind,
    pub(crate) rule: Rule,
}

impl Structure {
    fn triggered_by(&self, hunk: &Range<usize>) -> bool {
        match &self.rule {
            Rule::Whole => touches(hunk, &self.span),
            Rule::Delimiters(delimiters) => delimiters.iter().any(|range| touches(hunk, range)),
            Rule::Outside(inside) => {
                touches(hunk, &self.span)
                    && !inside
                        .iter()
                        .any(|range| range.start <= hunk.start && hunk.end <= range.end)
            }
        }
    }
}

fn touches(hunk: &Range<usize>, range: &Range<usize>) -> bool {
    if hunk.is_empty() {
        range.start < hunk.start && hunk.start < range.end
    } else {
        hunk.start < range.end && range.start < hunk.end
    }
}

pub(crate) struct Structures {
    items: Vec<Structure>,
    reach: Vec<usize>,
}

impl Structures {
    pub(crate) fn scan(mode: Mode, text: &str) -> Self {
        let mut items = match mode {
            Mode::Tex => tex(text),
            Mode::Bib => crate::bibkey::entry_spans(text)
                .into_iter()
                .map(|span| Structure {
                    span,
                    kind: UnitKind::Entry,
                    rule: Rule::Whole,
                })
                .collect(),
            Mode::Typst => dollar_math(text, false),
            Mode::Markdown => dollar_math(text, true),
            Mode::Prose | Mode::Lines => Vec::new(),
        };
        items.sort_by_key(|item| (item.span.start, item.span.end));
        let mut reach = Vec::with_capacity(items.len());
        let mut furthest = 0;
        for item in &items {
            furthest = furthest.max(item.span.end);
            reach.push(furthest);
        }
        Self { items, reach }
    }

    fn cover(&self, hunk: &Range<usize>) -> Option<(Range<usize>, UnitKind)> {
        let mut index = self
            .items
            .partition_point(|item| item.span.start <= hunk.end);
        let mut found: Option<(Range<usize>, UnitKind)> = None;
        while index > 0 {
            index -= 1;
            if self.reach[index] <= hunk.start {
                break;
            }
            let item = &self.items[index];
            if !item.triggered_by(hunk) {
                continue;
            }
            found = Some(match found {
                None => (item.span.clone(), item.kind),
                Some((range, kind)) => (
                    range.start.min(item.span.start)..range.end.max(item.span.end),
                    stronger(kind, item.kind),
                ),
            });
        }
        found
    }
}

pub(crate) fn stronger(left: UnitKind, right: UnitKind) -> UnitKind {
    let rank = |kind: UnitKind| match kind {
        UnitKind::Text | UnitKind::Lines => 0,
        UnitKind::Command => 1,
        UnitKind::Math => 2,
        UnitKind::Environment | UnitKind::Entry => 3,
    };
    if rank(right) > rank(left) {
        right
    } else {
        left
    }
}

pub(crate) fn expand(
    mut hunks: Vec<Hunk>,
    before: &Structures,
    after: &Structures,
    before_len: usize,
) -> Vec<Hunk> {
    if before.items.is_empty() && after.items.is_empty() {
        return hunks;
    }
    let mut rounds = 0;
    loop {
        rounds += 1;
        let mut changed = false;
        for index in 0..hunks.len() {
            let hunk = hunks[index].clone();
            let mut left = 0;
            let mut right = 0;
            let mut kind = hunk.kind;
            if let Some((range, found)) = before.cover(&hunk.before) {
                left = left.max(hunk.before.start.saturating_sub(range.start));
                right = right.max(range.end.saturating_sub(hunk.before.end));
                kind = stronger(kind, found);
            }
            if let Some((range, found)) = after.cover(&hunk.after) {
                left = left.max(hunk.after.start.saturating_sub(range.start));
                right = right.max(range.end.saturating_sub(hunk.after.end));
                kind = stronger(kind, found);
            }
            let room_left = match index.checked_sub(1) {
                Some(previous) => hunk.before.start - hunks[previous].before.end,
                None => hunk.before.start,
            };
            let room_right = match hunks.get(index + 1) {
                Some(next) => next.before.start - hunk.before.end,
                None => before_len - hunk.before.end,
            };
            let left = left.min(room_left);
            let right = right.min(room_right);
            if left == 0 && right == 0 && kind == hunk.kind {
                continue;
            }
            changed = true;
            let target = &mut hunks[index];
            target.before = target.before.start - left..target.before.end + right;
            target.after = target.after.start - left..target.after.end + right;
            target.kind = kind;
        }
        hunks = join_touching(hunks);
        if !changed || rounds > 10_000 {
            return hunks;
        }
    }
}

pub(crate) fn join_touching(hunks: Vec<Hunk>) -> Vec<Hunk> {
    let mut out: Vec<Hunk> = Vec::with_capacity(hunks.len());
    for hunk in hunks {
        match out.last_mut() {
            Some(last) if last.before.end >= hunk.before.start => {
                last.before.end = last.before.end.max(hunk.before.end);
                last.after.end = last.after.end.max(hunk.after.end);
                last.kind = stronger(last.kind, hunk.kind);
            }
            _ => out.push(hunk),
        }
    }
    out
}

struct Chars {
    masked: Vec<char>,
    offsets: Vec<usize>,
}

impl Chars {
    fn new(text: &str) -> Self {
        let chars: Vec<char> = text.chars().collect();
        let mut offsets = Vec::with_capacity(chars.len() + 1);
        let mut at = 0;
        for character in &chars {
            offsets.push(at);
            at += character.len_utf8();
        }
        offsets.push(at);
        Self {
            masked: mask_ignored(&chars),
            offsets,
        }
    }

    fn get(&self, at: usize) -> Option<char> {
        self.masked.get(at).copied()
    }

    fn bytes(&self, range: Range<usize>) -> Range<usize> {
        self.offsets[range.start]..self.offsets[range.end]
    }

    fn group_end(&self, at: usize, open: char, close: char) -> Option<usize> {
        let limit = self.masked.len().min(at.saturating_add(GROUP_REACH));
        balanced_group_end(&self.masked[..limit], at, open, close)
    }

    fn groups_after(&self, mut at: usize) -> (usize, Vec<Range<usize>>) {
        let mut interiors = Vec::new();
        loop {
            let close = match self.get(at) {
                Some('{') => '}',
                Some('[') => ']',
                _ => return (at, interiors),
            };
            let open = self.masked[at];
            let Some(end) = self.group_end(at, open, close) else {
                return (at, interiors);
            };
            interiors.push(at + 1..end - 1);
            at = end;
        }
    }

    fn breaks_paragraph(&self, at: usize) -> bool {
        if self.get(at) != Some('\n') {
            return false;
        }
        let mut cursor = at + 1;
        while matches!(self.get(cursor), Some(' ' | '\t' | '\r')) {
            cursor += 1;
        }
        self.get(cursor) == Some('\n')
    }

    fn find_closing(&self, from: usize, closing: &[char]) -> Option<usize> {
        let mut cursor = from;
        while cursor < self.masked.len() {
            if self.masked[cursor..].starts_with(closing) {
                return Some(cursor + closing.len());
            }
            if self.breaks_paragraph(cursor) {
                return None;
            }
            cursor += if self.masked[cursor] == '\\' { 2 } else { 1 };
        }
        None
    }
}

struct OpenEnvironment {
    name: String,
    start: usize,
    header_end: usize,
}

fn tex(text: &str) -> Vec<Structure> {
    let chars = Chars::new(text);
    let mut out = Vec::new();
    let mut open: Vec<OpenEnvironment> = Vec::new();
    let mut at = 0;
    while at < chars.masked.len() {
        match chars.masked[at] {
            '\\' => at = command(&chars, at, &mut open, &mut out),
            '$' => {
                let display = chars.get(at + 1) == Some('$');
                let closing: &[char] = if display { &['$', '$'] } else { &['$'] };
                let from = at + closing.len();
                match chars.find_closing(from, closing) {
                    Some(end) => {
                        out.push(Structure {
                            span: chars.bytes(at..end),
                            kind: UnitKind::Math,
                            rule: Rule::Whole,
                        });
                        at = end;
                    }
                    None => at = from,
                }
            }
            _ => at += 1,
        }
    }
    out
}

fn command(
    chars: &Chars,
    at: usize,
    open: &mut Vec<OpenEnvironment>,
    out: &mut Vec<Structure>,
) -> usize {
    let mut name_end = at + 1;
    while is_command_character(chars.masked.get(name_end)) {
        name_end += 1;
    }
    if name_end == at + 1 {
        let closing: Option<&[char]> = match chars.get(at + 1) {
            Some('(') => Some(&['\\', ')']),
            Some('[') => Some(&['\\', ']']),
            _ => None,
        };
        if let Some(end) = closing.and_then(|closing| chars.find_closing(at + 2, closing)) {
            out.push(Structure {
                span: chars.bytes(at..end),
                kind: UnitKind::Math,
                rule: Rule::Whole,
            });
            return end;
        }
        return at + 2;
    }
    let name: String = chars.masked[at + 1..name_end].iter().collect();
    match name.as_str() {
        "begin" | "end" => {
            let Some(close) = chars
                .get(name_end)
                .filter(|character| *character == '{')
                .and_then(|_| chars.group_end(name_end, '{', '}'))
            else {
                return name_end;
            };
            let environment: String = chars.masked[name_end + 1..close - 1]
                .iter()
                .collect::<String>()
                .trim()
                .to_owned();
            if name == "begin" {
                let (header_end, _) = chars.groups_after(close);
                open.push(OpenEnvironment {
                    name: environment,
                    start: at,
                    header_end,
                });
            } else if let Some(opened) = open
                .iter()
                .rposition(|item| item.name == environment)
                .and_then(|position| open.split_off(position).into_iter().next())
            {
                let math = MATH_ENVIRONMENTS.contains(&opened.name.as_str());
                out.push(Structure {
                    span: chars.bytes(opened.start..close),
                    kind: if math {
                        UnitKind::Math
                    } else {
                        UnitKind::Environment
                    },
                    rule: if math {
                        Rule::Whole
                    } else {
                        Rule::Delimiters(vec![
                            chars.bytes(opened.start..opened.header_end),
                            chars.bytes(at..close),
                        ])
                    },
                });
            }
            close
        }
        _ => {
            let mut cursor = name_end;
            if chars.get(cursor) == Some('*') {
                cursor += 1;
            }
            let (end, interiors) = chars.groups_after(cursor);
            if !interiors.is_empty() {
                let prose = interiors
                    .into_iter()
                    .filter(|range| {
                        chars.masked[range.clone()]
                            .iter()
                            .any(|c| c.is_whitespace())
                    })
                    .map(|range| chars.bytes(range))
                    .collect();
                out.push(Structure {
                    span: chars.bytes(at..end),
                    kind: UnitKind::Command,
                    rule: Rule::Outside(prose),
                });
            }
            name_end
        }
    }
}

fn dollar_math(text: &str, pandoc: bool) -> Vec<Structure> {
    let chars: Vec<char> = text.chars().collect();
    let mut offsets = Vec::with_capacity(chars.len() + 1);
    let mut position = 0;
    for character in &chars {
        offsets.push(position);
        position += character.len_utf8();
    }
    offsets.push(position);
    let paragraph_break = |at: usize| {
        if chars.get(at) != Some(&'\n') {
            return false;
        }
        let mut cursor = at + 1;
        while matches!(chars.get(cursor), Some(' ' | '\t' | '\r')) {
            cursor += 1;
        }
        chars.get(cursor) == Some(&'\n')
    };
    let mut out = Vec::new();
    let mut at = 0;
    while at < chars.len() {
        match chars[at] {
            '\\' => at += 2,
            '$' => {
                let display = chars.get(at + 1) == Some(&'$');
                let width = if display { 2 } else { 1 };
                let opens = !pandoc
                    || display
                    || chars
                        .get(at + 1)
                        .is_some_and(|character| !character.is_whitespace());
                let mut cursor = at + width;
                let mut end = None;
                while opens && cursor < chars.len() && !paragraph_break(cursor) {
                    if chars[cursor] == '\\' {
                        cursor += 2;
                        continue;
                    }
                    let closes = if display {
                        chars[cursor] == '$' && chars.get(cursor + 1) == Some(&'$')
                    } else {
                        chars[cursor] == '$'
                            && (!pandoc
                                || (!chars[cursor - 1].is_whitespace()
                                    && !chars
                                        .get(cursor + 1)
                                        .is_some_and(|character| character.is_ascii_digit())))
                    };
                    if closes {
                        end = Some(cursor + width);
                        break;
                    }
                    cursor += 1;
                }
                match end {
                    Some(end) => {
                        out.push(Structure {
                            span: offsets[at]..offsets[end],
                            kind: UnitKind::Math,
                            rule: Rule::Whole,
                        });
                        at = end;
                    }
                    None => at += width,
                }
            }
            _ => at += 1,
        }
    }
    out
}
