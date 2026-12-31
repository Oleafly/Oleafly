use std::collections::HashMap;

use super::bib::analyze_bibtex;
use super::filecontents::{
    embedded_bibliographies, embedded_bibliography_at_start, embedded_bibliography_end_span,
    mentions_filecontents, EmbeddedBibliography,
};
use super::text::{is_js_space, is_letter_mark, resolve_project_path, string_of, trim_js, Source};
use super::{Def, DefKind, FileFacts, PackageUse, Use, UseKind, WrittenBibliography};

const SECTION_LEVELS: [(&str, u32); 7] = [
    ("part", 0),
    ("chapter", 1),
    ("section", 2),
    ("subsection", 3),
    ("subsubsection", 4),
    ("paragraph", 5),
    ("subparagraph", 6),
];

const OPAQUE_ENVIRONMENTS: [&str; 7] = [
    "verbatim",
    "verbatim*",
    "Verbatim",
    "Verbatim*",
    "lstlisting",
    "minted",
    "comment",
];

const REFERENCE_COMMANDS: [&str; 27] = [
    "crefrange",
    "Crefrange",
    "cpagerefrange",
    "Cpagerefrange",
    "vpagerefrange",
    "vrefrange",
    "vpageref",
    "fullref",
    "hyperlink",
    "ref",
    "eqref",
    "pageref",
    "autoref",
    "cref",
    "Cref",
    "cpageref",
    "Cpageref",
    "vref",
    "Vref",
    "labelcref",
    "nameref",
    "namecref",
    "fref",
    "sref",
    "labelref",
    "hyperref",
    "subref",
];

const CITATION_COMMANDS: [&str; 32] = [
    "cite",
    "cites",
    "citep",
    "citet",
    "citealp",
    "citealt",
    "citeauthor",
    "citeauthor*",
    "citeyear",
    "citeyearpar",
    "parencite",
    "parencites",
    "textcite",
    "textcites",
    "autocite",
    "autocites",
    "footcite",
    "footcites",
    "smartcite",
    "smartcites",
    "supercite",
    "fullcite",
    "notecite",
    "nocite",
    "volcite",
    "volcites",
    "pvolcite",
    "pvolcites",
    "tvolcite",
    "tvolcites",
    "fvolcite",
    "fvolcites",
];

const IMPORT_COMMANDS: [&str; 6] = [
    "import",
    "subimport",
    "inputfrom",
    "subinputfrom",
    "includefrom",
    "subincludefrom",
];

fn is_name_letter(character: Option<&char>) -> bool {
    character.is_some_and(|character| is_letter_mark(*character) || *character == '@')
}

/// The lexer tests one UTF-16 unit at a time, so in the app a character past
/// the Basic Multilingual Plane never continues a command name there.
pub(crate) fn is_command_character(character: Option<&char>) -> bool {
    is_name_letter(character.filter(|character| character.len_utf16() == 1))
}

fn simple_braced_value(chars: &[char], at: usize) -> Option<(String, usize)> {
    let mut cursor = at;
    while chars
        .get(cursor)
        .is_some_and(|character| *character == ' ' || *character == '\t')
    {
        cursor += 1;
    }
    if chars.get(cursor) != Some(&'{') {
        return None;
    }
    let close = (cursor + 1..chars.len().min(cursor + 128)).find(|index| chars[*index] == '}')?;
    Some((string_of(&chars[cursor + 1..close]), close + 1))
}

fn blank_span(chars: &mut [char], from: usize, to: usize) {
    for character in chars.iter_mut().take(to).skip(from) {
        if *character != '\n' {
            *character = ' ';
        }
    }
}

fn verb_span_end(chars: &[char], command_end: usize) -> Option<usize> {
    let mut delimiter_at = command_end;
    if chars.get(delimiter_at) == Some(&'*') {
        delimiter_at += 1;
    }
    let &delimiter = chars.get(delimiter_at)?;
    if is_js_space(delimiter) {
        return None;
    }
    Some(
        (delimiter_at + 1..chars.len())
            .find(|index| chars[*index] == delimiter || chars[*index] == '\n')
            .map_or(chars.len(), |index| index + 1),
    )
}

pub(crate) fn balanced_group_end(
    chars: &[char],
    at: usize,
    open: char,
    close: char,
) -> Option<usize> {
    if chars.get(at) != Some(&open) {
        return None;
    }
    let mut depth = 0usize;
    let mut cursor = at;
    while cursor < chars.len() {
        let character = chars[cursor];
        if character == '\\' {
            cursor += 2;
            continue;
        }
        if character == open {
            depth += 1;
        } else if character == close {
            depth -= 1;
            if depth == 0 {
                return Some(cursor + 1);
            }
        }
        cursor += 1;
    }
    None
}

fn skip_inline_spaces(chars: &[char], mut at: usize) -> usize {
    while chars
        .get(at)
        .is_some_and(|character| *character == ' ' || *character == '\t')
    {
        at += 1;
    }
    at
}

fn listing_span_end(chars: &[char], command_end: usize, minted: bool) -> Option<usize> {
    let line_end = |from: usize| {
        (from..chars.len())
            .find(|index| chars[*index] == '\n')
            .unwrap_or(chars.len())
    };
    let mut cursor = command_end;
    // listings takes a star as its delimiter.
    if minted && chars.get(cursor) == Some(&'*') {
        cursor += 1;
    }
    cursor = skip_inline_spaces(chars, cursor);
    if chars.get(cursor) == Some(&'[') {
        match balanced_group_end(chars, cursor, '[', ']') {
            Some(end) => cursor = skip_inline_spaces(chars, end),
            None => return Some(line_end(cursor + 1)),
        }
    }
    if minted {
        cursor = skip_inline_spaces(chars, balanced_group_end(chars, cursor, '{', '}')?);
    }
    if chars.get(cursor) == Some(&'{') {
        if !minted {
            // listings ends a braced body at the first `}`: it does not nest or
            // read escapes, and it stops with an error at the end of the line.
            let end = line_end(cursor + 1);
            return Some(
                (cursor + 1..end)
                    .find(|index| chars[*index] == '}')
                    .map_or(end, |index| index + 1),
            );
        }
        return Some(
            balanced_group_end(chars, cursor, '{', '}').unwrap_or_else(|| line_end(cursor + 1)),
        );
    }
    let &delimiter = chars.get(cursor)?;
    if is_js_space(delimiter) {
        return None;
    }
    let end = line_end(cursor + 1);
    Some(
        (cursor + 1..end)
            .find(|index| chars[*index] == delimiter)
            .map_or(end, |index| index + 1),
    )
}

fn url_argument_end(chars: &[char], command: &str, command_end: usize) -> Option<usize> {
    if !matches!(command, "url" | "nolinkurl" | "path" | "href") {
        return None;
    }
    let line_end = (command_end..chars.len()).find(|index| chars[*index] == '\n');
    let line = &chars[..line_end.unwrap_or(chars.len())];
    let star = usize::from(line.get(command_end) == Some(&'*'));
    let mut cursor = skip_inline_spaces(line, command_end + star);
    if line.get(cursor) == Some(&'[') {
        let close = (cursor..line.len()).find(|index| line[*index] == ']')?;
        cursor = skip_inline_spaces(line, close + 1);
    }
    balanced_group_end(line, cursor, '{', '}')
}

fn opaque_environment_end(
    chars: &[char],
    from: usize,
    command_end: usize,
    closed_only: bool,
) -> Option<usize> {
    let (environment, after) = simple_braced_value(chars, command_end)?;
    if !OPAQUE_ENVIRONMENTS.contains(&environment.as_str()) {
        return None;
    }
    let closing: Vec<char> = format!("\\end{{{environment}}}").chars().collect();
    let end = (after..chars.len()).find(|index| chars[*index..].starts_with(&closing));
    if closed_only {
        let opening = &chars[from..after];
        let body = after..end?;
        if body
            .clone()
            .any(|index| chars[index..body.end].starts_with(opening))
        {
            return None;
        }
    }
    Some(end.map_or(chars.len(), |index| index + closing.len()))
}

fn filecontents_bibliography_body(chars: &[char], from: usize) -> Option<(usize, usize, usize)> {
    let line_end = (from..chars.len())
        .find(|index| chars[*index] == '\n')
        .unwrap_or(chars.len());
    let line = string_of(&chars[from..line_end]);
    let (_, header_end_bytes) = embedded_bibliography_at_start(&line)?;
    let header_end = from + line[..header_end_bytes].chars().count();
    let rest = string_of(&chars[header_end..]);
    match embedded_bibliography_end_span(&rest) {
        Some((rel_start, rel_end)) => {
            let body_to = header_end + rest[..rel_start].chars().count();
            let after_footer = header_end + rest[..rel_end].chars().count();
            Some((header_end, body_to, after_footer))
        }
        None => Some((header_end, chars.len(), chars.len())),
    }
}

pub(crate) fn mask_ignored(chars: &[char]) -> Vec<char> {
    mask_regions(chars, false)
}

pub fn mask_ignored_text(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    mask_ignored(&chars).into_iter().collect()
}

fn mask_regions(chars: &[char], closed_only: bool) -> Vec<char> {
    let mut out = chars.to_vec();
    let mut cursor = 0;
    while cursor < chars.len() {
        let character = chars[cursor];
        if character == '%' {
            let end = (cursor..chars.len())
                .find(|index| chars[*index] == '\n')
                .unwrap_or(chars.len());
            blank_span(&mut out, cursor, end);
            cursor = end;
            continue;
        }
        if character != '\\' {
            cursor += 1;
            continue;
        }
        let mut command_end = cursor + 1;
        while is_command_character(chars.get(command_end)) {
            command_end += 1;
        }
        let name = string_of(&chars[cursor + 1..command_end]);
        let inline_end = match name.as_str() {
            "verb" => verb_span_end(chars, command_end),
            "lstinline" => listing_span_end(chars, command_end, false),
            "mintinline" => listing_span_end(chars, command_end, true),
            _ => None,
        };
        if let Some(end) = inline_end {
            blank_span(&mut out, cursor, end);
            cursor = end.max(cursor + 1);
            continue;
        }
        if let Some(end) = url_argument_end(chars, &name, command_end) {
            cursor = end;
            continue;
        }
        if name == "begin" {
            if let Some(end) = opaque_environment_end(chars, cursor, command_end, closed_only) {
                blank_span(&mut out, cursor, end);
                cursor = end;
                continue;
            }
            if let Some((body_from, body_to, after_footer)) =
                filecontents_bibliography_body(chars, cursor)
            {
                blank_span(&mut out, body_from, body_to);
                cursor = after_footer;
                continue;
            }
        }
        cursor = if command_end > cursor + 1 {
            command_end
        } else {
            (cursor + 2).min(chars.len())
        };
    }
    out
}

fn group_index(chars: &[char]) -> HashMap<usize, usize> {
    let mut closing = HashMap::new();
    let mut square = Vec::new();
    let mut brace = Vec::new();
    let mut cursor = 0;
    while cursor < chars.len() {
        match chars[cursor] {
            '\\' => cursor += 1,
            '[' => square.push(cursor),
            '{' => brace.push(cursor),
            ']' => {
                if let Some(open) = square.pop() {
                    closing.insert(open, cursor + 1);
                }
            }
            '}' => {
                if let Some(open) = brace.pop() {
                    closing.insert(open, cursor + 1);
                }
            }
            _ => {}
        }
        cursor += 1;
    }
    closing
}

#[derive(Clone, Copy, Debug)]
struct Group {
    open: char,
    content_from: usize,
    content_to: usize,
    complete: bool,
}

fn command_groups(masked: &[char], offset: usize, closing: &HashMap<usize, usize>) -> Vec<Group> {
    let mut groups = Vec::new();
    let mut cursor = offset;
    loop {
        while cursor < masked.len() && is_js_space(masked[cursor]) {
            cursor += 1;
        }
        let Some(&open) = masked.get(cursor) else {
            break;
        };
        if open != '[' && open != '{' {
            break;
        }
        let to = closing.get(&cursor).copied();
        groups.push(Group {
            open,
            content_from: cursor + 1,
            content_to: to.map_or(cursor + 1, |to| to - 1),
            complete: to.is_some(),
        });
        match to {
            Some(to) => cursor = to,
            None => break,
        }
    }
    groups
}

fn flush_token(logical: &mut Vec<(char, usize)>, result: &mut Vec<(String, usize)>) {
    let start = logical
        .iter()
        .position(|(character, _)| !is_js_space(*character));
    let end = logical
        .iter()
        .rposition(|(character, _)| !is_js_space(*character));
    if let (Some(start), Some(end)) = (start, end) {
        let name: String = logical[start..=end]
            .iter()
            .map(|(character, _)| character)
            .collect();
        if !name.is_empty() && name != "*" {
            result.push((name, logical[start].1));
        }
    }
    logical.clear();
}

fn comment_end(source: &[char], group: &Group, cursor: usize) -> Option<usize> {
    let mut slashes = 0;
    let mut back = cursor;
    while back > group.content_from && source[back - 1] == '\\' {
        slashes += 1;
        back -= 1;
    }
    if slashes % 2 != 0 {
        return None;
    }
    let mut next = cursor + 1;
    while next < group.content_to && source[next] != '\n' && source[next] != '\r' {
        next += 1;
    }
    Some(
        if next < group.content_to && source[next] == '\r' && source.get(next + 1) == Some(&'\n') {
            next + 2
        } else if next < group.content_to {
            next + 1
        } else {
            next
        },
    )
}

fn logical_tokens(source: &[char], group: &Group, split: bool) -> Vec<(String, usize)> {
    if !group.complete {
        return Vec::new();
    }
    let mut result = Vec::new();
    let mut logical: Vec<(char, usize)> = Vec::new();
    let mut cursor = group.content_from;
    while cursor < group.content_to {
        let character = source[cursor];
        if character == '%' {
            if let Some(next) = comment_end(source, group, cursor) {
                cursor = next;
                continue;
            }
        }
        if split && (character == ',' || character == ';') {
            flush_token(&mut logical, &mut result);
            cursor += 1;
            continue;
        }
        logical.push((character, cursor));
        cursor += 1;
    }
    flush_token(&mut logical, &mut result);
    result
}

fn command_at(chars: &[char], at: usize) -> Option<(String, usize)> {
    if chars.get(at) != Some(&'\\') {
        return None;
    }
    let mut end = at + 1;
    while is_name_letter(chars.get(end)) {
        end += 1;
    }
    (end > at + 1).then(|| (string_of(&chars[at + 1..end]), end))
}

fn commands(chars: &[char]) -> Vec<(String, usize, usize)> {
    let mut found = Vec::new();
    let mut cursor = 0;
    while cursor < chars.len() {
        if chars[cursor] == '\\' {
            if let Some((name, end)) = command_at(chars, cursor) {
                let after = if chars.get(end) == Some(&'*') {
                    end + 1
                } else {
                    end
                };
                found.push((name, cursor, after));
                cursor = end;
                continue;
            }
            cursor += 2;
            continue;
        }
        cursor += 1;
    }
    found
}

fn match_brace(chars: &[char], open: usize) -> Option<usize> {
    let mut depth = 0i32;
    let mut index = open;
    while index < chars.len() {
        match chars[index] {
            '\\' => index += 1,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(index);
                }
            }
            _ => {}
        }
        index += 1;
    }
    None
}

fn skip_spaces(chars: &[char], mut at: usize) -> usize {
    while at < chars.len() && is_js_space(chars[at]) {
        at += 1;
    }
    at
}

fn paragraph_end(chars: &[char], from: usize) -> usize {
    (from..chars.len())
        .find(|&at| {
            chars[at] == '\n' && chars.get(skip_inline_spaces(chars, at + 1)) == Some(&'\n')
        })
        .unwrap_or(chars.len())
}

fn heading_title_brace(chars: &[char], from: usize) -> Option<usize> {
    let mut at = from;
    if chars.get(at) == Some(&'[') {
        let end = paragraph_end(chars, at);
        at += 1;
        while at < end && chars[at] != ']' {
            at = match chars[at] {
                '\\' => at + 2,
                '{' => match_brace(chars, at).filter(|close| *close < end)? + 1,
                _ => at + 1,
            };
        }
        if at >= end {
            return None;
        }
        at = skip_spaces(chars, at + 1);
    }
    (chars.get(at) == Some(&'{')).then_some(at)
}

fn definition_bodies(chars: &[char]) -> Vec<(usize, usize)> {
    let mut spans = Vec::new();
    for (name, _, after) in commands(chars) {
        let defines = matches!(
            name.as_str(),
            "newcommand"
                | "renewcommand"
                | "providecommand"
                | "DeclareRobustCommand"
                | "def"
                | "gdef"
                | "edef"
                | "xdef"
        );
        if !defines {
            continue;
        }
        let mut cursor = skip_spaces(chars, after);
        if chars.get(cursor) == Some(&'{') {
            match match_brace(chars, cursor) {
                Some(close) => cursor = close + 1,
                None => continue,
            }
        } else if let Some((_, end)) = command_at(chars, cursor) {
            cursor = end;
        } else {
            continue;
        }
        loop {
            cursor = skip_spaces(chars, cursor);
            match chars.get(cursor) {
                Some('[') => match (cursor..chars.len()).find(|index| chars[*index] == ']') {
                    Some(close) => cursor = close + 1,
                    None => break,
                },
                Some('#') => cursor += 2,
                _ => break,
            }
        }
        if chars.get(cursor) == Some(&'{') {
            if let Some(close) = match_brace(chars, cursor) {
                spans.push((cursor, close + 1));
            }
        }
    }
    spans
}

struct Facts<'a> {
    file: &'a str,
    source: &'a Source,
    facts: FileFacts,
}

impl Facts<'_> {
    fn def(&mut self, kind: DefKind, name: String, from: usize, level: Option<u32>) {
        let line = self.source.line_of(from);
        self.facts.defs.push(Def {
            kind,
            name,
            file: self.file.to_string(),
            from,
            line,
            level,
            explicit: true,
        });
    }

    fn use_(&mut self, kind: UseKind, name: String, from: usize, target: Option<String>) {
        let line = self.source.line_of(from);
        self.facts.uses.push(Use {
            kind,
            name,
            file: self.file.to_string(),
            from,
            line,
            target,
            typst_at: false,
        });
    }
}

fn sections(facts: &mut Facts<'_>, masked: &[char]) {
    let bodies = definition_bodies(masked);
    let mut cursor = 0;
    while cursor < masked.len() {
        if masked[cursor] != '\\' {
            cursor += 1;
            continue;
        }
        let Some((name, end)) = command_at(masked, cursor) else {
            cursor += 2;
            continue;
        };
        let Some(level) = SECTION_LEVELS
            .iter()
            .find(|(section, _)| *section == name)
            .map(|(_, level)| *level)
        else {
            cursor = end;
            continue;
        };
        let mut open = end;
        if masked.get(open) == Some(&'*') {
            open += 1;
        }
        let Some(open) = heading_title_brace(masked, skip_spaces(masked, open)) else {
            cursor = end;
            continue;
        };
        if bodies
            .iter()
            .any(|(from, to)| cursor >= *from && cursor < *to)
        {
            cursor = end;
            continue;
        }
        let Some(close) = match_brace(masked, open) else {
            cursor = end;
            continue;
        };
        let title = trim_js(&string_of(&masked[open + 1..close])).to_string();
        facts.def(DefKind::Section, title, open + 1, Some(level));
        cursor = close + 1;
    }
}

fn simple_group_after(chars: &[char], at: usize) -> Option<(usize, usize)> {
    let open = skip_spaces(chars, at);
    if chars.get(open) != Some(&'{') {
        return None;
    }
    let close = (open + 1..chars.len()).find(|index| chars[*index] == '}')?;
    Some((open + 1, close))
}

fn legacy_brace_definitions(facts: &mut Facts<'_>, masked: &[char]) {
    for (name, start, _) in commands(masked) {
        let kind = match name.as_str() {
            "newglossaryentry" | "newacronym" => DefKind::Label,
            "bibitem" => DefKind::Bibentry,
            _ => continue,
        };
        let end = start + 1 + name.chars().count();
        if masked.get(end) == Some(&'*') {
            continue;
        }
        let mut cursor = skip_spaces(masked, end);
        if name != "newglossaryentry" && masked.get(cursor) == Some(&'[') {
            match (cursor..masked.len()).find(|index| masked[*index] == ']') {
                Some(close) => cursor = skip_spaces(masked, close + 1),
                None => continue,
            }
        }
        let Some((from, to)) = simple_group_after(masked, cursor) else {
            continue;
        };
        let raw = string_of(&masked[from..to]);
        facts.def(kind, trim_js(&raw).to_string(), from, None);
        if kind == DefKind::Label {
            if let Some(def) = facts.facts.defs.last_mut() {
                def.explicit = false;
            }
        }
    }
}

fn legacy_inputs(facts: &mut Facts<'_>, masked: &[char], raw_source: &[char]) {
    for (name, start, _) in commands(masked) {
        if name != "input" && name != "include" {
            continue;
        }
        let end = start + 1 + name.chars().count();
        let Some((from, to)) = simple_group_after(masked, end) else {
            continue;
        };
        let raw = trim_js(&string_of(&masked[from..to])).to_string();
        let whole = string_of(&raw_source[start..(to + 1).min(raw_source.len())]);
        let kind = if whole.contains("import") {
            UseKind::Import
        } else {
            UseKind::Include
        };
        let target = resolve_project_path(facts.file, &raw, None);
        facts.use_(kind, raw, from, target);
    }
}

fn add_macro_definitions(facts: &mut Facts<'_>, masked: &[char]) {
    for (name, _, after) in commands(masked) {
        let defined = match name.as_str() {
            "newcommand"
            | "renewcommand"
            | "providecommand"
            | "DeclareRobustCommand"
            | "NewDocumentCommand"
            | "RenewDocumentCommand"
            | "ProvideDocumentCommand"
            | "DeclareDocumentCommand" => command_definition(masked, &name, after),
            "def" | "gdef" | "edef" | "xdef" => primitive_definition(masked, after),
            "DeclareMathOperator" => math_operator_definition(masked, after),
            _ => None,
        };
        if let Some((macro_name, from)) = defined {
            facts.def(DefKind::Macro, macro_name, from, None);
        }
    }
}

fn command_definition(masked: &[char], name: &str, after: usize) -> Option<(String, usize)> {
    let mut cursor = skip_spaces(masked, after);
    let braced = masked.get(cursor) == Some(&'{');
    if braced {
        cursor = skip_spaces(masked, cursor + 1);
    }
    let (macro_name, end) = command_at(masked, cursor)?;
    let mut next = end;
    if braced {
        next = skip_spaces(masked, next);
        if masked.get(next) != Some(&'}') {
            return None;
        }
        next += 1;
    }
    let has_body = if name.ends_with("DocumentCommand") {
        has_xparse_body(masked, next)
    } else {
        has_classic_body(masked, next)
    };
    has_body.then_some((macro_name, cursor + 1))
}

fn has_xparse_body(masked: &[char], at: usize) -> bool {
    skip_group(masked, at).is_some_and(|spec_close| skip_group(masked, spec_close).is_some())
}

fn has_classic_body(masked: &[char], at: usize) -> bool {
    let mut cursor = skip_spaces(masked, at);
    let mut optional = 0;
    while masked.get(cursor) == Some(&'[') && optional < 2 {
        match (cursor..masked.len()).find(|index| masked[*index] == ']') {
            Some(close) => cursor = skip_spaces(masked, close + 1),
            None => break,
        }
        optional += 1;
    }
    masked.get(cursor) == Some(&'{')
}

fn primitive_definition(masked: &[char], after: usize) -> Option<(String, usize)> {
    let cursor = skip_spaces(masked, after);
    if masked.get(cursor) != Some(&'\\') {
        return None;
    }
    let (macro_name, mut next) = match command_at(masked, cursor) {
        Some(found) => found,
        None => {
            let symbol = masked.get(cursor + 1)?;
            (symbol.to_string(), cursor + 2)
        }
    };
    loop {
        let spaced = skip_spaces(masked, next);
        if masked.get(spaced) == Some(&'#')
            && masked
                .get(spaced + 1)
                .is_some_and(|digit| ('1'..='9').contains(digit))
        {
            next = spaced + 2;
        } else {
            break;
        }
    }
    let open = skip_spaces(masked, next);
    let complete = masked.get(open) == Some(&'{') && match_brace(masked, open).is_some();
    complete.then_some((macro_name, cursor + 1))
}

fn math_operator_definition(masked: &[char], after: usize) -> Option<(String, usize)> {
    let cursor = skip_spaces(masked, after);
    if masked.get(cursor) != Some(&'{') {
        return None;
    }
    let inner = skip_spaces(masked, cursor + 1);
    let (operator, end) = command_at(masked, inner)?;
    let close = skip_spaces(masked, end);
    if masked.get(close) != Some(&'}') {
        return None;
    }
    let has_body = masked.get(skip_spaces(masked, close + 1)) == Some(&'{');
    has_body.then_some((operator, inner + 1))
}

fn skip_group(chars: &[char], at: usize) -> Option<usize> {
    let open = skip_spaces(chars, at);
    if chars.get(open) != Some(&'{') {
        return None;
    }
    match_brace(chars, open).map(|close| close + 1)
}

fn citation_key_groups(command: &str, braced: Vec<Group>) -> Vec<Group> {
    let all = command.ends_with("cites");
    if command.contains("volcite") {
        return if all {
            braced
                .into_iter()
                .enumerate()
                .filter(|(index, _)| index % 2 == 1)
                .map(|(_, group)| group)
                .collect()
        } else {
            braced.into_iter().last().into_iter().collect()
        };
    }
    if all {
        braced
    } else {
        braced.into_iter().take(1).collect()
    }
}

fn key_uses(
    facts: &mut Facts<'_>,
    source: &[char],
    masked: &[char],
    closing: &HashMap<usize, usize>,
) {
    for (name, _, after) in commands(masked) {
        if name == "label" || name == "hypertarget" {
            label_defs(facts, source, &command_groups(masked, after, closing));
        } else if name == "hyperref" {
            hyperref_uses(facts, source, &command_groups(masked, after, closing));
        } else if REFERENCE_COMMANDS.contains(&name.as_str()) {
            let groups = command_groups(masked, after, closing);
            reference_uses(facts, source, &name, &groups);
        } else {
            let lower = name.to_lowercase();
            if CITATION_COMMANDS.contains(&lower.as_str()) {
                let groups = command_groups(masked, after, closing);
                citation_uses(facts, source, &lower, groups);
            }
        }
    }
}

fn label_defs(facts: &mut Facts<'_>, source: &[char], groups: &[Group]) {
    if let Some(group) = groups.iter().find(|group| group.open == '{') {
        for (token, from) in logical_tokens(source, group, false) {
            facts.def(DefKind::Label, token, from, None);
        }
    }
}

/// `\hyperref[...]{...}`: the optional group holds the reference.
fn hyperref_uses(facts: &mut Facts<'_>, source: &[char], groups: &[Group]) {
    if let Some(group) = groups.iter().find(|group| group.open == '[') {
        for (token, from) in logical_tokens(source, group, false) {
            facts.use_(UseKind::Ref, token, from, None);
        }
    }
}

fn reference_uses(facts: &mut Facts<'_>, source: &[char], name: &str, groups: &[Group]) {
    let take = if name.to_ascii_lowercase().ends_with("range") {
        2
    } else {
        1
    };
    for group in groups.iter().filter(|group| group.open == '{').take(take) {
        for (token, from) in logical_tokens(source, group, true) {
            facts.use_(UseKind::Ref, token, from, None);
        }
    }
}

fn citation_uses(facts: &mut Facts<'_>, source: &[char], lower: &str, groups: Vec<Group>) {
    let braced: Vec<Group> = groups
        .into_iter()
        .filter(|group| group.open == '{')
        .collect();
    if braced.is_empty() {
        return;
    }
    if lower == "nocite"
        && braced.iter().any(|group| {
            group.complete
                && string_of(&source[group.content_from..group.content_to])
                    .split(',')
                    .any(|key| trim_js(key) == "*")
        })
    {
        facts.facts.cites_all = true;
    }
    for group in citation_key_groups(lower, braced) {
        for (token, from) in logical_tokens(source, &group, true) {
            facts.use_(UseKind::Cite, token, from, None);
        }
    }
}

fn edge_uses(
    facts: &mut Facts<'_>,
    source: &[char],
    masked: &[char],
    closing: &HashMap<usize, usize>,
) {
    for (name, start, after) in commands(masked) {
        match name.as_str() {
            "subfile" | "InputIfFileExists" => {
                include_use(facts, masked, start + 1 + name.chars().count());
            }
            _ if IMPORT_COMMANDS
                .iter()
                .any(|command| command.eq_ignore_ascii_case(&name)) =>
            {
                import_use(facts, masked, after);
            }
            "graphicspath" | "svgpath" => graphics_search_paths(facts, masked, after, closing),
            "includegraphics" | "includesvg" => {
                graphic_uses(facts, source, masked, after, closing);
            }
            "bibliography" | "addbibresource" | "addglobalbib" | "addsectionbib" => {
                bibliography_uses(facts, source, masked, &name, after, closing);
            }
            "usepackage" | "RequirePackage" => {
                package_uses(facts, source, masked, after, closing);
            }
            _ => {}
        }
    }
}

fn first_braced_group(
    masked: &[char],
    after: usize,
    closing: &HashMap<usize, usize>,
) -> Option<Group> {
    command_groups(masked, after, closing)
        .into_iter()
        .find(|group| group.open == '{')
}

fn include_use(facts: &mut Facts<'_>, masked: &[char], from: usize) {
    let Some((group_from, group_to)) = simple_group_after(masked, from) else {
        return;
    };
    let raw = trim_js(&string_of(&masked[group_from..group_to])).to_string();
    let target = resolve_project_path(facts.file, &raw, None);
    facts.use_(UseKind::Include, raw, group_from, target);
}

fn import_use(facts: &mut Facts<'_>, masked: &[char], after: usize) {
    let Some((dir_from, dir_to)) = simple_group_after(masked, after) else {
        return;
    };
    let Some((file_from, file_to)) = simple_group_after(masked, dir_to + 1) else {
        return;
    };
    let directory = trim_js(&string_of(&masked[dir_from..dir_to]))
        .trim_end_matches('/')
        .to_string();
    let raw = format!(
        "{directory}/{}",
        trim_js(&string_of(&masked[file_from..file_to]))
    );
    let target = resolve_project_path(facts.file, &raw, None);
    facts.use_(UseKind::Import, raw, file_from, target);
}

fn graphics_search_paths(
    facts: &mut Facts<'_>,
    masked: &[char],
    after: usize,
    closing: &HashMap<usize, usize>,
) {
    let Some(outer) = first_braced_group(masked, after, closing) else {
        return;
    };
    let inner = command_groups(masked, outer.content_from, closing);
    for group in inner
        .iter()
        .filter(|group| group.open == '{' && group.complete)
    {
        let folder =
            trim_js(&string_of(&masked[group.content_from..group.content_to])).replace('"', "");
        if !folder.is_empty() && !facts.facts.search_paths.contains(&folder) {
            facts.facts.search_paths.push(folder);
        }
    }
}

fn graphic_uses(
    facts: &mut Facts<'_>,
    source: &[char],
    masked: &[char],
    after: usize,
    closing: &HashMap<usize, usize>,
) {
    let Some(group) = first_braced_group(masked, after, closing) else {
        return;
    };
    for (token, from) in logical_tokens(source, &group, false) {
        let target = resolve_project_path(facts.file, &token, None);
        facts.use_(UseKind::Asset, token, from, target);
    }
}

/// `\bibliography{a,b}` and the biblatex resource commands, where `name` is
/// the command and `after` the offset just past it. Only `\bibliography`
/// splits its argument on commas and defaults to the `.bib` extension.
fn bibliography_uses(
    facts: &mut Facts<'_>,
    source: &[char],
    masked: &[char],
    name: &str,
    after: usize,
    closing: &HashMap<usize, usize>,
) {
    let Some(group) = first_braced_group(masked, after, closing) else {
        return;
    };
    let split = name == "bibliography";
    for (token, from) in logical_tokens(source, &group, split) {
        let extension = (name == "bibliography").then_some(".bib");
        let target = resolve_project_path(facts.file, &token, extension);
        facts.use_(UseKind::Bibliography, token, from, target);
    }
}

fn package_uses(
    facts: &mut Facts<'_>,
    source: &[char],
    masked: &[char],
    after: usize,
    closing: &HashMap<usize, usize>,
) {
    let Some(group) = first_braced_group(masked, after, closing) else {
        return;
    };
    for (token, from) in logical_tokens(source, &group, true) {
        let line = facts.source.line_of(from);
        facts.facts.packages.push(PackageUse {
            name: token,
            file: facts.file.to_string(),
            line,
        });
    }
}

fn written_bibliographies(
    file: &str,
    source: &Source,
    masked: &[char],
) -> Vec<WrittenBibliography> {
    let text = string_of(masked);
    embedded_bibliographies(&text)
        .into_iter()
        .map(|EmbeddedBibliography { name, body }| {
            let from = text[..body.start].chars().count();
            let to = from + text[body].chars().count();
            let lines_before = source.line_of(from) - 1;
            let mut entries = analyze_bibtex(file, &string_of(&source.chars[from..to])).defs;
            for entry in &mut entries {
                entry.from += from;
                entry.line += lines_before;
            }
            WrittenBibliography {
                name,
                file: file.to_string(),
                entries,
            }
        })
        .collect()
}

pub(crate) fn analyze(file: &str, text: &str) -> FileFacts {
    let source = Source::new(text);
    let chars = source.chars.clone();
    let masked = mask_ignored(&chars);
    let code = mask_regions(&chars, true);
    let closing = group_index(&masked);
    let mut facts = Facts {
        file,
        source: &source,
        facts: FileFacts::default(),
    };
    sections(&mut facts, &code);
    legacy_brace_definitions(&mut facts, &code);
    legacy_inputs(&mut facts, &code, &chars);
    add_macro_definitions(&mut facts, &masked);
    key_uses(&mut facts, &chars, &masked, &closing);
    edge_uses(&mut facts, &chars, &masked, &closing);
    if mentions_filecontents(text) {
        facts.facts.written = written_bibliographies(file, &source, &masked);
    }
    facts.facts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_macro_name_keeps_an_astral_letter_the_lexer_would_stop_at() {
        let chars: Vec<char> = "\\foo\u{1D431}{".chars().collect();
        assert_eq!(command_at(&chars, 0), Some(("foo\u{1D431}".to_string(), 5)));
        assert!(!is_command_character(Some(&'\u{1D431}')));
    }

    fn names(facts: &FileFacts, kind: DefKind) -> Vec<String> {
        facts
            .defs
            .iter()
            .filter(|def| def.kind == kind)
            .map(|def| def.name.clone())
            .collect()
    }

    fn uses(facts: &FileFacts, kind: UseKind) -> Vec<String> {
        facts
            .uses
            .iter()
            .filter(|use_| use_.kind == kind)
            .map(|use_| use_.name.clone())
            .collect()
    }

    #[test]
    fn sections_labels_and_references() {
        let facts = analyze(
            "main.tex",
            "\\section{Intro to \\texttt{x}}\\label{sec:intro}\n\\subsection*{Aside}\nSee \\ref{sec:intro}, \\cref{a,b} and \\eqref{eq}.\n",
        );
        assert_eq!(
            names(&facts, DefKind::Section),
            ["Intro to \\texttt{x}", "Aside"]
        );
        assert_eq!(
            facts
                .defs
                .iter()
                .find(|def| def.name == "Aside")
                .unwrap()
                .level,
            Some(3)
        );
        assert_eq!(names(&facts, DefKind::Label), ["sec:intro"]);
        assert_eq!(uses(&facts, UseKind::Ref), ["sec:intro", "a", "b", "eq"]);
    }

    #[test]
    fn citations_take_their_key_groups() {
        let facts = analyze(
            "main.tex",
            "\\cite{a, b}\\citep[p.~2]{c}\\textcites{d}{e}\\citeauthor*{f}\n",
        );
        assert_eq!(uses(&facts, UseKind::Cite), ["a", "b", "c", "d", "e", "f"]);
    }

    #[test]
    fn comments_and_verbatim_hide_commands() {
        let facts = analyze(
            "main.tex",
            "% \\label{hidden}\n\\begin{verbatim}\n\\cite{nope}\n\\end{verbatim}\n50\\% \\cite{yes}\n\\verb|\\cite{no}|\n",
        );
        assert!(names(&facts, DefKind::Label).is_empty());
        assert_eq!(uses(&facts, UseKind::Cite), ["yes"]);
    }

    #[test]
    fn macros_glossaries_and_inputs() {
        let facts = analyze(
            "chapters/main.tex",
            "\\newcommand{\\R}{\\mathbb{R}}\\newcommand\\N[1]{x}\\DeclareMathOperator{\\argmax}{arg\\,max}\\def\\foo#1{#1}\n\\newacronym{gpu}{GPU}{graphics}\n\\input{intro}\\include{methods.tex}\\subimport{parts/}{x}\n",
        );
        assert_eq!(names(&facts, DefKind::Macro), ["R", "N", "argmax", "foo"]);
        assert_eq!(names(&facts, DefKind::Label), ["gpu"]);
        let inputs: Vec<(String, Option<String>)> = facts
            .uses
            .iter()
            .filter(|use_| matches!(use_.kind, UseKind::Include | UseKind::Import))
            .map(|use_| (use_.name.clone(), use_.target.clone()))
            .collect();
        assert_eq!(
            inputs,
            [
                ("intro".to_string(), Some("chapters/intro".to_string())),
                (
                    "methods.tex".to_string(),
                    Some("chapters/methods.tex".to_string())
                ),
                ("parts/x".to_string(), Some("chapters/parts/x".to_string())),
            ]
        );
    }

    #[test]
    fn verb_spans_and_opaque_environments_are_blanked_but_keep_their_line_breaks() {
        let source = "a\\verb*|x y|b\n\\begin{lstlisting}\nk\n\\end{lstlisting}c\\verb x";
        let chars: Vec<char> = source.chars().collect();
        let masked: String = mask_ignored(&chars).into_iter().collect();
        assert_eq!(
            masked,
            format!(
                "a{}b\n{}\n \n{}c\\verb x",
                " ".repeat(11),
                " ".repeat(18),
                " ".repeat(16)
            )
        );
    }

    #[test]
    fn key_groups_skip_comments_but_keep_escaped_percent_signs() {
        let facts = analyze("main.tex", "\\cite{a % note\n, b\\%c}\n");
        assert_eq!(uses(&facts, UseKind::Cite), ["a", "b\\%c"]);
    }

    #[test]
    fn every_macro_definition_form_names_its_macro_once_it_has_a_body() {
        let facts = analyze(
            "main.tex",
            "\\NewDocumentCommand{\\xa}{m}{b}\\DeclareDocumentCommand\\xb{O{x}m}{c}\\NewDocumentCommand{\\xc}{m}\n\\newcommand{\\ya}[2][d]{z}\\newcommand{\\yb}[1]\n\\def\\za#1#2{y}\\def\\!{z}\\def\\zb#1\n\\DeclareMathOperator{\\op}{x}\\DeclareMathOperator{\\opx}\n",
        );
        assert_eq!(
            names(&facts, DefKind::Macro),
            ["xa", "xb", "ya", "za", "!", "op"]
        );
    }

    #[test]
    fn reference_and_citation_commands_pick_their_groups() {
        let facts = analyze(
            "main.tex",
            "\\label{l1}\\hypertarget{h1}{t}\\crefrange{a}{b}{c}\\ref{x,y}{z}\\hyperref[r1]{text}\\volcite{1}{k}\\volcites{1}{k}{2}{j}\n",
        );
        assert_eq!(names(&facts, DefKind::Label), ["l1", "h1"]);
        assert_eq!(uses(&facts, UseKind::Ref), ["a", "b", "x", "y", "r1"]);
        assert_eq!(uses(&facts, UseKind::Cite), ["k", "k", "j"]);
    }

    #[test]
    fn inline_listings_are_masked_like_verb() {
        let facts = analyze(
            "main.tex",
            "\\lstinline|\\cite{x}| \\lstinline[language=C]{a % \\cite{y}} \\mintinline{python}|\\cite{z}| \\mintinline[o]{c}{\\cite{w}}\n\\lstinline|a%b| see \\cref{alg:a}\n",
        );
        assert!(uses(&facts, UseKind::Cite).is_empty());
        assert_eq!(uses(&facts, UseKind::Ref), ["alg:a"]);
    }

    #[test]
    fn nocite_star_cites_everything_and_subref_is_a_reference() {
        let facts = analyze("main.tex", "\\nocite{*}\\subref{fig:a}\n");
        assert!(facts.cites_all);
        assert!(uses(&facts, UseKind::Cite).is_empty());
        assert_eq!(uses(&facts, UseKind::Ref), ["fig:a"]);
        assert!(!analyze("main.tex", "\\nocite{a}\n").cites_all);
    }

    #[test]
    fn graphicspath_folders_are_collected() {
        let facts = analyze(
            "main.tex",
            "\\graphicspath{{figures/}{\"img dir/\"}}\\svgpath{{svg/}}\n% \\graphicspath{{hidden/}}\n",
        );
        assert_eq!(facts.search_paths, ["figures/", "img dir/", "svg/"]);
    }

    #[test]
    fn packages_split_on_commas() {
        let facts = analyze(
            "main.tex",
            "\\usepackage[utf8]{inputenc}\n\\usepackage{graphicx,hyperref}\n",
        );
        let names: Vec<&str> = facts
            .packages
            .iter()
            .map(|package| package.name.as_str())
            .collect();
        assert_eq!(names, ["inputenc", "graphicx", "hyperref"]);
        assert_eq!(facts.packages[1].line, 2);
    }
}
