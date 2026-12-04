use std::ops::Range;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Flavor {
    Tex,
    Plain,
}

pub(crate) fn tokens(text: &str, region: Range<usize>, flavor: Flavor) -> Vec<Range<usize>> {
    let slice = &text[region.clone()];
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(first) = slice[at..].chars().next() {
        let end = token_end(slice, at, first, flavor);
        out.push(region.start + at..region.start + end);
        at = end;
    }
    out
}

fn token_end(slice: &str, at: usize, first: char, flavor: Flavor) -> usize {
    let after_first = at + first.len_utf8();
    let rest = &slice[after_first..];
    match first {
        '\r' if rest.starts_with('\n') => after_first + 1,
        '\r' | '\n' => after_first,
        '\\' if flavor == Flavor::Tex => match rest.chars().next() {
            Some(next) if is_command_letter(next) => {
                after_first + run_length(rest, is_command_letter)
            }
            Some(next) if next != '\n' && next != '\r' => after_first + next.len_utf8(),
            _ => after_first,
        },
        '%' if flavor == Flavor::Tex => after_first + rest.find(['\n', '\r']).unwrap_or(rest.len()),
        character if is_spacing(character) => after_first + run_length(rest, is_spacing),
        character if is_ideograph(character) => after_first,
        character if is_word(character) => after_first + run_length(rest, is_word),
        _ => after_first,
    }
}

fn run_length(text: &str, keep: fn(char) -> bool) -> usize {
    text.char_indices()
        .find(|(_, character)| !keep(*character))
        .map_or(text.len(), |(index, _)| index)
}

fn is_command_letter(character: char) -> bool {
    character.is_ascii_alphabetic() || character == '@'
}

fn is_spacing(character: char) -> bool {
    character.is_whitespace() && character != '\n' && character != '\r'
}

fn is_word(character: char) -> bool {
    (character.is_alphanumeric() || character == '_') && !is_ideograph(character)
}

pub(crate) fn is_ideograph(character: char) -> bool {
    matches!(
        character as u32,
        0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x20000..=0x2FFFF
    )
}
