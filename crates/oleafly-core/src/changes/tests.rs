use super::*;

fn pieces<'a>(before: &'a str, after: &'a str, split: &Split) -> Vec<(&'a str, &'a str, UnitKind)> {
    split
        .units
        .iter()
        .map(|unit| {
            (
                &before[unit.before.clone()],
                &after[unit.after.clone()],
                unit.kind,
            )
        })
        .collect()
}

fn changed<'a>(path: &str, before: &'a str, after: &'a str) -> Vec<(&'a str, &'a str, UnitKind)> {
    let split = split(path, before, after);
    assert!(split.exact);
    check_invariants(before, after, &split.units);
    pieces(before, after, &split)
}

fn check_invariants(before: &str, after: &str, units: &[Unit]) {
    let mut previous: Option<&Unit> = None;
    for unit in units {
        assert!(
            before.is_char_boundary(unit.before.start) && before.is_char_boundary(unit.before.end)
        );
        assert!(after.is_char_boundary(unit.after.start) && after.is_char_boundary(unit.after.end));
        assert_ne!(&before[unit.before.clone()], &after[unit.after.clone()]);
        let (gap_before, gap_after) = match previous {
            Some(last) => {
                assert!(last.before.end < unit.before.start);
                (
                    &before[last.before.end..unit.before.start],
                    &after[last.after.end..unit.after.start],
                )
            }
            None => (&before[..unit.before.start], &after[..unit.after.start]),
        };
        assert_eq!(gap_before, gap_after);
        previous = Some(unit);
    }
    match previous {
        Some(last) => assert_eq!(&before[last.before.end..], &after[last.after.end..]),
        None => assert_eq!(before, after),
    }
}

fn indices(count: usize) -> Vec<usize> {
    (0..count).collect()
}

#[test]
fn diff_finds_a_minimal_script() {
    let mut budget = Budget::new(1_000);
    assert_eq!(diff::<u8>(b"", b"", &mut budget), Some(Vec::new()));
    let edits = diff(b"abcabba", b"cbabac", &mut Budget::new(1_000)).unwrap();
    let cost: usize = edits
        .iter()
        .map(|edit| edit.old.len() + edit.new.len())
        .sum();
    assert_eq!(cost, 5);
    let edits = diff(b"same", b"same", &mut Budget::new(1_000)).unwrap();
    assert!(edits.is_empty());
    assert_eq!(
        diff(b"ab", b"axb", &mut Budget::new(1_000)).unwrap(),
        [Edit {
            old: 1..1,
            new: 1..2
        }]
    );
    assert_eq!(
        diff(b"axb", b"ab", &mut Budget::new(1_000)).unwrap(),
        [Edit {
            old: 1..2,
            new: 1..1
        }]
    );
}

#[test]
fn diff_matches_a_reference_on_random_input() {
    let mut seed = 0x2545_f491_4f6c_dd1d_u64;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    for _ in 0..400 {
        let old: Vec<u8> = (0..next() % 24)
            .map(|_| b'a' + (next() % 3) as u8)
            .collect();
        let new: Vec<u8> = (0..next() % 24)
            .map(|_| b'a' + (next() % 3) as u8)
            .collect();
        let edits = diff(&old, &new, &mut Budget::new(1_000_000)).unwrap();
        let cost: usize = edits
            .iter()
            .map(|edit| edit.old.len() + edit.new.len())
            .sum();
        assert_eq!(cost, old.len() + new.len() - 2 * lcs(&old, &new));
        let mut rebuilt = Vec::new();
        let mut at = 0;
        for edit in &edits {
            rebuilt.extend_from_slice(&old[at..edit.old.start]);
            rebuilt.extend_from_slice(&new[edit.new.clone()]);
            at = edit.old.end;
        }
        rebuilt.extend_from_slice(&old[at..]);
        assert_eq!(rebuilt, new);
    }
}

fn lcs(left: &[u8], right: &[u8]) -> usize {
    let mut table = vec![vec![0; right.len() + 1]; left.len() + 1];
    for (i, a) in left.iter().enumerate() {
        for (j, b) in right.iter().enumerate() {
            table[i + 1][j + 1] = if a == b {
                table[i][j] + 1
            } else {
                table[i][j + 1].max(table[i + 1][j])
            };
        }
    }
    table[left.len()][right.len()]
}

#[test]
fn an_exhausted_budget_stops_the_diff() {
    let old: Vec<u32> = (0..500).collect();
    let new: Vec<u32> = (500..1000).collect();
    assert_eq!(diff(&old, &new, &mut Budget::new(100)), None);
    let split = split_with("a.tex", "one\ntwo\nthree\n", "one\nTWO\nthree\nfour\n", 3);
    assert!(!split.exact);
    let before = "one\ntwo\nthree\n";
    let after = "one\nTWO\nthree\nfour\n";
    assert_eq!(
        pieces(before, after, &split),
        [("two\nthree\n", "TWO\nthree\nfour\n", UnitKind::Lines)]
    );
    assert_eq!(split, split_with("a.tex", before, after, 3));
}

#[test]
fn prose_changes_are_split_into_words() {
    assert_eq!(
        changed("a.tex", "The quick brown fox.\n", "The slow brown fox.\n"),
        [("quick", "slow", UnitKind::Text)]
    );
    assert_eq!(
        changed(
            "a.tex",
            "the quick brown fox jumps\n",
            "a slow brown fox leaps\n"
        ),
        [
            ("the quick", "a slow", UnitKind::Text),
            ("jumps", "leaps", UnitKind::Text)
        ]
    );
    assert_eq!(
        changed(
            "notes.md",
            "Alpha beta.\n\nGamma delta.\n",
            "Alpha BETA.\n\nGamma DELTA.\n"
        ),
        [
            ("beta", "BETA", UnitKind::Text),
            ("delta", "DELTA", UnitKind::Text)
        ]
    );
    assert_eq!(
        changed(
            "a.txt",
            "We propose a method.\n",
            "We present a novel method.\n"
        ),
        [("propose a", "present a novel", UnitKind::Text)]
    );
}

#[test]
fn edits_across_a_paragraph_break_stay_apart() {
    assert_eq!(
        changed("a.tex", "one\n\ntwo\n", "ONE\n\nTWO\n"),
        [
            ("one", "ONE", UnitKind::Text),
            ("two", "TWO", UnitKind::Text)
        ]
    );
}

#[test]
fn commands_with_short_arguments_change_as_a_whole() {
    assert_eq!(
        changed(
            "a.tex",
            "as shown \\cite{knuth} here\n",
            "as shown \\cite{knuth,lamport} here\n"
        ),
        [("\\cite{knuth}", "\\cite{knuth,lamport}", UnitKind::Command)]
    );
    assert_eq!(
        changed("a.tex", "see \\ref{fig:a}.\n", "see \\ref{fig:b}.\n"),
        [("\\ref{fig:a}", "\\ref{fig:b}", UnitKind::Command)]
    );
    assert_eq!(
        changed("a.tex", "\\emph{word} stays\n", "\\textbf{word} stays\n"),
        [("\\emph{word}", "\\textbf{word}", UnitKind::Command)]
    );
    assert_eq!(
        changed(
            "a.tex",
            "\\includegraphics[width=0.5\\linewidth]{plot}\n",
            "\\includegraphics[width=0.8\\linewidth]{plot}\n"
        ),
        [(
            "\\includegraphics[width=0.5\\linewidth]{plot}",
            "\\includegraphics[width=0.8\\linewidth]{plot}",
            UnitKind::Command
        )]
    );
}

#[test]
fn prose_inside_a_command_argument_stays_word_level() {
    assert_eq!(
        changed(
            "a.tex",
            "Text\\footnote{a very long note here}.\n",
            "Text\\footnote{a very short note here}.\n"
        ),
        [("long", "short", UnitKind::Text)]
    );
}

#[test]
fn math_changes_as_a_whole() {
    assert_eq!(
        changed("a.tex", "where $x = 1$ holds\n", "where $x = 2$ holds\n"),
        [("$x = 1$", "$x = 2$", UnitKind::Math)]
    );
    assert_eq!(
        changed("a.tex", "so \\(a+b\\) is\n", "so \\(a-b\\) is\n"),
        [("\\(a+b\\)", "\\(a-b\\)", UnitKind::Math)]
    );
    assert_eq!(
        changed(
            "a.tex",
            "x\n\\[ e = mc^2 \\]\ny\n",
            "x\n\\[ e = mc^3 \\]\ny\n"
        ),
        [("\\[ e = mc^2 \\]", "\\[ e = mc^3 \\]", UnitKind::Math)]
    );
    let before = "a\n\\begin{equation}\n  f(x) = x^2\n\\end{equation}\nb\n";
    let after = "a\n\\begin{equation}\n  f(x) = x^3\n\\end{equation}\nb\n";
    assert_eq!(
        changed("a.tex", before, after),
        [(
            "\\begin{equation}\n  f(x) = x^2\n\\end{equation}",
            "\\begin{equation}\n  f(x) = x^3\n\\end{equation}",
            UnitKind::Math
        )]
    );
    assert_eq!(
        changed("a.typ", "area $pi r^2$ here\n", "area $pi r^3$ here\n"),
        [("$pi r^2$", "$pi r^3$", UnitKind::Math)]
    );
    assert_eq!(
        changed("a.md", "costs $5 and $10 now\n", "costs $6 and $10 now\n"),
        [("5", "6", UnitKind::Text)]
    );
}

#[test]
fn an_environment_changes_as_a_whole_when_its_delimiters_change() {
    let before = "\\begin{itemize}\n\\item one\n\\item two\n\\end{itemize}\n";
    let after = "\\begin{enumerate}\n\\item one\n\\item two\n\\end{enumerate}\n";
    assert_eq!(
        changed("a.tex", before, after),
        [(
            "\\begin{itemize}\n\\item one\n\\item two\n\\end{itemize}",
            "\\begin{enumerate}\n\\item one\n\\item two\n\\end{enumerate}",
            UnitKind::Environment
        )]
    );
    let changed_body = "\\begin{itemize}\n\\item one\n\\item three\n\\end{itemize}\n";
    assert_eq!(
        changed("a.tex", before, changed_body),
        [("two", "three", UnitKind::Text)]
    );
    let figure = "\\begin{figure}[t]\n\\centering\n\\end{figure}\n";
    let figure_moved = "\\begin{figure}[h]\n\\centering\n\\end{figure}\n";
    assert_eq!(
        changed("a.tex", figure, figure_moved),
        [(
            "\\begin{figure}[t]\n\\centering\n\\end{figure}",
            "\\begin{figure}[h]\n\\centering\n\\end{figure}",
            UnitKind::Environment
        )]
    );
}

#[test]
fn comments_verbatim_and_escapes_hide_structure() {
    assert_eq!(
        changed("a.tex", "x % note $a\ny $b\n", "x % note $c\ny $b\n"),
        [("% note $a", "% note $c", UnitKind::Text)]
    );
    assert_eq!(
        changed("a.tex", "pay \\$5 or \\$6\n", "pay \\$7 or \\$6\n"),
        [("5", "7", UnitKind::Text)]
    );
    let before = "\\begin{verbatim}\n\\cite{a} $x$\n\\end{verbatim}\n";
    let after = "\\begin{verbatim}\n\\cite{b} $x$\n\\end{verbatim}\n";
    assert_eq!(
        changed("a.tex", before, after),
        [("a", "b", UnitKind::Text)]
    );
}

#[test]
fn a_bib_entry_changes_as_a_whole() {
    let before =
        "@article{a,\n  title = {One},\n  year = 2020\n}\n\n@book{b,\n  title = {Two}\n}\n";
    let after = "@article{a,\n  title = {One},\n  year = 2021\n}\n\n@book{b,\n  title = {Two}\n}\n";
    assert_eq!(
        changed("refs.bib", before, after),
        [(
            "@article{a,\n  title = {One},\n  year = 2020\n}",
            "@article{a,\n  title = {One},\n  year = 2021\n}",
            UnitKind::Entry
        )]
    );
    let added = format!("{before}\n@misc{{c,\n  note = {{Three}}\n}}\n");
    let units = changed("refs.bib", before, &added);
    assert_eq!(units.len(), 1);
    assert_eq!(units[0].0, "");
    assert!(units[0].1.contains("@misc{c,"));
    assert_eq!(units[0].2, UnitKind::Entry);
}

#[test]
fn code_files_change_by_lines() {
    assert_eq!(
        changed(
            "plot.py",
            "import numpy\nx = 1\ny = 2\nz = 3\n",
            "import numpy\nx = 10\ny = 2\nz = 30\n"
        ),
        [
            ("x = 1\n", "x = 10\n", UnitKind::Lines),
            ("z = 3\n", "z = 30\n", UnitKind::Lines)
        ]
    );
}

#[test]
fn units_respect_character_boundaries_and_line_endings() {
    assert_eq!(
        changed("a.tex", "我们提出了一种方法。\n", "我们提出了一个方法。\n"),
        [("种", "个", UnitKind::Text)]
    );
    assert_eq!(
        changed(
            "a.tex",
            "caf\u{e9} au lait\r\nnext\r\n",
            "caf\u{e8} au lait\r\nnext\r\n"
        ),
        [("caf\u{e9}", "caf\u{e8}", UnitKind::Text)]
    );
    assert_eq!(
        changed("a.tex", "one\r\ntwo\r\n", "one\r\n2\r\n"),
        [("two", "2", UnitKind::Text)]
    );
    let coarse = split_with("a.tex", "\u{e9}\u{e9}x\n", "\u{e9}\u{e8}x\n", 0);
    assert!(!coarse.exact);
    check_invariants("\u{e9}\u{e9}x\n", "\u{e9}\u{e8}x\n", &coarse.units);
}

#[test]
fn ids_come_from_content_and_survive_other_changes() {
    let before = "alpha beta\n\ngamma delta\n\nepsilon zeta\n";
    let after = "alpha BETA\n\ngamma DELTA\n\nepsilon ZETA\n";
    let first = split("a.tex", before, after);
    assert_eq!(first, split("a.tex", before, after));
    let ids: Vec<&str> = first.units.iter().map(|unit| unit.id.as_str()).collect();
    assert_eq!(ids.len(), 3);
    assert!(ids.iter().all(|id| id.len() == 16));
    let partly = "alpha BETA\n\ngamma delta\n\nepsilon ZETA\n";
    let second = split("a.tex", before, partly);
    let kept: Vec<&str> = second.units.iter().map(|unit| unit.id.as_str()).collect();
    assert_eq!(kept, [ids[0], ids[2]]);
    assert_ne!(
        split("b.tex", before, after).units[0].id,
        first.units[0].id,
        "the path is part of the id"
    );
    let twice = split("a.tex", "x a y\n\nx a y\n", "x b y\n\nx b y\n");
    assert_eq!(twice.units.len(), 2);
    assert_ne!(twice.units[0].id, twice.units[1].id);
}

#[test]
fn unchanged_text_has_no_units() {
    assert_eq!(
        split("a.tex", "same\n", "same\n"),
        Split {
            units: Vec::new(),
            exact: true
        }
    );
}

fn apply_states(before: &str, after: &str, units: &[Unit], undone: &[usize]) -> String {
    let mut text = String::new();
    let mut at = 0;
    for (index, unit) in units.iter().enumerate() {
        text.push_str(&after[at..unit.after.start]);
        if undone.contains(&index) {
            text.push_str(&before[unit.before.clone()]);
        } else {
            text.push_str(&after[unit.after.clone()]);
        }
        at = unit.after.end;
    }
    text.push_str(&after[at..]);
    text
}

fn states(located: &Located) -> Vec<UnitState> {
    located
        .placements
        .iter()
        .map(|placement| placement.state)
        .collect()
}

const BEFORE: &str = "\\section{Intro}\nWe study a problem in graphs.\n\nThe bound is $O(n^2)$ in general \\cite{knuth}.\n\nFinally we conclude.\n";
const AFTER: &str = "\\section{Introduction}\nWe study a hard problem in graphs.\n\nThe bound is $O(n \\log n)$ in general \\cite{knuth,tarjan}.\n\nFinally, we conclude.\n";

#[test]
fn units_are_located_in_any_mix_of_states() {
    let split = split("paper.tex", BEFORE, AFTER);
    let units = &split.units;
    assert_eq!(units.len(), 5);
    use UnitState::{Applied, Undone};
    let located = locate(BEFORE, AFTER, units, AFTER);
    assert_eq!(states(&located), [Applied; 5]);
    assert!(located.exact && !located.mixed());
    let located = locate(BEFORE, AFTER, units, BEFORE);
    assert_eq!(states(&located), [Undone; 5]);
    for mask in 0..32_usize {
        let undone: Vec<usize> = (0..5).filter(|index| mask & (1 << index) != 0).collect();
        let current = apply_states(BEFORE, AFTER, units, &undone);
        let located = locate(BEFORE, AFTER, units, &current);
        assert!(located.exact);
        for (index, placement) in located.placements.iter().enumerate() {
            let expected = if undone.contains(&index) {
                Undone
            } else {
                Applied
            };
            assert_eq!(placement.state, expected);
            let text = match expected {
                Applied => &AFTER[units[index].after.clone()],
                _ => &BEFORE[units[index].before.clone()],
            };
            assert_eq!(&current[placement.span.clone().unwrap()], text);
        }
        assert_eq!(located.mixed(), !undone.is_empty() && undone.len() < 5);
    }
}

#[test]
fn one_unit_is_undone_and_redone_on_its_own() {
    let split = split("paper.tex", BEFORE, AFTER);
    let units = &split.units;
    let undone = rewrite(BEFORE, AFTER, units, AFTER, &[2], UnitState::Undone);
    assert_eq!(undone.done, [2]);
    assert!(undone.skipped.is_empty());
    assert_eq!(undone.text, apply_states(BEFORE, AFTER, units, &[2]));
    assert!(undone.text.contains("$O(n^2)$"));
    assert!(undone.text.contains("hard problem"));
    let again = rewrite(BEFORE, AFTER, units, &undone.text, &[2], UnitState::Undone);
    assert_eq!(again.done, [2]);
    assert_eq!(again.text, undone.text);
    let redone = rewrite(BEFORE, AFTER, units, &undone.text, &[2], UnitState::Applied);
    assert_eq!(redone.text, AFTER);
    let all = rewrite(
        BEFORE,
        AFTER,
        units,
        AFTER,
        &indices(units.len()),
        UnitState::Undone,
    );
    assert_eq!(all.text, BEFORE);
}

#[test]
fn edits_made_after_the_turn_are_kept_and_block_only_their_unit() {
    let split = split("paper.tex", BEFORE, AFTER);
    let units = &split.units;
    let edited = AFTER.replace("Finally, we conclude.", "Finally, we conclude. Mine.");
    let located = locate(BEFORE, AFTER, units, &edited);
    assert!(!located.exact);
    assert_eq!(states(&located)[..4], [UnitState::Applied; 4]);
    let undone = rewrite(BEFORE, AFTER, units, &edited, &[0, 1], UnitState::Undone);
    assert_eq!(undone.done, [0, 1]);
    assert!(undone
        .text
        .starts_with("\\section{Intro}\nWe study a problem in graphs."));
    assert!(undone.text.ends_with("Mine.\n"));
    let inside = AFTER.replace("O(n \\log n)", "O(n \\log^2 n)");
    let located = locate(BEFORE, AFTER, units, &inside);
    let math = units
        .iter()
        .position(|unit| unit.kind == UnitKind::Math)
        .unwrap();
    assert_eq!(located.placements[math].state, UnitState::Edited);
    let tried = rewrite(BEFORE, AFTER, units, &inside, &[math, 0], UnitState::Undone);
    assert_eq!(tried.skipped, [math]);
    assert_eq!(tried.done, [0]);
    assert!(tried.text.contains("O(n \\log^2 n)"));
    let lines_added = format!("New first line.\n{AFTER}Appendix.\n");
    let located = locate(BEFORE, AFTER, units, &lines_added);
    assert_eq!(states(&located), [UnitState::Applied; 5]);
    let undone = rewrite(
        BEFORE,
        AFTER,
        units,
        &lines_added,
        &indices(5),
        UnitState::Undone,
    );
    assert_eq!(undone.text, format!("New first line.\n{BEFORE}Appendix.\n"));
}

#[test]
fn unknown_or_repeated_selections_are_handled() {
    let split = split("paper.tex", BEFORE, AFTER);
    let result = rewrite(
        BEFORE,
        AFTER,
        &split.units,
        AFTER,
        &[1, 1, 99],
        UnitState::Undone,
    );
    assert_eq!(result.done, [1]);
    assert_eq!(result.skipped, [99]);
    let none = rewrite(BEFORE, AFTER, &split.units, AFTER, &[0], UnitState::Edited);
    assert_eq!(none.skipped, [0]);
    assert_eq!(none.text, AFTER);
}

#[test]
fn random_documents_round_trip_through_any_subset_of_units() {
    let words = [
        "alpha",
        "beta",
        "gamma",
        "the",
        "a",
        "$x$",
        "\\cite{k}",
        "\n",
        "\n\n",
        "and",
        "é",
        "数",
        "\\emph{w}",
        "{",
        "}",
        "%c\n",
    ];
    let mut seed = 0x9e37_79b9_7f4a_7c15_u64;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    for round in 0..300 {
        let length = 4 + (next() % 40) as usize;
        let mut before = String::new();
        for _ in 0..length {
            before.push_str(words[(next() % words.len() as u64) as usize]);
            before.push(' ');
        }
        let mut after = String::new();
        for token in before.split(' ') {
            match next() % 7 {
                0 => {}
                1 => {
                    after.push_str(words[(next() % words.len() as u64) as usize]);
                    after.push(' ');
                }
                2 => {
                    after.push_str(token);
                    after.push(' ');
                    after.push_str(words[(next() % words.len() as u64) as usize]);
                    after.push(' ');
                }
                _ => {
                    after.push_str(token);
                    after.push(' ');
                }
            }
        }
        let path = if round % 3 == 0 { "a.md" } else { "a.tex" };
        let split = split(path, &before, &after);
        check_invariants(&before, &after, &split.units);
        let count = split.units.len();
        let undone: Vec<usize> = (0..count).filter(|_| next() % 2 == 0).collect();
        let partial = rewrite(
            &before,
            &after,
            &split.units,
            &after,
            &undone,
            UnitState::Undone,
        );
        assert_eq!(
            partial.text,
            apply_states(&before, &after, &split.units, &undone)
        );
        let located = locate(&before, &after, &split.units, &partial.text);
        assert!(located.exact);
        for (index, placement) in located.placements.iter().enumerate() {
            let text = &partial.text[placement.span.clone().unwrap()];
            match placement.state {
                UnitState::Applied => assert_eq!(text, &after[split.units[index].after.clone()]),
                UnitState::Undone => assert_eq!(text, &before[split.units[index].before.clone()]),
                UnitState::Edited => panic!("no unit was edited"),
            }
        }
        let back = rewrite(
            &before,
            &after,
            &split.units,
            &partial.text,
            &indices(count),
            UnitState::Applied,
        );
        assert_eq!(back.text, after, "round {round}");
        let reverted = rewrite(
            &before,
            &after,
            &split.units,
            &partial.text,
            &indices(count),
            UnitState::Undone,
        );
        assert_eq!(reverted.text, before, "round {round}");
    }
}

#[test]
fn line_index_counts_from_one() {
    let lines = LineIndex::new("a\nb\n\nc");
    assert_eq!(lines.line(0), 1);
    assert_eq!(lines.line(2), 2);
    assert_eq!(lines.line(4), 3);
    assert_eq!(lines.line(5), 4);
}

#[test]
fn a_file_counts_as_partly_undone_only_when_it_is_an_exact_mix() {
    let units = split("paper.tex", BEFORE, AFTER).units;
    let mix = apply_states(BEFORE, AFTER, &units, &[1, 3]);
    assert!(partly_undone("paper.tex", BEFORE, AFTER, &mix));
    assert!(!partly_undone("paper.tex", BEFORE, AFTER, AFTER));
    assert!(!partly_undone("paper.tex", BEFORE, AFTER, BEFORE));
    assert!(!partly_undone(
        "paper.tex",
        BEFORE,
        AFTER,
        &format!("X{mix}")
    ));
    assert!(!partly_undone(
        "paper.tex",
        BEFORE,
        AFTER,
        &format!("{mix}X")
    ));
    assert!(!partly_undone("paper.tex", BEFORE, AFTER, "\\section{"));
    assert!(!partly_undone(
        "paper.tex",
        BEFORE,
        AFTER,
        &mix.replace("graphs", "trees")
    ));
}

#[test]
fn review_units_report_lines_on_every_side() {
    let before = "intro\nThe cat sat.\nend\n";
    let after = "intro\nThe dog sat.\nend\n";
    let current = "new first line\nintro\nThe dog sat.\nend\n";
    let ReviewUnits { units, mixed } = review_units("main.tex", before, after, Some(current));
    assert!(!mixed);
    assert_eq!(units.len(), 1);
    let unit = &units[0];
    assert_eq!(unit.before_lines, [2, 2]);
    assert_eq!(unit.after_lines, [2, 2]);
    assert_eq!(unit.current_lines, Some([3, 3]));
    assert_eq!(unit.line, 2);
    assert_eq!(unit.state, UnitState::Applied);
    let detached = review_units("main.tex", before, after, None);
    assert_eq!(detached.units[0].current_lines, None);
    assert_eq!(detached.units[0].state, UnitState::Edited);
}

#[test]
fn review_units_count_offsets_in_utf16() {
    let before = "é x\n";
    let after = "é y\n";
    let units = review_units("notes.txt", before, after, Some(after)).units;
    assert_eq!((units[0].from_a, units[0].to_a), (2, 3));
    assert_eq!(utf16_offsets("aé😀b", &[0, 1, 3, 7]), vec![0, 1, 2, 4]);
}

#[test]
fn a_line_index_spans_ranges_and_empty_points() {
    let index = LineIndex::new("one\ntwo\nthree");
    assert_eq!(index.span(&(0..3)), [1, 1]);
    assert_eq!(index.span(&(0..4)), [1, 1]);
    assert_eq!(index.span(&(4..13)), [2, 3]);
    assert_eq!(index.span(&(8..8)), [3, 3]);
}
