use oleafly_core::changes::{diff, Budget};

pub(crate) const MAX_COUNTED_BYTES: u64 = 2 * 1024 * 1024;
const MAX_DIFF_WORK: u64 = 2_000_000;

pub(crate) fn line_counts(before: &[u8], after: &[u8]) -> Option<(u32, u32)> {
    let before = std::str::from_utf8(before).ok()?;
    let after = std::str::from_utf8(after).ok()?;
    if before.contains('\0') || after.contains('\0') {
        return None;
    }
    let before = normalized(before);
    let after = normalized(after);
    let old = content_lines(&before);
    let new = content_lines(&after);
    let (added, removed) = match diff(&old, &new, &mut Budget::new(MAX_DIFF_WORK)) {
        Some(edits) => edits.iter().fold((0, 0), |(added, removed), edit| {
            (added + edit.new.len(), removed + edit.old.len())
        }),
        None => {
            let prefix = old
                .iter()
                .zip(&new)
                .take_while(|(left, right)| left == right)
                .count();
            let suffix = old[prefix..]
                .iter()
                .rev()
                .zip(new[prefix..].iter().rev())
                .take_while(|(left, right)| left == right)
                .count();
            (new.len() - prefix - suffix, old.len() - prefix - suffix)
        }
    };
    Some((clamp(added), clamp(removed)))
}

fn clamp(value: usize) -> u32 {
    u32::try_from(value).unwrap_or(u32::MAX)
}

fn normalized(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

fn content_lines(text: &str) -> Vec<&str> {
    if text.is_empty() {
        return Vec::new();
    }
    let mut lines: Vec<&str> = text.split('\n').collect();
    if text.ends_with('\n') {
        lines.pop();
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::line_counts;

    #[test]
    fn counts_match_the_frontend_line_diff() {
        assert_eq!(line_counts(b"", b""), Some((0, 0)));
        assert_eq!(line_counts(b"", b"a\nb\n"), Some((2, 0)));
        assert_eq!(line_counts(b"a\nb\n", b""), Some((0, 2)));
        assert_eq!(line_counts(b"a\nb\nc\n", b"a\nB\nc\n"), Some((1, 1)));
        assert_eq!(line_counts(b"a\r\nb\r\n", b"a\nb\n"), Some((0, 0)));
        assert_eq!(line_counts(b"a\nb\nc", b"a\nc\nd\ne"), Some((2, 1)));
    }

    #[test]
    fn binary_sides_have_no_counts() {
        assert_eq!(line_counts(b"a\0b", b"a"), None);
        assert_eq!(line_counts(b"a", &[0xff, 0xfe]), None);
    }
}
