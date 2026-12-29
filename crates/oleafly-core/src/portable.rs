use unicode_normalization::UnicodeNormalization;

const MAX_COMPONENT_BYTES: usize = 255;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PortableProblem {
    NotPortable,
    NotNormalized,
    ProtectedRoot,
}

pub fn fold(path: &str) -> String {
    let mut folded = String::with_capacity(path.len());
    for character in path.nfc() {
        let mut upper = character.to_uppercase();
        let single = match (upper.next(), upper.next()) {
            (Some(single), None) => single,
            _ => character,
        };
        folded.extend(single.to_lowercase());
    }
    folded
}

pub fn is_windows_reserved_component(component: &str) -> bool {
    let stem = component.split('.').next().unwrap_or_default();
    let upper = stem.trim_end_matches(' ').to_ascii_uppercase();
    matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || upper
            .strip_prefix("COM")
            .or_else(|| upper.strip_prefix("LPT"))
            .is_some_and(|suffix| {
                matches!(suffix, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
                    || matches!(suffix, "\u{b9}" | "\u{b2}" | "\u{b3}")
            })
}

pub fn is_windows_forbidden(character: char) -> bool {
    character.is_control()
        || matches!(
            character,
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
        )
}

pub fn is_portable_component(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_COMPONENT_BYTES
        && !name.ends_with(['.', ' '])
        && !name.contains(is_windows_forbidden)
        && !is_windows_reserved_component(name)
}

pub fn windows_name(name: &str) -> String {
    let mut local = name.replace(is_windows_forbidden, "_");
    let kept = local.trim_end_matches(['.', ' ']).len();
    if kept < local.len() {
        local.truncate(kept);
        local.push('_');
    }
    if is_windows_reserved_component(&local) {
        let stem = local.split(['.', ' ']).next().map_or(0, str::len);
        local.insert(stem, '_');
    }
    local
}

pub fn shortened_name(name: &str, limit: usize, unit: fn(char) -> usize) -> String {
    let length = |text: &str| text.chars().map(unit).sum::<usize>();
    if length(name) <= limit {
        return name.to_string();
    }
    let (stem, extension) = match name.rfind('.') {
        Some(at) if at > 0 && length(&name[at..]) <= limit / 2 => name.split_at(at),
        _ => (name, ""),
    };
    let mut room = limit.saturating_sub(length(extension));
    let kept: String = stem
        .chars()
        .map_while(|character| {
            room = room.checked_sub(unit(character))?;
            Some(character)
        })
        .collect();
    match kept.trim_end_matches(['.', ' ']) {
        "" => format!("_{extension}"),
        kept => format!("{kept}{extension}"),
    }
}

/// Whether `folded` is a Windows short name (8.3 alias) of a name starting
/// with `stem`, such as `git~1` for `.git` or `oleafl~2.tmp` for
/// `.oleafly-staging.tmp`. Windows opens the long name through it.
fn is_short_alias(folded: &str, stem: &str) -> bool {
    folded
        .strip_prefix(stem)
        .and_then(|rest| rest.strip_prefix('~'))
        .map(|rest| rest.split_once('.').map_or(rest, |(number, _)| number))
        .is_some_and(|number| {
            !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit())
        })
}

pub fn safe_stem(text: &str, limit: usize, reserved_suffix: &str) -> String {
    let cleaned: String = text
        .nfc()
        .filter(|c| !is_ignorable_code_point(*c))
        .map(|c| {
            if is_windows_forbidden(c) || matches!(c, '#' | '^' | '[' | ']') {
                ' '
            } else {
                c
            }
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut = crate::encoding::truncate_utf8(collapsed.trim_start_matches(['.', ' ']), limit);
    let stem = cut.trim_end_matches(['.', ' ']).to_string();
    let (first, rest) = stem
        .split_once('.')
        .map_or((stem.as_str(), None), |(first, rest)| (first, Some(rest)));
    let first = first.trim_end();
    if !is_windows_reserved_component(first) {
        return stem;
    }
    match rest {
        Some(rest) => format!("{first}{reserved_suffix}.{rest}"),
        None => format!("{first}{reserved_suffix}"),
    }
}

pub fn is_ignorable_code_point(character: char) -> bool {
    matches!(
        character,
        '\u{00AD}'
            | '\u{034F}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{2064}'
            | '\u{206A}'..='\u{206F}'
            | '\u{FE00}'..='\u{FE0F}'
            | '\u{FEFF}'
    )
}

pub fn relative_problem(path: &str) -> Option<PortableProblem> {
    if path.is_empty()
        || path.starts_with('/')
        || path.contains('\\')
        || path.contains(':')
        || path.chars().any(char::is_control)
    {
        return Some(PortableProblem::NotPortable);
    }
    let components = path.split('/').collect::<Vec<_>>();
    if components.iter().any(|component| {
        component.is_empty()
            || *component == "."
            || *component == ".."
            || component.ends_with(['.', ' '])
            || is_windows_reserved_component(component)
    }) {
        return Some(PortableProblem::NotNormalized);
    }
    let first = components.first().copied().unwrap_or_default();
    if first.eq_ignore_ascii_case(".git") || first.eq_ignore_ascii_case(".oleafly") {
        return Some(PortableProblem::ProtectedRoot);
    }
    None
}

pub fn synced_path_problem(path: &str) -> Option<PortableProblem> {
    if let Some(problem) = relative_problem(path) {
        return Some(problem);
    }
    if path.chars().any(is_ignorable_code_point) {
        return Some(PortableProblem::NotPortable);
    }
    let protected = path.split('/').any(|component| {
        let folded = fold(component);
        folded == ".git"
            || folded.starts_with(".oleafly")
            || folded == ".dropbox"
            || ["git", "oleafl", "dropbo"]
                .iter()
                .any(|stem| is_short_alias(&folded, stem))
    });
    protected.then_some(PortableProblem::ProtectedRoot)
}

#[cfg(test)]
mod tests {
    use super::{
        fold, is_portable_component, relative_problem, safe_stem, shortened_name,
        synced_path_problem, windows_name, PortableProblem,
    };

    #[test]
    fn safe_stems_work_on_every_platform() {
        assert_eq!(safe_stem("a/b: c? #1 [x]|y^", 200, "_"), "a b c 1 x y");
        assert_eq!(safe_stem("..x.", 200, "_"), "x");
        assert_eq!(safe_stem(" \u{200b} ", 200, "_"), "");
        assert_eq!(safe_stem("nul.txt", 200, "_"), "nul_.txt");
        assert_eq!(safe_stem("Draft . .", 200, "_"), "Draft");
        assert_eq!(safe_stem(". .hidden", 200, "_"), "hidden");
        assert_eq!(safe_stem("Cafe\u{301}", 4, "_"), "Caf");
        assert_eq!(safe_stem("Cafe\u{301}", 5, "_"), "Caf\u{e9}");
    }

    #[test]
    fn windows_gets_a_name_it_accepts_close_to_the_one_it_refuses() {
        for (name, expected) in [
            ("fig:1.pdf", "fig_1.pdf"),
            ("a/b\\c", "a_b_c"),
            ("end. .", "end_"),
            ("...", "_"),
            ("C:", "C_"),
            ("aux.tex", "aux_.tex"),
            ("CON .tex", "CON_ .tex"),
            ("COM1.foo.tex", "COM1_.foo.tex"),
        ] {
            assert_eq!(windows_name(name), expected);
            assert!(!is_portable_component(name), "{name:?}");
            assert!(is_portable_component(expected), "{expected:?}");
        }
        for name in ["", "x\u{7f}", &"x".repeat(256)] {
            assert!(!is_portable_component(name), "{name:?}");
        }
        for name in ["console.tex", ".latexmkrc", "\u{e9}t\u{e9} 1.txt"] {
            assert!(is_portable_component(name), "{name:?}");
            assert_eq!(windows_name(name), name);
        }
    }

    #[test]
    fn a_long_name_is_cut_but_keeps_its_extension() {
        let long = |stem: &str, count: usize| format!("{}.tex", stem.repeat(count));
        let cut = |name: &str, limit| shortened_name(name, limit, char::len_utf8);
        assert_eq!(cut("main.tex", 8), "main.tex");
        assert_eq!(cut(&long("x", 300), 240), long("x", 236));
        assert_eq!(cut(&long("\u{7814}", 100), 240), long("\u{7814}", 78));
        assert_eq!(
            shortened_name(&long("\u{7814}", 100), 240, char::len_utf16),
            long("\u{7814}", 100)
        );
        assert_eq!(cut(&format!("a.{}", "x".repeat(300)), 10), "a.xxxxxxxx");
        assert_eq!(cut("abc   def", 5), "abc");
        assert_eq!(cut("......x.tex", 8), "_.tex");
    }

    #[test]
    fn relative_paths_reject_escapes_and_windows_hazards() {
        assert_eq!(relative_problem("chapters/intro.tex"), None);
        assert_eq!(relative_problem("figures/plot 1.png"), None);
        for path in [
            "",
            "/etc/passwd",
            "a\\b",
            "C:/evil.dll",
            "D:",
            "a\u{0}b",
            "line\nbreak",
        ] {
            assert_eq!(
                relative_problem(path),
                Some(PortableProblem::NotPortable),
                "{path:?}"
            );
        }
        for path in [
            "a//b",
            "./a",
            "a/../b",
            "trailing.",
            "space ",
            "CON",
            "aux.tex",
            "CON .tex",
            "lpt9.txt",
            "COM\u{b9}.tex",
            "lpt\u{b3}",
        ] {
            assert_eq!(
                relative_problem(path),
                Some(PortableProblem::NotNormalized),
                "{path:?}"
            );
        }
        assert_eq!(
            relative_problem(".git/hooks/pre-commit"),
            Some(PortableProblem::ProtectedRoot)
        );
        assert_eq!(
            relative_problem(".Oleafly/build/main.aux"),
            Some(PortableProblem::ProtectedRoot)
        );
    }

    #[test]
    fn synced_paths_also_refuse_nested_git_and_aliases() {
        assert_eq!(synced_path_problem("vendor/lib.tex"), None);
        for path in [
            "vendor/.git/config",
            "vendor/.GIT/hooks/post-checkout",
            "GIT~1/hooks/pre-commit",
            "GIT~2/config",
            "OLEAFL~1/checkpoint-restore-pending",
            "oleafl~3.tmp/x",
            "DROPBO~1/cache",
            "sub/.oleafly-staging/x",
            ".g\u{200C}it/config",
        ] {
            assert!(synced_path_problem(path).is_some(), "{path:?}");
        }
        for path in [
            "git~notes.tex",
            "digit~1.tex",
            "drafts~1/x.tex",
            "oleafly.tex",
        ] {
            assert_eq!(synced_path_problem(path), None, "{path:?}");
        }
    }

    #[test]
    fn folding_ignores_case_and_normalization_form() {
        assert_eq!(fold("Caf\u{0065}\u{0301}.tex"), fold("café.TEX"));
        assert_ne!(fold("main.tex"), fold("main2.tex"));
        assert_eq!(fold("\u{b5}m.png"), fold("\u{3bc}m.png"));
        assert_eq!(fold("\u{3c2}.tex"), fold("\u{3c3}.tex"));
        assert_eq!(fold("\u{17f}.tex"), fold("s.tex"));
        assert_eq!(fold("\u{212a}.tex"), fold("k.tex"));
        assert_ne!(fold("stra\u{df}e.tex"), fold("strasse.tex"));
    }
}
