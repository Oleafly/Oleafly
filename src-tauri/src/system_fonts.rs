use std::collections::BTreeMap;

use serde::Serialize;
use skrifa::raw::TableProvider;
use skrifa::{FontRef, MetadataProvider};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemFontFamily {
    pub name: String,
    pub monospace: bool,
    /// ISO 15924 codes of the right-to-left scripts the family can draw.
    pub rtl_scripts: Vec<&'static str>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct FaceTraits {
    monospace: bool,
    symbol_only: bool,
    rtl_scripts: Vec<&'static str>,
}

// Letters every font for the script has, so one stray sign doesn't count as covering it.
const RTL_SCRIPTS: &[(&str, [char; 4])] = &[
    ("Arab", ['\u{0627}', '\u{0628}', '\u{0633}', '\u{0645}']),
    ("Hebr", ['\u{05D0}', '\u{05D1}', '\u{05DE}', '\u{05E9}']),
    ("Syrc", ['\u{0710}', '\u{0712}', '\u{0721}', '\u{072B}']),
    ("Thaa", ['\u{0780}', '\u{0784}', '\u{0789}', '\u{0790}']),
    ("Nkoo", ['\u{07CA}', '\u{07D3}', '\u{07E1}', '\u{07D5}']),
    ("Adlm", ['\u{1E900}', '\u{1E901}', '\u{1E922}', '\u{1E923}']),
    ("Rohg", ['\u{10D00}', '\u{10D01}', '\u{10D05}', '\u{10D13}']),
];

fn rtl_scripts(draws: impl Fn(char) -> bool) -> Vec<&'static str> {
    RTL_SCRIPTS
        .iter()
        .filter(|(_, letters)| letters.iter().all(|&letter| draws(letter)))
        .map(|&(script, _)| script)
        .collect()
}

const PICTURE_FAMILIES: &[&str] = &[
    "Bodoni Ornaments",
    "Material Icons",
    "Material Symbols",
    "Symbol",
    "Webdings",
    "Wingdings",
];

const MONOSPACE_PROBE: [char; 7] = ['i', 'l', 'm', 'M', 'W', '0', ' '];

const MONOSPACE_MIN_GLYPHS: usize = 4;

fn listable(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('.') && !name.chars().any(char::is_control)
}

fn draws_pictures(name: &str) -> bool {
    PICTURE_FAMILIES.iter().any(|family| {
        name.get(..family.len())
            .is_some_and(|head| head.eq_ignore_ascii_case(family))
            && name
                .get(family.len()..)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(' '))
    })
}

fn symbol_only_cmap(subtables: impl IntoIterator<Item = (u16, u16)>) -> bool {
    let mut symbol = false;
    for subtable in subtables {
        match subtable {
            (0, _) | (3, 1) | (3, 10) => return false,
            (3, 0) => symbol = true,
            _ => {}
        }
    }
    symbol
}

fn uniform_advances(advances: impl IntoIterator<Item = Option<u16>>) -> bool {
    let mut present = advances.into_iter().flatten();
    let Some(first) = present.next() else {
        return false;
    };
    let mut count = 1;
    for advance in present {
        if advance != first {
            return false;
        }
        count += 1;
    }
    first > 0 && count >= MONOSPACE_MIN_GLYPHS
}

fn monospace(flagged: bool, advances: impl IntoIterator<Item = Option<u16>>) -> bool {
    flagged || uniform_advances(advances)
}

fn face_traits(face: &FontRef<'_>, flagged_monospace: bool) -> FaceTraits {
    let subtables = face.cmap().into_iter().flat_map(|cmap| {
        cmap.encoding_records()
            .iter()
            .map(|record| (record.platform_id() as u16, record.encoding_id()))
    });
    let charmap = face.charmap();
    let metrics = face.hmtx().ok();
    let advances = MONOSPACE_PROBE.iter().map(|&character| {
        charmap
            .map(character)
            .filter(|glyph| glyph.to_u32() != 0)
            .and_then(|glyph| metrics.as_ref()?.advance(glyph))
    });
    FaceTraits {
        monospace: monospace(flagged_monospace, advances),
        symbol_only: symbol_only_cmap(subtables),
        rtl_scripts: rtl_scripts(|letter| {
            charmap.map(letter).is_some_and(|glyph| glyph.to_u32() != 0)
        }),
    }
}

fn font_families<'a>(
    faces: impl IntoIterator<Item = (&'a str, FaceTraits)>,
) -> Vec<SystemFontFamily> {
    let mut families: BTreeMap<String, SystemFontFamily> = BTreeMap::new();
    for (name, traits) in faces {
        let name = name.trim();
        if !listable(name) || draws_pictures(name) || traits.symbol_only {
            continue;
        }
        families
            .entry(name.to_lowercase())
            .and_modify(|family| {
                family.monospace &= traits.monospace;
                for script in &traits.rtl_scripts {
                    if !family.rtl_scripts.contains(script) {
                        family.rtl_scripts.push(script);
                    }
                }
            })
            .or_insert_with(|| SystemFontFamily {
                name: name.to_owned(),
                monospace: traits.monospace,
                rtl_scripts: traits.rtl_scripts.clone(),
            });
    }
    families.into_values().collect()
}

fn database_families(database: &fontdb::Database) -> Vec<SystemFontFamily> {
    font_families(database.faces().filter_map(|face| {
        let (name, _) = face.families.first()?;
        let traits = database
            .with_face_data(face.id, |data, index| {
                FontRef::from_index(data, index)
                    .ok()
                    .map(|parsed| face_traits(&parsed, face.monospaced))
            })
            .flatten()
            .unwrap_or(FaceTraits {
                monospace: face.monospaced,
                symbol_only: false,
                rtl_scripts: Vec::new(),
            });
        Some((name.as_str(), traits))
    }))
}

// PingFang ships here, outside the folders fontdb scans on macOS.
#[cfg(target_os = "macos")]
const MACOS_RESERVED_FONTS: &str =
    "/System/Library/PrivateFrameworks/FontServices.framework/Resources/Reserved";

fn system_database() -> fontdb::Database {
    let mut database = fontdb::Database::new();
    database.load_system_fonts();
    #[cfg(target_os = "macos")]
    database.load_fonts_dir(MACOS_RESERVED_FONTS);
    database
}

fn installed_font_families() -> Vec<SystemFontFamily> {
    database_families(&system_database())
}

#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<SystemFontFamily>, String> {
    tauri::async_runtime::spawn_blocking(installed_font_families)
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn family(name: &str, monospace: bool) -> SystemFontFamily {
        SystemFontFamily {
            name: name.to_owned(),
            monospace,
            rtl_scripts: Vec::new(),
        }
    }

    fn text(monospace: bool) -> FaceTraits {
        FaceTraits {
            monospace,
            symbol_only: false,
            rtl_scripts: Vec::new(),
        }
    }

    fn covering(rtl_scripts: &[&'static str]) -> FaceTraits {
        FaceTraits {
            rtl_scripts: rtl_scripts.to_vec(),
            ..text(false)
        }
    }

    const SYMBOL: FaceTraits = FaceTraits {
        monospace: false,
        symbol_only: true,
        rtl_scripts: Vec::new(),
    };

    #[test]
    fn each_family_is_listed_once_in_name_order() {
        let families = font_families([
            ("iA Writer Quattro S", text(false)),
            ("Fira Code", text(true)),
            ("iA Writer Quattro S", text(false)),
            ("Arial", text(false)),
        ]);
        assert_eq!(
            families,
            [
                family("Arial", false),
                family("Fira Code", true),
                family("iA Writer Quattro S", false),
            ]
        );
    }

    #[test]
    fn a_family_is_monospaced_only_when_every_face_is() {
        let families = font_families([
            ("JetBrains Mono", text(true)),
            ("JetBrains Mono", text(true)),
            ("Mixed", text(true)),
            ("Mixed", text(false)),
        ]);
        assert_eq!(
            families,
            [family("JetBrains Mono", true), family("Mixed", false)]
        );
    }

    #[test]
    fn a_family_draws_the_right_to_left_scripts_of_all_its_faces() {
        let families = font_families([
            ("Noto Sans", covering(&["Hebr"])),
            ("Noto Sans", covering(&["Arab", "Hebr"])),
            ("Fira Code", covering(&[])),
        ]);
        let scripts: Vec<_> = families
            .iter()
            .map(|family| (family.name.as_str(), family.rtl_scripts.clone()))
            .collect();
        assert_eq!(
            scripts,
            [("Fira Code", vec![]), ("Noto Sans", vec!["Hebr", "Arab"])]
        );
    }

    #[test]
    fn a_script_counts_only_when_all_its_probe_letters_are_drawn() {
        let hebrew = |letter: char| ('\u{0590}'..='\u{05FF}').contains(&letter);
        assert_eq!(rtl_scripts(hebrew), ["Hebr"]);
        assert!(rtl_scripts(|letter| letter == '\u{0627}').is_empty());
        let every: Vec<_> = RTL_SCRIPTS.iter().map(|&(script, _)| script).collect();
        assert_eq!(rtl_scripts(|_| true), every);
    }

    #[test]
    fn names_differing_only_in_case_share_one_entry() {
        let families =
            font_families([("IBM Plex Mono", text(true)), ("ibm plex mono", text(true))]);
        assert_eq!(families, [family("IBM Plex Mono", true)]);
    }

    #[test]
    fn hidden_blank_and_control_character_names_are_left_out() {
        let families = font_families([
            (".SF NS", text(false)),
            ("   ", text(false)),
            ("", text(true)),
            ("Bad\u{0}Name", text(false)),
            ("  Menlo  ", text(true)),
        ]);
        assert_eq!(families, [family("Menlo", true)]);
    }

    #[test]
    fn a_family_whose_only_face_is_symbol_encoded_is_left_out() {
        let families = font_families([
            ("Marlett", SYMBOL),
            ("Ornamented", SYMBOL),
            ("Ornamented", text(false)),
            ("Arial", text(false)),
        ]);
        assert_eq!(
            families,
            [family("Arial", false), family("Ornamented", false)]
        );
    }

    #[test]
    fn picture_families_are_left_out_whatever_their_case() {
        let families = font_families([
            ("Bodoni Ornaments", text(false)),
            ("WINGDINGS 2", text(false)),
            ("wingdings", text(false)),
            ("symbol", text(false)),
            ("Material Icons Outlined", text(false)),
            ("Symbola", text(false)),
            ("Bodoni 72", text(false)),
        ]);
        assert_eq!(
            families,
            [family("Bodoni 72", false), family("Symbola", false)]
        );
    }

    #[test]
    fn only_symbol_encoded_cmaps_without_unicode_subtables_count_as_symbol_only() {
        assert!(symbol_only_cmap([(1, 0), (3, 0)]));
        assert!(symbol_only_cmap([(3, 0)]));
        assert!(!symbol_only_cmap([(0, 3), (1, 0), (3, 0)]));
        assert!(!symbol_only_cmap([(3, 0), (3, 1)]));
        assert!(!symbol_only_cmap([(3, 0), (3, 10)]));
        assert!(!symbol_only_cmap([(1, 0)]));
        assert!(!symbol_only_cmap([]));
    }

    #[test]
    fn equal_advances_on_enough_probe_glyphs_count_as_monospace() {
        assert!(uniform_advances([
            Some(1229),
            Some(1229),
            Some(1229),
            Some(1229),
            Some(1229),
            Some(1229),
            Some(1229),
        ]));
        assert!(uniform_advances([
            Some(600),
            None,
            Some(600),
            None,
            Some(600),
            Some(600),
            None,
        ]));
        assert!(!uniform_advances([
            Some(560),
            Some(518),
            Some(1654),
            Some(1944),
            Some(2248),
            Some(1192),
            Some(500),
        ]));
        assert!(!uniform_advances([
            Some(600),
            Some(600),
            Some(600),
            None,
            None,
            None,
            None,
        ]));
        assert!(!uniform_advances([Some(0); 7]));
        assert!(!uniform_advances([None; 7]));
    }

    #[test]
    fn a_face_flagged_proportional_with_equal_advances_lists_as_monospace() {
        let hoefler = [560, 518, 1654, 1944, 2248, 1192, 500].map(Some);
        let families = font_families([
            ("Monaco", text(monospace(false, [Some(1229); 7]))),
            ("Hoefler Text", text(monospace(false, hoefler))),
            ("Menlo", text(monospace(true, hoefler))),
        ]);
        assert_eq!(
            families,
            [
                family("Hoefler Text", false),
                family("Menlo", true),
                family("Monaco", true),
            ]
        );
    }

    fn raw_family_names(database: &fontdb::Database) -> Vec<String> {
        database
            .faces()
            .filter_map(|face| face.families.first())
            .map(|(name, _)| name.trim().to_owned())
            .collect()
    }

    #[test]
    fn the_installed_list_is_sorted_and_free_of_hidden_families() {
        let families = installed_font_families();
        assert!(families.iter().all(|family| listable(&family.name)));
        assert!(families
            .windows(2)
            .all(|pair| pair[0].name.to_lowercase() < pair[1].name.to_lowercase()));
    }

    #[test]
    fn the_installed_list_drops_picture_fonts_and_finds_coding_fonts() {
        let database = system_database();
        let raw = raw_family_names(&database);
        let families = database_families(&database);
        let listed = |name: &str| {
            families
                .iter()
                .find(|family| family.name.eq_ignore_ascii_case(name))
        };
        assert!(families.iter().all(|family| !draws_pictures(&family.name)));
        for name in ["Webdings", "Wingdings"] {
            if raw
                .iter()
                .any(|raw_name| raw_name.eq_ignore_ascii_case(name))
            {
                assert!(listed(name).is_none(), "{name} should be left out");
            }
        }
        for name in ["Monaco", "Courier"] {
            if let Some(family) = listed(name) {
                assert!(family.monospace, "{name} should be monospace");
            }
        }
        #[cfg(windows)]
        for script in ["Arab", "Hebr"] {
            let segoe = listed("Segoe UI").expect("Windows ships Segoe UI");
            assert!(segoe.rtl_scripts.contains(&script), "Segoe UI has {script}");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn pingfang_is_listed_when_macos_ships_it() {
        let reserved = std::path::Path::new(MACOS_RESERVED_FONTS).join("PingFangUI.ttc");
        if !reserved.is_file() {
            return;
        }
        let families = installed_font_families();
        assert!(families
            .iter()
            .any(|family| family.name.eq_ignore_ascii_case("PingFang SC")));
    }
}
