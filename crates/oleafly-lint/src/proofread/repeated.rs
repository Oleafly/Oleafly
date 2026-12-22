use std::sync::LazyLock;

use oleafly_preflight::jsre::JsRegex;
use oleafly_preflight::text::{is_js_space_unit, SourceText};
use unicode_normalization::UnicodeNormalization;

use crate::prose::{spelling_word_spans, ProseFormat, ProseInput};

pub const REPEATED_WORDS_RULE: &str = "RepeatedWords";
pub(crate) const REPEATED_WORDS_MESSAGE: &str = "Did you mean to repeat this word?";

const NEWLINE: u16 = 0x0A;
const DOUBLED_ON_PURPOSE: &[&str] = &[
    "blah", "bye", "chop", "ha", "hah", "hear", "knock", "log", "long", "tut", "win", "yada",
];

static MARKDOWN_HEADING: LazyLock<JsRegex> = LazyLock::new(|| JsRegex::std(r"\A {0,3}#{1,6}\s"));
static TYPST_BLOCK: LazyLock<JsRegex> =
    LazyLock::new(|| JsRegex::std(r"\A\s*(?:=+|[-+/]|[0-9]+\.)\s"));
static JOINED_BEFORE: LazyLock<JsRegex> =
    LazyLock::new(|| JsRegex::std(r"(?:[\p{L}\p{M}\p{N}_\\/@#.:=+^]|[\p{L}\p{N}]-)\z"));
static JOINED_AFTER: LazyLock<JsRegex> =
    LazyLock::new(|| JsRegex::std(r"\A(?:[\p{L}\p{M}\p{N}_/@#=+^]|[.:\-][\p{L}\p{N}_]|\\[_#])"));
static INITIAL: LazyLock<JsRegex> = LazyLock::new(|| JsRegex::std(r"\A\p{Lu}\z"));
static SURNAME_AFTER: LazyLock<JsRegex> = LazyLock::new(|| JsRegex::std(r"\A\.?\s+\p{Lu}"));

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RepeatedWord {
    pub from: usize,
    pub to: usize,
    pub word: String,
}

fn fold_word(word: &str) -> String {
    word.nfc().collect::<String>().to_lowercase()
}

pub(crate) fn is_repeated_word(prose: &str) -> bool {
    let mut words = prose.split_whitespace().map(fold_word);
    let Some(first) = words.next() else {
        return false;
    };
    let mut rest = words.peekable();
    rest.peek().is_some() && rest.all(|word| word == first)
}

fn source_words(text: &SourceText, input: &ProseInput) -> Vec<RepeatedWord> {
    let locate = |from: usize, to: usize| match &input.map {
        Some(map) => (map[from] as usize, map[to - 1] as usize + 1),
        None => (from, to),
    };
    let mut words: Vec<RepeatedWord> = Vec::new();
    let mut previous = None;
    for span in spelling_word_spans(&input.prose) {
        let (start, end, word) = span.compound.unwrap_or((span.from, span.to, span.word));
        if previous.replace(start) == Some(start) {
            continue;
        }
        let (from, to) = locate(start, end);
        if text.slice(from, to) == word {
            words.push(RepeatedWord { from, to, word });
        }
    }
    words
}

fn follows_directly(text: &SourceText, from: usize, to: usize, format: ProseFormat) -> bool {
    let units = text.units();
    let gap = &units[from..to];
    if gap.is_empty() || !gap.iter().all(|&unit| is_js_space_unit(unit)) {
        return false;
    }
    match gap.iter().filter(|&&unit| unit == NEWLINE).count() {
        0 => return true,
        1 => {}
        _ => return false,
    }
    let line_start = units[..from]
        .iter()
        .rposition(|&unit| unit == NEWLINE)
        .map_or(0, |index| index + 1);
    let line = text.slice(line_start, from);
    match format {
        ProseFormat::Latex => true,
        ProseFormat::Markdown => !MARKDOWN_HEADING.is_match(&line),
        ProseFormat::Typst => !TYPST_BLOCK.is_match(&line),
    }
}

fn is_mistake(text: &SourceText, first: &RepeatedWord, last: &RepeatedWord, folded: &str) -> bool {
    if DOUBLED_ON_PURPOSE.contains(&folded) {
        return false;
    }
    let before = text.slice(first.from.saturating_sub(3), first.from);
    let after = text.slice(last.to, (last.to + 4).min(text.len_utf16()));
    let initials = INITIAL.is_match(&first.word)
        && INITIAL.is_match(&last.word)
        && SURNAME_AFTER.is_match(&after);
    !initials && !JOINED_BEFORE.is_match(&before) && !JOINED_AFTER.is_match(&after)
}

pub fn find_repeated_words(
    text: &SourceText,
    input: &ProseInput,
    format: ProseFormat,
) -> Vec<RepeatedWord> {
    let words = source_words(text, input);
    let folded: Vec<String> = words.iter().map(|word| fold_word(&word.word)).collect();
    let mut found = Vec::new();
    let mut start = 0;
    while start < words.len() {
        let mut end = start;
        while end + 1 < words.len()
            && folded[end + 1] == folded[start]
            && follows_directly(text, words[end].to, words[end + 1].from, format)
        {
            end += 1;
        }
        if end > start && is_mistake(text, &words[start], &words[end], &folded[start]) {
            found.push(RepeatedWord {
                from: words[start].from,
                to: words[end].to,
                word: words[start].word.clone(),
            });
        }
        start = end + 1;
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_doubled_word_is_told_apart_from_a_phrase() {
        assert!(is_repeated_word("the the"));
        assert!(is_repeated_word("The  the\nthe"));
        assert!(!is_repeated_word("the"));
        assert!(!is_repeated_word("the then"));
        assert!(!is_repeated_word(" "));
    }
}
