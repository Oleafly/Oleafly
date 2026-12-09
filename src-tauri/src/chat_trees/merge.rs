use oleafly_core::changes::{diff, Budget, Edit};
use std::borrow::Cow;

const MAX_MERGE_WORK: u64 = 4_000_000;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Side {
    Ours,
    Theirs,
}

pub(super) fn merge_text(base: &str, ours: &str, theirs: &str) -> Option<String> {
    if ours == theirs || base == theirs {
        return Some(ours.to_owned());
    }
    if base == ours {
        return Some(theirs.to_owned());
    }
    let base: Vec<&str> = base.split_inclusive('\n').collect();
    let ours: Vec<&str> = ours.split_inclusive('\n').collect();
    let theirs: Vec<&str> = theirs.split_inclusive('\n').collect();
    let mut budget = Budget::new(MAX_MERGE_WORK);
    let mut hunks: Vec<(Side, Edit)> = diff(&base, &ours, &mut budget)?
        .into_iter()
        .map(|edit| (Side::Ours, edit))
        .chain(
            diff(&base, &theirs, &mut budget)?
                .into_iter()
                .map(|edit| (Side::Theirs, edit)),
        )
        .collect();
    hunks.sort_by_key(|(_, edit)| (edit.old.start, edit.old.end));
    let mut merged = String::new();
    let mut position = 0;
    let mut shift = [0_isize; 2];
    let mut index = 0;
    while index < hunks.len() {
        let low = hunks[index].1.old.start;
        let mut high = hunks[index].1.old.end;
        let mut moved = [false; 2];
        let mut growth = [0_isize; 2];
        while index < hunks.len() && hunks[index].1.old.start <= high {
            let (side, edit) = &hunks[index];
            let slot = *side as usize;
            high = high.max(edit.old.end);
            moved[slot] = true;
            growth[slot] += edit.new.len() as isize - edit.old.len() as isize;
            index += 1;
        }
        merged.extend(base[position..low].iter().copied());
        let replacement = |side: Side| -> Vec<&str> {
            let slot = side as usize;
            let lines = if side == Side::Ours { &ours } else { &theirs };
            let start = (low as isize + shift[slot]) as usize;
            let end = (high as isize + shift[slot] + growth[slot]) as usize;
            lines[start..end].to_vec()
        };
        let chosen = match moved {
            [true, true] => {
                let mine = replacement(Side::Ours);
                if mine != replacement(Side::Theirs) {
                    return None;
                }
                mine
            }
            [true, false] => replacement(Side::Ours),
            _ => replacement(Side::Theirs),
        };
        merged.extend(chosen);
        shift[0] += growth[0];
        shift[1] += growth[1];
        position = high;
    }
    merged.extend(base[position..].iter().copied());
    Some(merged)
}

pub(super) fn lf(text: &str) -> Cow<'_, str> {
    if text.contains("\r\n") {
        Cow::Owned(text.replace("\r\n", "\n"))
    } else {
        Cow::Borrowed(text)
    }
}

pub(super) fn same_text(left: &[u8], right: &[u8]) -> bool {
    match (super::files::text(left), super::files::text(right)) {
        (Some(left), Some(right)) => lf(left) == lf(right),
        _ => false,
    }
}

pub(super) fn in_style_of(text: &str, project: &str) -> Vec<u8> {
    match crate::collab::disk::crlf_only(project.as_bytes()) {
        Some(true) => crate::collab::disk::with_line_endings(text, true),
        Some(false) if !project.contains("\r\n") => lf(text).into_owned().into_bytes(),
        _ => text.as_bytes().to_vec(),
    }
}

pub(super) fn merge_into_project(base: &str, project: &str, tree: &str) -> Option<Vec<u8>> {
    let merged = match merge_text(base, project, tree) {
        Some(merged) => merged,
        None if [base, project, tree]
            .iter()
            .any(|text| text.contains("\r\n")) =>
        {
            merge_text(&lf(base), &lf(project), &lf(tree))?
        }
        None => return None,
    };
    Some(in_style_of(&merged, project))
}

#[cfg(test)]
mod tests {
    use super::{in_style_of, merge_into_project, merge_text, same_text};

    #[test]
    fn changes_to_different_lines_merge() {
        let base = "a\nb\nc\nd\ne\n";
        let ours = "A\nb\nc\nd\ne\n";
        let theirs = "a\nb\nc\nd\nE\n";
        assert_eq!(
            merge_text(base, ours, theirs).as_deref(),
            Some("A\nb\nc\nd\nE\n")
        );
    }

    #[test]
    fn insertions_and_deletions_on_both_sides_merge() {
        let base = "one\ntwo\nthree\nfour\nfive\nsix\n";
        let ours = "zero\none\ntwo\nthree\nfour\nfive\nsix\n";
        let theirs = "one\ntwo\nthree\nfive\nsix\nseven\n";
        assert_eq!(
            merge_text(base, ours, theirs).as_deref(),
            Some("zero\none\ntwo\nthree\nfive\nsix\nseven\n")
        );
    }

    #[test]
    fn the_same_change_on_both_sides_is_taken_once() {
        let base = "a\nb\nc\n";
        let both = "a\nB\nc\n";
        assert_eq!(merge_text(base, both, both).as_deref(), Some(both));
        let ours = "x\na\nB\nc\n";
        assert_eq!(
            merge_text(base, ours, both).as_deref(),
            Some("x\na\nB\nc\n")
        );
    }

    #[test]
    fn changes_to_the_same_lines_conflict() {
        assert_eq!(merge_text("a\nb\nc\n", "a\nX\nc\n", "a\nY\nc\n"), None);
    }

    #[test]
    fn insertions_at_the_same_place_conflict_unless_equal() {
        assert_eq!(merge_text("a\nb\n", "a\nX\nb\n", "a\nY\nb\n"), None);
        assert_eq!(
            merge_text("a\nb\n", "a\nX\nb\n", "a\nX\nb\n").as_deref(),
            Some("a\nX\nb\n")
        );
    }

    #[test]
    fn edits_touching_each_other_conflict() {
        assert_eq!(merge_text("a\nb\nc\n", "a\nB\nc\n", "a\nb\nC\n"), None);
    }

    #[test]
    fn a_side_left_alone_takes_the_other_side_whole() {
        assert_eq!(
            merge_text("a\nb", "a\nb", "a\nb\nc").as_deref(),
            Some("a\nb\nc")
        );
        assert_eq!(
            merge_text("a\nb\n", "a\nb\nc\n", "a\nb\n").as_deref(),
            Some("a\nb\nc\n")
        );
        assert_eq!(merge_text("", "", "new\n").as_deref(), Some("new\n"));
    }

    #[test]
    fn a_missing_final_newline_merges_like_any_other_line() {
        let base = "first\nmiddle\nlast";
        let ours = "FIRST\nmiddle\nlast";
        let theirs = "first\nmiddle\nlast\nmore";
        assert_eq!(
            merge_text(base, ours, theirs).as_deref(),
            Some("FIRST\nmiddle\nlast\nmore")
        );
    }

    #[test]
    fn line_endings_alone_never_make_text_differ() {
        assert!(same_text(b"a\r\nb\r\n", b"a\nb\n"));
        assert!(same_text(b"a\r\nb\n", b"a\nb\r\n"));
        assert!(!same_text(b"a\r\nb\r\n", b"a\nB\n"));
        assert!(!same_text(b"a\rb", b"a\nb"));
        assert!(!same_text(b"a\0\r\n", b"a\0\n"));
    }

    #[test]
    fn text_takes_the_line_endings_of_a_project_file_that_uses_one_kind() {
        assert_eq!(in_style_of("a\r\nb\n", "x\ny\n"), b"a\nb\n");
        assert_eq!(in_style_of("a\nb\r\n", "x\r\ny\r\n"), b"a\r\nb\r\n");
        assert_eq!(in_style_of("a\nb\r\n", "x\r\ny\n"), b"a\nb\r\n");
        assert_eq!(in_style_of("a\r\nb", "single line"), b"a\r\nb");
    }

    #[test]
    fn a_merge_across_line_endings_keeps_the_project_style() {
        let base = "one\r\ntwo\r\nthree\r\nfour\r\nfive\r\n";
        let tree = "ONE\r\ntwo\r\nthree\r\nfour\r\nfive\r\n";
        let project = "one\ntwo\nthree\nfour\nFIVE\n";
        assert_eq!(merge_text(base, project, tree), None);
        assert_eq!(
            merge_into_project(base, project, tree).as_deref(),
            Some(&b"ONE\ntwo\nthree\nfour\nFIVE\n"[..])
        );
        let crlf_project = "one\r\ntwo\r\nthree\r\nfour\r\nFIVE\r\n";
        let lf_tree = "ONE\ntwo\nthree\nfour\nfive\n";
        let lf_base = "one\ntwo\nthree\nfour\nfive\n";
        assert_eq!(
            merge_into_project(lf_base, crlf_project, lf_tree).as_deref(),
            Some(&b"ONE\r\ntwo\r\nthree\r\nfour\r\nFIVE\r\n"[..])
        );
        assert_eq!(
            merge_into_project("a\r\nb\r\n", "a\nX\n", "a\r\nY\r\n"),
            None
        );
    }

    #[test]
    fn a_mixed_project_file_keeps_its_own_line_endings_when_the_lines_merge() {
        let base = "a\r\nb\nc\r\nd\n";
        let project = "A\r\nb\nc\r\nd\n";
        let tree = "a\r\nb\nc\r\nD\n";
        assert_eq!(
            merge_into_project(base, project, tree).as_deref(),
            Some(&b"A\r\nb\nc\r\nD\n"[..])
        );
    }
}
