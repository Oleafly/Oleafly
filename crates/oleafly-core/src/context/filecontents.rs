use std::ops::Range;
use std::sync::LazyLock;

use regex::Regex;

use super::latex::mask_ignored;
use super::text::unquoted;

const MARKER: &str = "filecontents";
static HEADER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"\\begin\s*\{filecontents\*?\}\s*(?:\[[^\[\]]*\]\s*)?\{([^{}]*\.[bB][iI][bB]"?)\s*\}"#,
    )
    .expect("a valid pattern")
});
static FOOTER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\\end\s*\{filecontents\*?\}").expect("a valid pattern"));

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EmbeddedBibliography {
    pub name: String,
    pub body: Range<usize>,
}

pub fn mentions_filecontents(text: &str) -> bool {
    text.contains(MARKER)
}

fn opens_comment(text: &str) -> bool {
    let mut escaped = false;
    for character in text.chars() {
        if character == '%' && !escaped {
            return true;
        }
        escaped = character == '\\' && !escaped;
    }
    false
}

pub fn embedded_bibliography_header(line: &str) -> Option<(String, usize, usize)> {
    if !mentions_filecontents(line) {
        return None;
    }
    let header = HEADER.captures(line)?;
    let whole = header.get(0)?;
    (!opens_comment(&line[..whole.start()]))
        .then(|| (unquoted(&header[1]).to_string(), whole.start(), whole.end()))
}

pub fn embedded_bibliography_name(line: &str) -> Option<String> {
    embedded_bibliography_header(line).map(|(name, _, _)| name)
}

pub fn embedded_bibliography_at_start(line: &str) -> Option<(String, usize)> {
    let (name, start, end) = embedded_bibliography_header(line)?;
    (start == 0).then_some((name, end))
}

fn embedded_bibliography_end_span(text: &str) -> Option<(usize, usize)> {
    if !mentions_filecontents(text) {
        return None;
    }
    FOOTER
        .find(text)
        .map(|footer| (footer.start(), footer.end()))
}

pub fn closed_bibliography_end_span(after_header: &str) -> Option<(usize, usize)> {
    let (start, end) = embedded_bibliography_end_span(after_header)?;
    let opened_again = after_header[..start]
        .lines()
        .any(|line| embedded_bibliography_header(line).is_some());
    (!opened_again).then_some((start, end))
}

fn footer_start(line: &str) -> Option<usize> {
    embedded_bibliography_end_span(line).map(|(start, _)| start)
}

pub fn embedded_bibliographies(text: &str) -> Vec<EmbeddedBibliography> {
    let mut found = Vec::new();
    if !mentions_filecontents(text) {
        return found;
    }
    let mut open: Option<(String, usize)> = None;
    let mut at = 0;
    for line in text.split('\n') {
        let next = at + line.len() + 1;
        open = match open {
            None => match embedded_bibliography_header(line) {
                None => None,
                Some((name, _, header_end)) => match footer_start(&line[header_end..]) {
                    Some(rel_end) => {
                        found.push(EmbeddedBibliography {
                            name,
                            body: (at + header_end)..(at + header_end + rel_end),
                        });
                        None
                    }
                    None => Some((name, next)),
                },
            },
            Some((name, from)) => match footer_start(line) {
                None => Some((name, from)),
                Some(end) => {
                    let body = from..at + end;
                    found.push(EmbeddedBibliography { name, body });
                    None
                }
            },
        };
        at = next;
    }
    if let Some((name, from)) = open.filter(|(_, from)| *from < at) {
        let body = from..at - 1;
        found.push(EmbeddedBibliography { name, body });
    }
    found
}

fn normalized_bib_key(name: &str) -> String {
    let stripped = unquoted(name);
    let mut without_dot = stripped;
    while let Some(rest) = without_dot.strip_prefix("./") {
        without_dot = rest;
    }
    without_dot.to_ascii_lowercase()
}

pub fn kept_bibliography(text: &str, name: &str) -> Option<Range<usize>> {
    if !mentions_filecontents(text) {
        return None;
    }
    let wanted = normalized_bib_key(name);
    let chars: Vec<char> = text.chars().collect();
    let masked: String = mask_ignored(&chars).into_iter().collect();
    let body = embedded_bibliographies(&masked)
        .into_iter()
        .find(|kept| normalized_bib_key(&kept.name) == wanted)?
        .body;
    let place = |at: usize| -> usize {
        let before = masked[..at].chars().count();
        chars[..before].iter().map(|letter| letter.len_utf8()).sum()
    };
    let (from, to) = (place(body.start), place(body.end));
    let last_line = text[from..to].rfind('\n').map_or(from, |at| from + at + 1);
    let only_indented = text[last_line..to].trim().is_empty();
    Some(from..if only_indented { last_line } else { to })
}
