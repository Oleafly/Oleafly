use std::sync::LazyLock;

use encoding_rs::Encoding;
use regex::Regex;

const HEAD_LINES: usize = 50;
const SAMPLE_LINES: usize = 6;
const SAMPLE_CHARS: usize = 160;

static INPUTENC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(\\(?:usepackage|RequirePackage)\s*\[)\s*([A-Za-z0-9]+)\s*(\]\s*\{\s*inputenc\s*\})",
    )
    .expect("valid pattern")
});
static MAGIC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?im)^(\s*%\s*!\s*TeX\s+(?:file)?encoding\s*=\s*)([^\r\n]+?)([ \t]*\r?)$")
        .expect("valid pattern")
});

pub const CHOICES: [&str; 17] = [
    "windows-1252",
    "ISO-8859-15",
    "macintosh",
    "windows-1250",
    "ISO-8859-2",
    "windows-1251",
    "KOI8-R",
    "windows-1253",
    "windows-1254",
    "windows-1255",
    "windows-1256",
    "Shift_JIS",
    "EUC-JP",
    "gb18030",
    "Big5",
    "EUC-KR",
    "UTF-16LE",
];

fn named(name: &str) -> Option<&'static Encoding> {
    let known = match name.trim().to_ascii_lowercase().as_str() {
        "latin1" | "ansinew" | "cp1252" | "latin 1" | "isolatin" | "isolatin1" => "windows-1252",
        "latin9" | "latin 9" => "ISO-8859-15",
        "latin2" => "ISO-8859-2",
        "latin3" => "ISO-8859-3",
        "latin4" => "ISO-8859-4",
        "latin5" => "windows-1254",
        "latin10" => "ISO-8859-16",
        "applemac" | "macosroman" | "macroman" => "macintosh",
        "cp1250" => "windows-1250",
        "cp1251" => "windows-1251",
        "cp1257" => "windows-1257",
        "koi8-r" => "KOI8-R",
        "koi8-u" => "KOI8-U",
        "cp866" | "ibm866" => "IBM866",
        "utf8" | "utf8x" | "utf-8" | "utf-8 unicode" => return None,
        other => {
            return Encoding::for_label(other.as_bytes())
                .filter(|found| *found != encoding_rs::UTF_8)
        }
    };
    Encoding::for_label(known.as_bytes())
}

pub fn declared_encoding(source: &[u8]) -> Option<&'static str> {
    let text = String::from_utf8_lossy(source);
    let head: String = text
        .lines()
        .take(HEAD_LINES)
        .fold(String::new(), |mut all, line| {
            all.push_str(line);
            all.push('\n');
            all
        });
    if let Some(found) = MAGIC.captures(&head).and_then(|found| named(&found[2])) {
        return Some(found.name());
    }
    INPUTENC
        .captures_iter(&text)
        .filter(|found| {
            let start = found.get(0).map_or(0, |whole| whole.start());
            let line = text[..start].rfind('\n').map_or(0, |at| at + 1);
            !text[line..start].contains('%')
        })
        .find_map(|found| named(&found[2]))
        .map(Encoding::name)
}

pub fn needs_conversion(bytes: &[u8]) -> bool {
    std::str::from_utf8(bytes).is_err()
}

pub fn guess_encoding(bytes: &[u8], declared: Option<&str>) -> &'static str {
    if let Some((encoding, _)) = Encoding::for_bom(bytes) {
        return encoding.name();
    }
    let hinted = declared_encoding(bytes).or_else(|| declared.and_then(named).map(Encoding::name));
    if let Some(name) = hinted.filter(|name| decode_legacy(bytes, name).is_some()) {
        return name;
    }
    let mut detector = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Allow);
    detector.feed(bytes, true);
    let guess = detector.guess(None, chardetng::Utf8Detection::Deny);
    if decode_legacy(bytes, guess.name()).is_some() {
        guess.name()
    } else {
        encoding_rs::WINDOWS_1252.name()
    }
}

pub fn decode_legacy(bytes: &[u8], encoding: &str) -> Option<String> {
    let encoding = Encoding::for_label(encoding.as_bytes())?;
    let body = Encoding::for_bom(bytes).map_or(bytes, |(found, length)| {
        if found == encoding {
            &bytes[length..]
        } else {
            bytes
        }
    });
    encoding
        .decode_without_bom_handling_and_without_replacement(body)
        .map(std::borrow::Cow::into_owned)
        .filter(|text| !text.contains('\0'))
}

pub fn declare_utf8(text: &str) -> String {
    let inputenc = INPUTENC.replace_all(text, |found: &regex::Captures<'_>| {
        if named(&found[2]).is_some() {
            format!("{}utf8{}", &found[1], &found[3])
        } else {
            found[0].to_owned()
        }
    });
    MAGIC
        .replace_all(&inputenc, |found: &regex::Captures<'_>| {
            if named(&found[2]).is_some() {
                format!("{}UTF-8{}", &found[1], &found[3])
            } else {
                found[0].to_owned()
            }
        })
        .into_owned()
}

pub fn sample_lines(text: &str) -> Vec<String> {
    text.lines()
        .filter(|line| !line.is_ascii())
        .take(SAMPLE_LINES)
        .map(|line| {
            let line = line.trim();
            let at = line
                .char_indices()
                .find(|(_, character)| !character.is_ascii())
                .map_or(0, |(index, _)| line[..index].chars().count());
            line.chars()
                .skip(at.saturating_sub(SAMPLE_CHARS / 2))
                .take(SAMPLE_CHARS)
                .collect()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encoded(text: &str, name: &str) -> Vec<u8> {
        let encoding = Encoding::for_label(name.as_bytes()).unwrap();
        let (bytes, _, unmappable) = encoding.encode(text);
        assert!(!unmappable, "{name}");
        bytes.into_owned()
    }

    #[test]
    fn every_choice_is_an_encoding_that_reads_back_what_it_wrote() {
        for (name, text) in [
            ("windows-1252", "Größe, café, “quoted”"),
            ("ISO-8859-15", "Preis: 5 €, œuvre"),
            ("macintosh", "Größe é"),
            ("ISO-8859-2", "Łódź, řeka"),
            ("windows-1250", "Łódź, řeka"),
            ("windows-1251", "Привет, мир"),
            ("KOI8-R", "Привет, мир"),
            ("Shift_JIS", "日本語の文章"),
            ("EUC-JP", "日本語の文章"),
            ("gb18030", "中文文档"),
            ("Big5", "中文文件"),
            ("EUC-KR", "한국어 문서"),
        ] {
            let bytes = encoded(text, name);
            assert!(needs_conversion(&bytes), "{name}");
            assert_eq!(decode_legacy(&bytes, name).as_deref(), Some(text), "{name}");
        }
        for name in CHOICES {
            assert!(Encoding::for_label(name.as_bytes()).is_some(), "{name}");
        }
    }

    #[test]
    fn trusts_what_the_document_declares() {
        let source = "\\documentclass{article}\n% \\usepackage[cp1251]{inputenc}\n\\usepackage[latin2]{inputenc}\n";
        assert_eq!(declared_encoding(source.as_bytes()), Some("ISO-8859-2"));
        let magic = "% !TeX encoding = ISO-8859-15\n\\usepackage[latin1]{inputenc}\n";
        assert_eq!(declared_encoding(magic.as_bytes()), Some("ISO-8859-15"));
        assert_eq!(
            declared_encoding(b"\\usepackage[utf8]{inputenc}\n% !TeX encoding = UTF-8\n"),
            None
        );
        let chapter = encoded("Łódź", "ISO-8859-2");
        assert_eq!(guess_encoding(&chapter, Some("latin2")), "ISO-8859-2");
    }

    #[test]
    fn guesses_from_the_text_when_nothing_is_declared() {
        let german = encoded(
            "Die Größe der Straße überrascht alle, die früher schon hier wären.",
            "windows-1252",
        );
        assert_eq!(guess_encoding(&german, None), "windows-1252");
        let russian = encoded(
            "Это довольно длинный текст на русском языке для проверки.",
            "windows-1251",
        );
        assert_eq!(guess_encoding(&russian, None), "windows-1251");
        let japanese = encoded("これは日本語で書かれた文章です。", "Shift_JIS");
        assert_eq!(guess_encoding(&japanese, None), "Shift_JIS");
        assert_eq!(guess_encoding(&[0xff, 0xfe, b'a', 0], None), "UTF-16LE");
    }

    #[test]
    fn refuses_bytes_that_do_not_belong_to_the_encoding() {
        assert_eq!(decode_legacy(&[0x81, 0x20], "Shift_JIS"), None);
        assert_eq!(decode_legacy(b"text", "no such thing"), None);
        assert_eq!(
            decode_legacy(&[0xff, 0xfe, b'a', 0], "UTF-16LE").as_deref(),
            Some("a")
        );
        assert_eq!(decode_legacy(&[b'a', 0, 0xff], "windows-1252"), None);
    }

    #[test]
    fn declares_utf8_and_leaves_the_rest() {
        let source = "% !TeX encoding = ISO-8859-1\r\n\\usepackage[ latin1 ]{inputenc}\r\n\\usepackage[T1]{fontenc}\r\n";
        assert_eq!(
            declare_utf8(source),
            "% !TeX encoding = UTF-8\r\n\\usepackage[utf8]{inputenc}\r\n\\usepackage[T1]{fontenc}\r\n"
        );
        let modern = "\\usepackage[utf8x]{inputenc}\n";
        assert_eq!(declare_utf8(modern), modern);
    }

    #[test]
    fn shows_the_lines_with_letters_that_matter() {
        let text = format!("plain\n{}é end\nñ", "a".repeat(500));
        let lines = sample_lines(&text);
        assert_eq!(lines.len(), 2);
        assert!(lines[0].contains('é'));
        assert!(lines[0].chars().count() <= SAMPLE_CHARS);
    }
}
