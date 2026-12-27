use encoding_rs::Encoding;
use serde::Serialize;

const MAX_WORDS: usize = 40;
const MAX_MEANINGS: usize = 256;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Meaning {
    pub kind: Option<String>,
    pub words: Vec<String>,
}

/// The locale in a MyThes file name: `th_de_DE_v2.dat` is `de_DE`.
pub fn locale_of(file_name: &str) -> Option<String> {
    let name = file_name.to_ascii_lowercase();
    let stem = name.strip_suffix(".dat")?;
    let rest = stem
        .strip_prefix("th_")
        .or_else(|| stem.strip_prefix("thes_"))?;
    let rest = rest.split("_v").next()?;
    let mut parts = rest.split(['_', '-']);
    let language = parts.next()?;
    let plain = |text: &str| {
        text.chars()
            .all(|character| character.is_ascii_alphanumeric())
    };
    if !(2..=3).contains(&language.len()) || !plain(language) {
        return None;
    }
    match parts
        .next()
        .filter(|region| plain(region) && !region.is_empty())
    {
        Some(region) => Some(format!("{language}_{}", region.to_ascii_uppercase())),
        None => Some(language.to_owned()),
    }
}

fn encoding_named(label: &str) -> Option<&'static Encoding> {
    let label = label.trim().trim_start_matches('\u{feff}');
    Encoding::for_label(label.as_bytes()).or_else(|| {
        let spelled = label.to_ascii_lowercase().replace("iso8859", "iso-8859");
        Encoding::for_label(spelled.as_bytes())
    })
}

fn decoded(bytes: &[u8]) -> Option<String> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    let end = bytes.iter().position(|byte| *byte == b'\n')?;
    let encoding = encoding_named(std::str::from_utf8(&bytes[..end]).ok()?)?;
    let (text, _) = encoding.decode_without_bom_handling(&bytes[end + 1..]);
    Some(text.into_owned())
}

struct Entry<'a> {
    word: &'a str,
    meanings: Vec<&'a str>,
}

fn entries(text: &str) -> impl Iterator<Item = Entry<'_>> {
    let mut lines = text.lines();
    std::iter::from_fn(move || loop {
        let line = lines.next()?;
        let Some((word, count)) = line.rsplit_once('|') else {
            continue;
        };
        let Ok(count) = count.trim().parse::<usize>() else {
            continue;
        };
        let meanings = lines.by_ref().take(count.min(MAX_MEANINGS)).collect();
        return Some(Entry { word, meanings });
    })
}

pub fn is_thesaurus(bytes: &[u8]) -> bool {
    decoded(bytes).is_some_and(|text| entries(&text).any(|entry| !entry.meanings.is_empty()))
}

fn without_note(word: &str) -> Option<&str> {
    let word = word.trim();
    if word.contains("(antonym)") {
        return None;
    }
    let plain = match word.rfind(" (") {
        Some(at) if word.ends_with(')') => word[..at].trim_end(),
        _ => word,
    };
    (!plain.is_empty()).then_some(plain)
}

fn meaning(line: &str, asked: &str) -> Option<Meaning> {
    let mut parts = line.split('|');
    let kind = parts
        .next()?
        .trim()
        .trim_matches(['(', ')'])
        .trim_matches('-')
        .trim();
    let mut words: Vec<String> = Vec::new();
    for word in parts.filter_map(without_note) {
        let known = word.to_lowercase() == asked || words.iter().any(|other| other == word);
        if !known {
            words.push(word.to_owned());
        }
        if words.len() == MAX_WORDS {
            break;
        }
    }
    (!words.is_empty()).then(|| Meaning {
        kind: (!kind.is_empty()).then(|| kind.to_owned()),
        words,
    })
}

pub fn meanings_in(bytes: &[u8], word: &str) -> Vec<Meaning> {
    let asked = word.to_lowercase();
    let Some(text) = decoded(bytes) else {
        return Vec::new();
    };
    let found: Vec<Meaning> = entries(&text)
        .filter(|entry| entry.word.to_lowercase() == asked)
        .flat_map(|entry| entry.meanings)
        .filter_map(|line| meaning(line, &asked))
        .collect();
    found
}

fn american(word: &str) -> Option<String> {
    let endings = [
        ("yse", "yze"),
        ("ysed", "yzed"),
        ("yses", "yzes"),
        ("ysing", "yzing"),
        ("ise", "ize"),
        ("ised", "ized"),
        ("ises", "izes"),
        ("ising", "izing"),
        ("isation", "ization"),
        ("isations", "izations"),
        ("our", "or"),
        ("ours", "ors"),
        ("oured", "ored"),
        ("ouring", "oring"),
        ("tre", "ter"),
        ("tres", "ters"),
    ];
    endings.into_iter().find_map(|(british, spelled)| {
        word.strip_suffix(british)
            .filter(|stem| stem.len() > 1)
            .map(|stem| format!("{stem}{spelled}"))
    })
}

/// Synonyms in Oleafly's own English list, one `word:synonym,synonym` line each, sorted.
pub fn listed_synonyms(list: &str, word: &str) -> Vec<Meaning> {
    let asked = word.to_lowercase();
    let find = |word: &str| -> Option<Meaning> {
        let head = format!("{word}:");
        let line = if list.starts_with(&head) {
            list
        } else {
            let at = list.find(&format!("\n{head}"))?;
            &list[at + 1..]
        };
        let words = line.lines().next()?.strip_prefix(&head)?;
        Some(Meaning {
            kind: None,
            words: words.split(',').map(str::to_owned).collect(),
        })
    };
    find(&asked)
        .or_else(|| american(&asked).and_then(|spelled| find(&spelled)))
        .into_iter()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ENGLISH: &str = "UTF-8\nhouse|2\n(noun)|dwelling|home (generic term)|house|building (generic term)\n(verb)|shelter|evict (antonym)\nhouseboat|1\n(noun)|barge|boat (generic term)\n";

    fn words(meaning: &Meaning) -> Vec<&str> {
        meaning.words.iter().map(String::as_str).collect()
    }

    #[test]
    fn file_names_say_the_language() {
        assert_eq!(locale_of("th_en_US_v2.dat").as_deref(), Some("en_US"));
        assert_eq!(locale_of("th_de_DE_v2.dat").as_deref(), Some("de_DE"));
        assert_eq!(locale_of("thes_fr.dat").as_deref(), Some("fr"));
        assert_eq!(locale_of("th_PT_br.dat").as_deref(), Some("pt_BR"));
        assert_eq!(locale_of("th_en_US_v2.idx"), None);
        assert_eq!(locale_of("readme.dat"), None);
        assert_eq!(locale_of("th_../x.dat"), None);
    }

    #[test]
    fn a_word_lists_its_meanings_without_notes_and_opposites() {
        let found = meanings_in(ENGLISH.as_bytes(), "House");
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].kind.as_deref(), Some("noun"));
        assert_eq!(words(&found[0]), ["dwelling", "home", "building"]);
        assert_eq!(words(&found[1]), ["shelter"]);
        assert!(meanings_in(ENGLISH.as_bytes(), "hous").is_empty());
        assert!(meanings_in(ENGLISH.as_bytes(), "(noun)").is_empty());
    }

    #[test]
    fn older_encodings_and_files_without_word_types_are_read() {
        let mut german = b"ISO8859-1\r\n".to_vec();
        german.extend(b"H\xe4user|1\r\n-|Geb\xe4ude|Bude (ugs.)\r\n");
        assert!(is_thesaurus(&german));
        let found = meanings_in(&german, "h\u{e4}user");
        assert_eq!(found[0].kind, None);
        assert_eq!(words(&found[0]), ["Geb\u{e4}ude", "Bude"]);
    }

    #[test]
    fn other_files_are_not_a_thesaurus() {
        assert!(!is_thesaurus(b""));
        assert!(!is_thesaurus(b"UTF-8"));
        assert!(!is_thesaurus(b"UTF-8\nhello world\n"));
        assert!(!is_thesaurus(b"a|1\n-|b\n"));
        assert!(!is_thesaurus(b"\x00\x01\x02\n\x00"));
    }

    #[test]
    fn the_built_in_list_is_searched_by_whole_words() {
        let list = "analyze:study,examine\nlarge:big,huge\nlarger:bigger\n";
        assert_eq!(words(&listed_synonyms(list, "Large")[0]), ["big", "huge"]);
        assert_eq!(
            words(&listed_synonyms(list, "analyse")[0]),
            ["study", "examine"]
        );
        assert!(listed_synonyms(list, "arge").is_empty());
        assert!(listed_synonyms(list, "").is_empty());
    }
}
