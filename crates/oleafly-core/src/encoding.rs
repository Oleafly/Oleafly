fn hex_value(byte: u8) -> Option<u8> {
    (byte as char).to_digit(16).map(|digit| digit as u8)
}

fn decode(text: &str, plus_is_space: bool) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        let byte = bytes[index];
        if byte == b'+' && plus_is_space {
            out.push(b' ');
            index += 1;
            continue;
        }
        if byte == b'%' {
            let high = bytes.get(index + 1).copied().and_then(hex_value);
            let low = bytes.get(index + 2).copied().and_then(hex_value);
            if let (Some(high), Some(low)) = (high, low) {
                out.push((high << 4) | low);
                index += 3;
                continue;
            }
        }
        out.push(byte);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn percent_decode(text: &str) -> String {
    decode(text, false)
}

pub fn form_decode(text: &str) -> String {
    decode(text, true)
}

pub fn decode_text(bytes: Vec<u8>) -> Option<String> {
    let unit: fn([u8; 2]) -> u16 = match bytes.get(..2) {
        Some([0xff, 0xfe]) => u16::from_le_bytes,
        Some([0xfe, 0xff]) => u16::from_be_bytes,
        _ => return String::from_utf8(bytes).ok(),
    };
    let body = &bytes[2..];
    if !body.len().is_multiple_of(2) {
        return None;
    }
    let units: Vec<u16> = body
        .chunks_exact(2)
        .map(|pair| unit([pair[0], pair[1]]))
        .collect();
    String::from_utf16(&units).ok()
}

pub fn decode_lines(bytes: &[u8], code_page: Option<u32>) -> String {
    bytes
        .split(|byte| *byte == b'\n')
        .map(|line| decode_line(line, code_page))
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn decode_line(line: &[u8], code_page: Option<u32>) -> String {
    if let Ok(text) = std::str::from_utf8(line) {
        return text.to_owned();
    }
    if let Some(encoding) = code_page.and_then(code_page_encoding) {
        let (text, _, had_errors) = encoding.decode(line);
        if !had_errors {
            return text.into_owned();
        }
    }
    String::from_utf8_lossy(line).into_owned()
}

fn code_page_encoding(code_page: u32) -> Option<&'static encoding_rs::Encoding> {
    use encoding_rs::{
        BIG5, EUC_KR, GB18030, GBK, IBM866, SHIFT_JIS, WINDOWS_1250, WINDOWS_1251, WINDOWS_1252,
        WINDOWS_1253, WINDOWS_1254, WINDOWS_1255, WINDOWS_1256, WINDOWS_1257, WINDOWS_1258,
        WINDOWS_874,
    };
    Some(match code_page {
        936 => GBK,
        54936 => GB18030,
        950 => BIG5,
        932 => SHIFT_JIS,
        949 => EUC_KR,
        866 => IBM866,
        874 => WINDOWS_874,
        1250 => WINDOWS_1250,
        1251 => WINDOWS_1251,
        1252 => WINDOWS_1252,
        1253 => WINDOWS_1253,
        1254 => WINDOWS_1254,
        1255 => WINDOWS_1255,
        1256 => WINDOWS_1256,
        1257 => WINDOWS_1257,
        1258 => WINDOWS_1258,
        _ => return None,
    })
}

#[cfg(windows)]
pub fn console_code_page() -> Option<u32> {
    // SAFETY: GetOEMCP takes no arguments and only reads a system setting.
    Some(unsafe { windows_sys::Win32::Globalization::GetOEMCP() })
}

#[cfg(not(windows))]
pub fn console_code_page() -> Option<u32> {
    None
}

#[cfg(windows)]
pub fn file_code_page() -> Option<u32> {
    // SAFETY: GetACP takes no arguments and only reads a system setting.
    Some(unsafe { windows_sys::Win32::Globalization::GetACP() })
}

#[cfg(not(windows))]
pub fn file_code_page() -> Option<u32> {
    None
}

pub fn truncate_utf8(text: &str, limit: usize) -> &str {
    let mut end = text.len().min(limit);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

pub fn utf8_prefix(bytes: &[u8]) -> String {
    let end = match std::str::from_utf8(bytes) {
        Err(error) if error.error_len().is_none() => error.valid_up_to(),
        _ => bytes.len(),
    };
    String::from_utf8_lossy(&bytes[..end]).into_owned()
}

pub fn hex_lower(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(DIGITS[usize::from(byte >> 4)] as char);
        out.push(DIGITS[usize::from(byte & 0x0f)] as char);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_percent_escapes_and_keeps_broken_ones() {
        assert_eq!(percent_decode("Fig%201%2Epng"), "Fig 1.png");
        assert_eq!(percent_decode("caf%C3%A9+x"), "café+x");
        assert_eq!(percent_decode("100% %zz %4"), "100% %zz %4");
        assert_eq!(percent_decode("%41"), "A");
        assert_eq!(percent_decode("%ff"), "\u{fffd}");
        assert_eq!(form_decode("a+b%2Bc"), "a b+c");
    }

    #[test]
    fn decodes_utf8_and_utf16_with_a_byte_order_mark() {
        let little: Vec<u8> = [0xff, 0xfe]
            .into_iter()
            .chain("Ü\u{1F600}".encode_utf16().flat_map(u16::to_le_bytes))
            .collect();
        let big: Vec<u8> = [0xfe, 0xff]
            .into_iter()
            .chain("Ü".encode_utf16().flat_map(u16::to_be_bytes))
            .collect();
        assert_eq!(decode_text(little).as_deref(), Some("Ü\u{1F600}"));
        assert_eq!(decode_text(big).as_deref(), Some("Ü"));
        assert_eq!(decode_text("plain é".into()).as_deref(), Some("plain é"));
        assert_eq!(decode_text(vec![0xff, 0xfe, 0x00]), None);
        assert_eq!(decode_text(vec![0xff, 0xfe, 0x00, 0xd8]), None);
        assert_eq!(decode_text(vec![0xc3]), None);
    }

    #[test]
    fn output_in_a_windows_code_page_reads_as_text() {
        let message = "'node' \u{4e0d}\u{662f}\u{5185}\u{90e8}\u{6216}\u{5916}\u{90e8}\u{547d}\u{4ee4}\u{3002}";
        let (bytes, _, _) = encoding_rs::GBK.encode(message);
        assert_eq!(decode_lines(&bytes, Some(936)), message);
        assert_eq!(decode_lines(message.as_bytes(), Some(936)), message);
        assert_eq!(decode_lines(b"plain", None), "plain");
        assert!(decode_lines(&bytes, None).starts_with("'node' "));
        assert_eq!(console_code_page().is_some(), cfg!(windows));
        assert_eq!(file_code_page().is_some(), cfg!(windows));
    }

    #[test]
    fn truncates_on_a_character_boundary() {
        assert_eq!(truncate_utf8("héllo", 2), "h");
        assert_eq!(truncate_utf8("héllo", 3), "hé");
        assert_eq!(truncate_utf8("ab", 10), "ab");
        assert_eq!(truncate_utf8("日本", 4), "日");
    }

    #[test]
    fn keeps_a_whole_prefix_of_utf8() {
        assert_eq!(utf8_prefix("aé".as_bytes()), "aé");
        assert_eq!(utf8_prefix(&"aé".as_bytes()[..2]), "a");
        assert_eq!(utf8_prefix(&[b'a', 0xff, b'b']), "a\u{fffd}b");
    }

    #[test]
    fn writes_lowercase_hex() {
        assert_eq!(hex_lower(&[0x00, 0x0f, 0xa5, 0xff]), "000fa5ff");
        assert_eq!(hex_lower(&[]), "");
    }
}
