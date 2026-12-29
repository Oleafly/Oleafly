use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::Path;
use std::sync::Mutex;

use oleafly_collab::doc::NodeKind;
use oleafly_collab::live::LiveProject;
use oleafly_collab::suggestions::MAX_DELETED_CHARS;
use oleafly_online::live::doc::whole_changes;
use oleafly_ot::{Component, TextOperation};

use super::session::guard;
use crate::disk::{as_text, safe_target, sha256_hex, written_as, DiskState};

const WRITTEN_KEPT: usize = 4;

#[derive(Default)]
pub struct WrittenTexts {
    pub texts: HashMap<String, VecDeque<String>>,
    writing: BTreeMap<String, Option<String>>,
}

impl WrittenTexts {
    pub fn found(&mut self, path: &str, text: &str) {
        if let Some(found) = self.writing.get_mut(path) {
            *found = Some(text.to_owned());
        }
        self.record(path, text);
    }

    pub fn record(&mut self, path: &str, text: &str) {
        let kept = self.texts.entry(path.to_owned()).or_default();
        if kept.back().is_some_and(|last| last == text) {
            return;
        }
        kept.push_back(text.to_owned());
        while kept.len() > WRITTEN_KEPT {
            kept.pop_front();
        }
    }

    pub fn latest(&self, path: &str) -> Option<&String> {
        self.texts.get(path)?.back()
    }

    pub fn latest_settled(&self, path: &str) -> Option<&String> {
        if self.writing.contains_key(path) {
            return None;
        }
        self.latest(path)
    }

    pub fn writing(&mut self, path: &str, writing: bool) {
        if writing {
            self.writing.insert(path.to_owned(), None);
        } else {
            self.writing.remove(path);
        }
    }

    pub fn written(&mut self, path: &str, text: &str, replaced: Option<&str>) -> bool {
        let found_later = self.writing.remove(path).flatten().is_some_and(|found| {
            found != text && replaced.is_none_or(|replaced| !written_as(&found, replaced))
        });
        if !found_later {
            self.record(path, text);
        }
        !found_later
    }

    pub fn kept(&self, path: &str) -> impl Iterator<Item = &String> {
        self.texts
            .get(path)
            .into_iter()
            .flat_map(|kept| kept.iter().rev())
    }

    pub fn base_for(&self, path: &str, found: &str) -> Option<&String> {
        let latest = self.latest(path)?;
        if self.kept(path).any(|text| text == found) {
            return Some(latest);
        }
        nearest(self.kept(path), found)
    }

    pub fn forget(&mut self, path: &str) {
        self.texts.remove(path);
    }

    pub fn rename(&mut self, from: &str, to: &str) {
        if let Some(kept) = self.texts.remove(from) {
            self.texts.insert(to.to_owned(), kept);
        }
    }
}

pub trait Bases {
    fn record(&mut self, path: &str, text: &str);
    fn writing(&mut self, path: &str, writing: bool);
    fn written(&mut self, path: &str, text: &str, replaced: Option<&str>) -> bool;
    fn forget(&mut self, path: &str);
    fn rename(&mut self, from: &str, to: &str);
}

impl Bases for WrittenTexts {
    fn record(&mut self, path: &str, text: &str) {
        WrittenTexts::record(self, path, text);
    }

    fn writing(&mut self, path: &str, writing: bool) {
        WrittenTexts::writing(self, path, writing);
    }

    fn written(&mut self, path: &str, text: &str, replaced: Option<&str>) -> bool {
        WrittenTexts::written(self, path, text, replaced)
    }

    fn forget(&mut self, path: &str) {
        WrittenTexts::forget(self, path);
    }

    fn rename(&mut self, from: &str, to: &str) {
        WrittenTexts::rename(self, from, to);
    }
}

impl Bases for &Mutex<WrittenTexts> {
    fn record(&mut self, path: &str, text: &str) {
        guard(self).record(path, text);
    }

    fn writing(&mut self, path: &str, writing: bool) {
        guard(self).writing(path, writing);
    }

    fn written(&mut self, path: &str, text: &str, replaced: Option<&str>) -> bool {
        guard(self).written(path, text, replaced)
    }

    fn forget(&mut self, path: &str) {
        guard(self).forget(path);
    }

    fn rename(&mut self, from: &str, to: &str) {
        guard(self).rename(from, to);
    }
}

pub fn nearest<'a>(
    candidates: impl Iterator<Item = &'a String>,
    found: &str,
) -> Option<&'a String> {
    let mut distinct: Vec<&'a String> = Vec::new();
    for candidate in candidates {
        if candidate == found {
            return Some(candidate);
        }
        if !distinct.contains(&candidate) {
            distinct.push(candidate);
        }
    }
    distinct
        .into_iter()
        .min_by_key(|candidate| oleafly_ot::distance(candidate, found))
}

pub fn initial_bases(root: &Path, disk: &DiskState, live: &LiveProject) -> WrittenTexts {
    let mut bases = WrittenTexts::default();
    for (id, placed) in disk
        .layout
        .iter()
        .filter(|(_, placed)| placed.kind == NodeKind::Text)
    {
        let Some(known) = disk.hashes.get(&placed.path) else {
            continue;
        };
        let on_disk = safe_target(root, &placed.path)
            .and_then(|target| std::fs::read(target).ok())
            .filter(|bytes| sha256_hex(bytes) == *known)
            .and_then(|bytes| as_text(&bytes));
        let text = on_disk.or_else(|| {
            live.doc()
                .text(id)
                .ok()
                .filter(|text| written_as(text, known))
        });
        if let Some(text) = text {
            bases.record(&placed.path, &text);
        }
    }
    bases
}

pub fn merged_onto(base: &str, disk: &str, current: &str) -> Option<TextOperation> {
    if base == current {
        return None;
    }
    oleafly_ot::rebase(base, disk, current).map(|rebased| rebased.operation)
}

fn reviewed(path: &str, before: &str, after: &str) -> TextOperation {
    let too_long =
        |part: &Component| matches!(part, Component::Delete(count) if *count > MAX_DELETED_CHARS);
    whole_changes(path, before, after)
        .filter(|change| !change.components().iter().any(too_long))
        .unwrap_or_else(|| oleafly_ot::diff(before, after))
}

pub fn reviewed_onto(path: &str, base: Option<&str>, text: &str, current: &str) -> TextOperation {
    let merged = base
        .and_then(|base| merged_onto(base, text, current))
        .and_then(|change| change.apply(current).ok());
    reviewed(path, current, merged.as_deref().unwrap_or(text))
}

#[cfg(test)]
mod tests {
    use super::{reviewed_onto, WrittenTexts};
    use crate::disk::sha256_hex;

    const MAIN: &str = "main.tex";

    #[test]
    fn a_text_found_while_the_pass_writes_stays_the_base_unless_the_pass_replaced_it() {
        let mut bases = WrittenTexts::default();
        bases.record(MAIN, "before");
        bases.writing(MAIN, true);
        bases.found(MAIN, "before");
        assert!(bases.written(MAIN, "ours", Some(&sha256_hex(b"before"))));
        assert_eq!(bases.latest(MAIN).map(String::as_str), Some("ours"));
        bases.writing(MAIN, true);
        bases.found(MAIN, "outside");
        assert!(!bases.written(MAIN, "next", Some(&sha256_hex(b"ours"))));
        assert_eq!(
            bases.latest_settled(MAIN).map(String::as_str),
            Some("outside")
        );
        assert!(bases.kept(MAIN).all(|text| text != "next"));
    }

    #[test]
    fn a_reviewed_change_replaces_whole_words_and_lands_on_what_coauthors_typed_since() {
        use oleafly_ot::Component;

        let base = "The results are good 😀.\nSecond line.\n";
        let text = "The findings look good 😀.\nSecond line.\n";
        let words = |operation: &oleafly_ot::TextOperation| -> Vec<Component> {
            operation.components().to_vec()
        };
        let plain = reviewed_onto(MAIN, None, text, base);
        assert_eq!(
            words(&plain),
            vec![
                Component::Retain(4),
                Component::Insert("findings look".to_owned()),
                Component::Delete(11),
                Component::Retain(23),
            ]
        );
        let current = "Intro. The results are good 😀.\nSecond line, longer.\n";
        let merged = reviewed_onto(MAIN, Some(base), text, current);
        assert_eq!(
            merged.apply(current).unwrap(),
            "Intro. The findings look good 😀.\nSecond line, longer.\n"
        );
        assert!(words(&merged).contains(&Component::Insert("findings look".to_owned())));
        let long = "x".repeat(super::MAX_DELETED_CHARS + 1);
        let huge = reviewed_onto(MAIN, None, &format!("{long}y"), &long);
        assert_eq!(huge.apply(&long).unwrap(), format!("{long}y"));
        assert!(!words(&huge)
            .iter()
            .any(|part| matches!(part, Component::Delete(count) if *count > 20_000)));
    }

    #[test]
    fn a_reviewed_entry_keeps_what_a_coauthor_typed_inside_it_meanwhile() {
        let path = "refs.bib";
        let base = "@book{a,\n  title = {Old},\n  year = {2019},\n}\n";
        let text = "@book{a,\n  title = {New},\n  year = {2019},\n}\n";
        let current = "@book{a,\n  title = {Old},\n  year = {2019},\n  note = {Kept},\n}\n";
        let merged = reviewed_onto(path, Some(base), text, current);
        assert_eq!(
            merged.apply(current).unwrap(),
            "@book{a,\n  title = {New},\n  year = {2019},\n  note = {Kept},\n}\n"
        );
        let undone = reviewed_onto(path, Some(text), base, &merged.apply(current).unwrap());
        assert_eq!(
            undone.apply(&merged.apply(current).unwrap()).unwrap(),
            current
        );
    }
}
