use oleafly_core::context::filecontents::{embedded_bibliographies, mentions_filecontents};
pub use oleafly_core::context::filecontents::{
    embedded_bibliography_at_start, embedded_bibliography_name,
};

use super::lexical::{latex_ignored_ranges, mask_latex_ignored_regions};
use super::novalidate::mask_novalidate_regions;
use crate::text::{to_units, SourceText};

pub struct WrittenBibliography {
    pub name: String,
    pub text: String,
}

pub fn bibliographies_written_in(text: &str) -> Vec<WrittenBibliography> {
    if !mentions_filecontents(text) {
        return Vec::new();
    }
    let units = to_units(text);
    let ignored = latex_ignored_ranges(&units);
    let code = SourceText::from_units(mask_latex_ignored_regions(&units, &ignored));
    embedded_bibliographies(code.as_str())
        .into_iter()
        .map(|bibliography| {
            let around = [
                (0, code.utf16_at(bibliography.body.start)),
                (code.utf16_at(bibliography.body.end), units.len()),
            ];
            WrittenBibliography {
                name: bibliography.name,
                text: String::from_utf16_lossy(&mask_novalidate_regions(&units, &around)),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_block_keeps_its_place_in_the_document() {
        let entry = "@misc{a, url = {x%20y}}\n";
        let text =
            format!("😀 % c\n\\begin{{filecontents}}{{refs.bib}}\n{entry}\\end{{filecontents}}\nb");
        let written = bibliographies_written_in(&text);
        assert_eq!(written.len(), 1);
        assert_eq!(written[0].name, "refs.bib");
        assert_eq!(to_units(&written[0].text).len(), to_units(&text).len());
        let (before, _) = text.split_once(entry).unwrap();
        let place = to_units(before).len();
        assert_eq!(written[0].text[..place].trim(), "");
        assert_eq!(&written[0].text[place..place + entry.len()], entry);
        assert_eq!(written[0].text.lines().count(), text.lines().count());
    }

    #[test]
    fn a_block_that_is_only_shown_is_not_written() {
        let block = "\\begin{filecontents}{refs.bib}\n@misc{a,}\n\\end{filecontents}\n";
        let shown = format!("\\begin{{verbatim}}\n{block}\\end{{verbatim}}\n");
        assert!(bibliographies_written_in(&shown).is_empty());
        assert_eq!(bibliographies_written_in(block).len(), 1);
    }
}
