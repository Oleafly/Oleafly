use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::rc::Rc;
use std::sync::LazyLock;

use oleafly_core::context::units::{LatexUnits, UnitPool};

use crate::bib::{
    bibliography_declarations, bibliography_engine_for_command, legacy_bib_keys,
    names_bibliography_file, parse_entry, resolve_bibliography_path, split_bib_entries,
    BibliographyEngine, ParsedBib,
};
use crate::index::{
    engine_for_path, label_scope, name_target_label, reference_target_file, IndexEngine,
    ProjectIndex, Sym, SymKind,
};
use crate::jsre::JsRegex;
use crate::latex::filecontents::{bibliographies_written_in, WrittenBibliography};
use crate::mask::mask_comments;
use crate::refs_rules::{
    BibKeyDefinition, BibKeyDialect, DuplicateDoi, DuplicateLabel, RefsContext, UnreachableLabels,
    UnreferencedLabel, UnresolvedBibliography,
};
use crate::text::js_trim;
use crate::types::{ProjectContext, ProjectFile};

pub struct ContextInput<'a> {
    pub main_doc: &'a str,
    /// The folder TeX runs in when it is not the project root.
    pub compile_folder: &'a str,
    pub tree_paths: &'a [String],
    pub index_texts: &'a BTreeMap<String, String>,
    pub open_texts: &'a BTreeMap<String, String>,
    pub index: Option<&'a ProjectIndex>,
}

fn project_texts(input: &ContextInput) -> Vec<(String, String)> {
    let mut texts: Vec<(String, String)> = input
        .index_texts
        .iter()
        .map(|(path, text)| (path.clone(), text.clone()))
        .collect();
    for (path, text) in input.open_texts {
        match texts.iter_mut().find(|(existing, _)| existing == path) {
            Some(entry) => entry.1 = text.clone(),
            None => texts.push((path.clone(), text.clone())),
        }
    }
    texts
}

static TEX_SOURCE: LazyLock<JsRegex> = LazyLock::new(|| JsRegex::std(r"(?i)\.(?:tex|ltx)$"));
static CITE_COMMAND: LazyLock<JsRegex> = LazyLock::new(|| {
    JsRegex::std(concat!(
        r"\\(?:cite|citep|citet|citeauthor|citeyear|citealt|parencite|textcite|autocite|nocite)",
        r"\*?\s*(?:\[[^\]]*\]\s*)?\{([^}]*)\}",
    ))
});
static DOI_URL: LazyLock<JsRegex> = LazyLock::new(|| JsRegex::std(r"^https?://(?:dx\.)?doi\.org/"));
static FLOAT_LABEL: LazyLock<JsRegex> =
    LazyLock::new(|| JsRegex::std(r"(?i)^(?:fig|figure|tab|table|eq|equation)[:._-]"));

type Written<'a> = (&'a str, WrittenBibliography);

struct DeclaredBibliography {
    raw: String,
    file: String,
    engine: BibliographyEngine,
    path: Option<String>,
    writers: Vec<usize>,
}

fn latex_texts(texts: &[(String, String)]) -> impl Iterator<Item = (&str, &str)> {
    texts
        .iter()
        .map(|(path, content)| (path.as_str(), content.as_str()))
        .filter(|(path, _)| TEX_SOURCE.is_match(path))
}

fn declared_bibliographies(
    texts: &[(String, String)],
    known_paths: &[String],
    written: &[Written],
) -> Vec<DeclaredBibliography> {
    let mut declared = Vec::new();
    for (file, content) in latex_texts(texts) {
        for declaration in bibliography_declarations(&mask_comments(content)) {
            let engine = bibliography_engine_for_command(declaration.command);
            let raw = declaration.raw;
            let writers = written
                .iter()
                .enumerate()
                .filter(|(_, (_, source))| names_bibliography_file(&raw, &source.name, engine))
                .map(|(at, _)| at)
                .collect();
            declared.push(DeclaredBibliography {
                path: resolve_bibliography_path(&raw, file, known_paths, engine),
                raw,
                file: file.to_string(),
                engine,
                writers,
            });
        }
    }
    declared
}

fn unresolved_bibliographies_for(declared: &[DeclaredBibliography]) -> Vec<UnresolvedBibliography> {
    let mut seen = HashSet::new();
    declared
        .iter()
        .filter(|bibliography| bibliography.path.is_none() && bibliography.writers.is_empty())
        .filter(|bibliography| seen.insert((&bibliography.file, &bibliography.raw)))
        .map(|bibliography| UnresolvedBibliography {
            file: bibliography.file.clone(),
            name: bibliography.raw.clone(),
        })
        .collect()
}

fn bibliography_sources<'a>(
    texts: &'a [(String, String)],
    declared: &[DeclaredBibliography],
    written: &'a [Written],
    is_checked: impl Fn(&str) -> bool,
) -> Vec<(&'a str, &'a str)> {
    let loaded: HashSet<&str> = declared
        .iter()
        .filter_map(|bibliography| bibliography.path.as_deref())
        .collect();
    let mut kept: HashSet<usize> = HashSet::new();
    for bibliography in declared
        .iter()
        .filter(|bibliography| bibliography.path.is_none() && is_checked(&bibliography.file))
    {
        let writers = bibliography.writers.iter().copied();
        let own: Vec<usize> = writers
            .clone()
            .filter(|&at| is_checked(written[at].0))
            .collect();
        if own.is_empty() {
            kept.extend(writers);
        } else {
            kept.extend(own);
        }
    }
    let undeclared = loaded.is_empty() && kept.is_empty();
    let on_disk = texts
        .iter()
        .map(|(path, content)| (path.as_str(), content.as_str()))
        .filter(|(path, _)| path.ends_with(".bib") && (undeclared || loaded.contains(path)));
    let in_documents = written
        .iter()
        .enumerate()
        .filter(|(at, (file, _))| {
            if undeclared {
                is_checked(file)
            } else {
                kept.contains(at)
            }
        })
        .map(|(_, (file, source))| (*file, source.text.as_str()));
    on_disk.chain(in_documents).collect()
}

fn collect_bib_entries(sources: &[(&str, &str)]) -> (Vec<ParsedBib>, Vec<DuplicateDoi>) {
    let mut doi_order: Vec<String> = Vec::new();
    let mut doi_to_keys: HashMap<String, Vec<String>> = HashMap::new();
    let mut entries = Vec::new();
    for (_, content) in sources {
        for chunk in split_bib_entries(content) {
            let Some(parsed) = parse_entry(js_trim(chunk)) else {
                continue;
            };
            if let Some(doi) = parsed.fields.get("doi") {
                let lowered = js_trim(doi).to_lowercase();
                let doi = match DOI_URL.first_str(&lowered) {
                    Some(found) => lowered[found.end..].to_string(),
                    None => lowered,
                };
                if !doi.is_empty() {
                    doi_to_keys
                        .entry(doi.clone())
                        .or_insert_with(|| {
                            doi_order.push(doi.clone());
                            Vec::new()
                        })
                        .push(parsed.key.clone());
                }
            }
            entries.push(parsed);
        }
    }
    let duplicates = doi_order
        .into_iter()
        .filter_map(|doi| {
            let keys = doi_to_keys.remove(&doi)?;
            (keys.len() > 1).then_some(DuplicateDoi { doi, keys })
        })
        .collect();
    (entries, duplicates)
}

fn collect_bib_key_definitions(sources: &[(&str, &str)]) -> Vec<BibKeyDefinition> {
    sources
        .iter()
        .flat_map(|(file, content)| {
            legacy_bib_keys(content)
                .into_iter()
                .map(|key| BibKeyDefinition {
                    key: key.key,
                    file: file.to_string(),
                    line: key.line,
                    from: key.from,
                    to: key.to,
                })
        })
        .collect()
}

fn collect_cited_keys(texts: &[(String, String)]) -> Vec<String> {
    let mut cited = Vec::new();
    for (_, content) in latex_texts(texts) {
        let masked = mask_comments(content);
        for found in CITE_COMMAND.captures_str(&masked).0 {
            cited.extend(
                found
                    .group(&masked, 1)
                    .unwrap_or("")
                    .split(',')
                    .map(js_trim)
                    .filter(|key| !key.is_empty())
                    .map(str::to_string),
            );
        }
    }
    cited
}

fn reference_key(scope: &str, file: Option<&str>, name: &str) -> String {
    let target = match file {
        None => "*".to_string(),
        Some(file) => format!("={file}"),
    };
    format!("{scope}\0{target}\0{name}")
}

fn is_latex_file(file: &str) -> bool {
    engine_for_path(file) == Some(IndexEngine::Latex)
}

fn latex_pools<'a>(units: &LatexUnits, defs: &'a [Sym]) -> HashMap<&'a str, UnitPool<'a>> {
    let mut files: HashMap<&str, Vec<&str>> = HashMap::new();
    for definition in defs
        .iter()
        .filter(|definition| definition.kind == SymKind::Label && is_latex_file(&definition.file))
    {
        files
            .entry(definition.name.as_str())
            .or_default()
            .push(definition.file.as_str());
    }
    files
        .into_iter()
        .map(|(name, files)| (name, units.pool(files)))
        .collect()
}

type LatexPools<'a> = HashMap<&'a str, UnitPool<'a>>;

/// A use that names its file, such as `[text](a.tex#label)`, is already bound.
fn free_latex_refs(uses: &[Sym]) -> impl Iterator<Item = &Sym> {
    uses.iter().filter(|use_| {
        use_.kind == SymKind::Ref
            && is_latex_file(&use_.file)
            && name_target_label(use_).1.is_none()
    })
}

/// Which labels each file's own document cannot see, by file.
fn collect_unreachable_labels(
    units: &LatexUnits,
    pools: &LatexPools<'_>,
    index: &ProjectIndex,
) -> Option<Vec<UnreachableLabels>> {
    let mut by_file: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for use_ in free_latex_refs(&index.uses) {
        let Some(pool) = pools.get(use_.name.as_str()) else {
            continue;
        };
        if units.select(&use_.file, pool, false).0.is_empty() {
            by_file
                .entry(use_.file.as_str())
                .or_default()
                .insert(use_.name.as_str());
        }
    }
    (!by_file.is_empty()).then(|| {
        by_file
            .into_iter()
            .map(|(file, labels)| UnreachableLabels {
                file: file.to_string(),
                labels: labels.into_iter().map(str::to_string).collect(),
            })
            .collect()
    })
}

/// Preflight reports on the document it checks. Another document's labels, and
/// what its references reach, are that document's findings.
fn in_checked_document(units: Option<&LatexUnits>, main_doc: &str, file: &str) -> bool {
    units.is_none_or(|units| {
        units.is_orphan(main_doc) || !is_latex_file(file) || units.shares_scope(main_doc, file)
    })
}

/// The (label, file) pairs some reference really reaches.
fn selected_definitions<'a>(
    units: &LatexUnits,
    pools: &LatexPools<'a>,
    index: &'a ProjectIndex,
    main_doc: &str,
) -> HashSet<(&'a str, &'a str)> {
    let mut selected = HashSet::new();
    let mut seen: HashSet<*const Vec<&str>> = HashSet::new();
    for use_ in index.uses.iter().filter(|use_| use_.kind == SymKind::Ref) {
        if let Some(file) = reference_target_file(use_.target.as_deref()) {
            selected.insert((use_.name.as_str(), file));
            continue;
        }
        let Some(pool) = pools.get(use_.name.as_str()) else {
            continue;
        };
        if !is_latex_file(&use_.file) || !in_checked_document(Some(units), main_doc, &use_.file) {
            continue;
        }
        let items = units.select(&use_.file, pool, false).0;
        // An empty selection is a fresh Rc whose address the next one can reuse.
        if !items.is_empty() && seen.insert(Rc::as_ptr(&items)) {
            for file in items.iter() {
                selected.insert((use_.name.as_str(), *file));
            }
        }
    }
    selected
}

fn collect_label_facts<'a>(
    index: Option<&'a ProjectIndex>,
    latex: Option<(&LatexUnits, &LatexPools<'a>)>,
    main_doc: &str,
) -> (Vec<DuplicateLabel>, Vec<UnreferencedLabel>) {
    let defs: &[Sym] = index.map(|index| index.defs.as_slice()).unwrap_or(&[]);
    let uses: &[Sym] = index.map(|index| index.uses.as_slice()).unwrap_or(&[]);
    let units = latex.map(|(units, _)| units);
    let selected = latex
        .zip(index)
        .map(|((units, pools), index)| selected_definitions(units, pools, index, main_doc));
    let referenced: HashSet<String> = uses
        .iter()
        .filter(|use_| use_.kind == SymKind::Ref)
        .map(|use_| {
            let (scope, file) = name_target_label(use_);
            reference_key(&scope, file.as_deref(), &use_.name)
        })
        .collect();
    let is_referenced = |definition: &Sym| {
        if let Some(selected) = selected
            .as_ref()
            .filter(|_| is_latex_file(&definition.file))
        {
            return selected.contains(&(definition.name.as_str(), definition.file.as_str()));
        }
        let (scope, _) = name_target_label(definition);
        referenced.contains(&reference_key(&scope, None, &definition.name))
            || referenced.contains(&reference_key(
                &scope,
                Some(&definition.file),
                &definition.name,
            ))
    };
    let mut order: Vec<String> = Vec::new();
    let mut label_files: HashMap<String, (String, Vec<String>)> = HashMap::new();
    for definition in defs
        .iter()
        .filter(|definition| definition.kind == SymKind::Label)
    {
        let (scope, _) = name_target_label(definition);
        let key = format!("{scope}\0{}", definition.name);
        let entry = label_files.entry(key.clone()).or_insert_with(|| {
            order.push(key);
            (definition.name.clone(), Vec::new())
        });
        if !entry.1.contains(&definition.file) {
            entry.1.push(definition.file.clone());
        }
    }
    let duplicates = order
        .iter()
        .filter_map(|key| label_files.get(key))
        .filter(|(_, files)| files.len() > 1)
        .flat_map(|(label, files)| {
            let rows = match units.filter(|_| is_latex_file(&files[0])) {
                Some(units) => {
                    let mut rows = units.duplicate_rows(files);
                    rows.retain(|row| {
                        row.iter()
                            .all(|file| in_checked_document(Some(units), main_doc, file))
                    });
                    rows
                }
                None => vec![files.clone()],
            };
            rows.into_iter().map(|files| DuplicateLabel {
                label: label.clone(),
                files,
            })
        })
        .collect();
    let unreferenced = defs
        .iter()
        .filter(|definition| {
            definition.kind == SymKind::Label
                && FLOAT_LABEL.is_match(&definition.name)
                && in_checked_document(units, main_doc, &definition.file)
                && !is_referenced(definition)
        })
        .map(|definition| UnreferencedLabel {
            label: definition.name.clone(),
            file: definition.file.clone(),
        })
        .collect();
    (duplicates, unreferenced)
}

fn unique(values: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = HashSet::new();
    values
        .into_iter()
        .filter(|value| seen.insert(value.clone()))
        .collect()
}

pub fn build_refs_context(input: &ContextInput) -> RefsContext {
    let main_scope = engine_for_path(input.main_doc).map(|_| label_scope(input.main_doc));
    let defs: &[Sym] = input
        .index
        .map(|index| index.defs.as_slice())
        .unwrap_or(&[]);
    let defined_labels: Vec<String> = defs
        .iter()
        .filter(|definition| {
            definition.kind == SymKind::Label
                && main_scope
                    .as_ref()
                    .is_none_or(|scope| name_target_label(definition).0 == *scope)
        })
        .map(|definition| definition.name.clone())
        .collect();
    let bib_keys: Vec<String> = defs
        .iter()
        .filter(|definition| definition.kind == SymKind::Bibentry)
        .map(|definition| definition.name.clone())
        .collect();
    let texts = project_texts(input);
    let project_files: Vec<String> = input.tree_paths.to_vec();
    let known_paths = unique(
        input
            .tree_paths
            .iter()
            .cloned()
            .chain(input.open_texts.keys().cloned()),
    );
    let written: Vec<Written> = latex_texts(&texts)
        .flat_map(|(file, content)| {
            bibliographies_written_in(content)
                .into_iter()
                .map(move |source| (file, source))
        })
        .collect();
    let declared = declared_bibliographies(&texts, &known_paths, &written);
    let unresolved = unresolved_bibliographies_for(&declared);
    let bib_loaded = if declared.is_empty() {
        !bib_keys.is_empty() || known_paths.iter().any(|path| path.ends_with(".bib"))
    } else {
        unresolved.is_empty()
    };
    let units = LatexUnits::build_in(
        texts
            .iter()
            .map(|(path, text)| (path.as_str(), text.as_str())),
        &known_paths,
        input.main_doc,
        input.compile_folder,
    );
    let sources = bibliography_sources(&texts, &declared, &written, |file| {
        in_checked_document(units.as_ref(), input.main_doc, file)
    });
    let (bib_entries, duplicate_dois) = collect_bib_entries(&sources);
    let all_cited_keys = collect_cited_keys(&texts);
    let current_bib_keys = unique(
        bib_keys
            .into_iter()
            .chain(bib_entries.iter().map(|entry| entry.key.clone())),
    );
    let pools = units
        .as_ref()
        .zip(input.index)
        .map(|(units, index)| latex_pools(units, &index.defs));
    let latex = units.as_ref().zip(pools.as_ref());
    let (duplicate_labels, unreferenced_labels) =
        collect_label_facts(input.index, latex, input.main_doc);
    let unreachable_labels = latex
        .zip(input.index)
        .and_then(|((units, pools), index)| collect_unreachable_labels(units, pools, index));
    let bib_key_definitions = collect_bib_key_definitions(&sources);
    let dialect = if declared
        .iter()
        .any(|declaration| declaration.engine == BibliographyEngine::Biblatex)
    {
        BibKeyDialect::Biber
    } else {
        BibKeyDialect::Bibtex
    };
    RefsContext {
        defined_labels,
        bib_keys: current_bib_keys,
        bib_loaded,
        project_files,
        unresolved_bibliographies: Some(unresolved),
        unreachable_labels,
        duplicate_dois,
        bib_entries: Some(bib_entries),
        all_cited_keys: Some(all_cited_keys),
        duplicate_labels: Some(duplicate_labels),
        unreferenced_labels: Some(unreferenced_labels),
        bib_key_definitions: Some(bib_key_definitions),
        bib_key_dialect: Some(dialect),
    }
}

pub fn build_project_context(input: &ContextInput) -> ProjectContext {
    let texts = project_texts(input);
    let by_path: HashMap<&str, &str> = texts
        .iter()
        .map(|(path, text)| (path.as_str(), text.as_str()))
        .collect();
    let paths = unique(
        input
            .tree_paths
            .iter()
            .cloned()
            .chain(texts.iter().map(|(path, _)| path.clone())),
    );
    ProjectContext {
        main_file: input.main_doc.to_string(),
        files: paths
            .into_iter()
            .map(|path| ProjectFile {
                content: by_path.get(path.as_str()).map(|text| text.to_string()),
                path,
                size: None,
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::build_index;

    fn texts(entries: &[(&str, &str)]) -> BTreeMap<String, String> {
        entries
            .iter()
            .map(|(path, text)| (path.to_string(), text.to_string()))
            .collect()
    }

    #[test]
    fn an_unreachable_reference_does_not_hide_the_next_one() {
        let project = texts(&[
            (
                "a.tex",
                "\\documentclass{article}\n\\ref{only:b}\n\\begin{figure}\\label{fig:one}\\end{figure}\n\\ref{fig:one}",
            ),
            ("b.tex", "\\documentclass{article}\n\\label{only:b}"),
        ]);
        let refs = refs_for(&["a.tex", "b.tex"], &project, &BTreeMap::new());
        assert!(!refs
            .unreferenced_labels
            .unwrap()
            .iter()
            .any(|label| label.label == "fig:one"));
    }

    #[test]
    fn reports_label_facts_for_the_main_documents_unit() {
        let project = texts(&[
            (
                "main.tex",
                "\\documentclass{article}\n\\input{shared}\n\\label{sec:shared}",
            ),
            (
                "main_v1.tex",
                "\\documentclass{article}\n\\input{shared}\n\\label{sec:shared}\n\\label{fig:old}\n\\ref{fig:x}",
            ),
            ("shared.tex", "\\label{sec:shared}\\label{fig:x}"),
        ]);
        let refs = refs_for(
            &["main.tex", "main_v1.tex", "shared.tex"],
            &project,
            &BTreeMap::new(),
        );
        let duplicates = refs.duplicate_labels.unwrap();
        assert_eq!(duplicates.len(), 1);
        assert_eq!(duplicates[0].files, ["main.tex", "shared.tex"]);
        let unreferenced = refs.unreferenced_labels.unwrap();
        assert_eq!(unreferenced.len(), 1);
        assert_eq!(unreferenced[0].label, "fig:x");
        assert_eq!(unreferenced[0].file, "shared.tex");
    }

    #[test]
    fn reads_the_entries_a_document_keeps_in_filecontents() {
        let written = "\n\\begin{filecontents}{refs.bib}\n@misc{a,}\n\\end{filecontents}\n";
        let named = format!("\\bibliography{{refs}}{written}");
        let entries = |files: &[(&str, &str)]| -> Vec<String> {
            let tree: Vec<&str> = files.iter().map(|(path, _)| *path).collect();
            let refs = refs_for(&tree, &texts(files), &BTreeMap::new());
            assert_eq!(refs.unresolved_bibliographies, Some(Vec::new()));
            refs.bib_key_definitions
                .unwrap()
                .into_iter()
                .map(|entry| format!("{}:{} {}", entry.file, entry.line, entry.key))
                .collect()
        };
        assert_eq!(entries(&[("main.tex", &named)]), ["main.tex:3 a"]);
        assert_eq!(
            entries(&[("main.tex", &named), ("refs.bib", "@misc{b,}")]),
            ["refs.bib:1 b"]
        );
        assert_eq!(
            entries(&[("main.tex", written), ("extra.bib", "@misc{b,}")]),
            ["extra.bib:1 b", "main.tex:3 a"]
        );
        assert_eq!(
            entries(&[("main.tex", "\\bibliography{refs}"), ("make.tex", written)]),
            ["make.tex:3 a"]
        );
    }

    #[test]
    fn counts_labels_not_rows_in_the_duplicate_title() {
        let project = texts(&[
            (
                "a.tex",
                "\\documentclass{article}\n\\input{a_ch}\n\\label{x}",
            ),
            ("a_ch.tex", "\\label{x}"),
            (
                "b.tex",
                "\\documentclass{article}\n\\input{b_ch}\n\\label{x}",
            ),
            ("b_ch.tex", "\\label{x}"),
        ]);
        let refs = refs_for(
            &["a.tex", "a_ch.tex", "b.tex", "b_ch.tex"],
            &project,
            &BTreeMap::new(),
        );
        assert_eq!(refs.duplicate_labels.unwrap().len(), 2);
    }

    fn refs_for(
        tree: &[&str],
        index_texts: &BTreeMap<String, String>,
        open: &BTreeMap<String, String>,
    ) -> RefsContext {
        let tree: Vec<String> = tree.iter().map(|path| path.to_string()).collect();
        let index = build_index(index_texts);
        build_refs_context(&ContextInput {
            main_doc: "main.tex",
            compile_folder: "",
            tree_paths: &tree,
            index_texts,
            open_texts: open,
            index: Some(&index),
        })
    }

    #[test]
    fn marks_the_bibliography_loaded_only_when_every_declared_file_resolves() {
        let loaded = texts(&[
            ("main.tex", "\\bibliography{refs}"),
            ("refs.bib", "@misc{a,}"),
        ]);
        assert!(refs_for(&["main.tex", "refs.bib"], &loaded, &BTreeMap::new()).bib_loaded);
        let missing = texts(&[("main.tex", "\\bibliography{missing}")]);
        assert!(!refs_for(&["main.tex"], &missing, &BTreeMap::new()).bib_loaded);
        let undeclared = texts(&[("main.tex", "x"), ("refs.bib", "")]);
        assert!(refs_for(&["main.tex", "refs.bib"], &undeclared, &BTreeMap::new()).bib_loaded);
    }

    #[test]
    fn ignores_a_conflict_copy_that_the_document_does_not_load() {
        let project = texts(&[
            ("main.tex", "\\bibliography{refs}"),
            ("refs.bib", "@misc{a,}"),
            ("refs (conflict).bib", "@misc{b,}"),
        ]);
        let refs = refs_for(
            &["main.tex", "refs (conflict).bib", "refs.bib"],
            &project,
            &BTreeMap::new(),
        );
        let keys: Vec<_> = refs
            .bib_key_definitions
            .unwrap()
            .into_iter()
            .map(|definition| definition.key)
            .collect();
        assert_eq!(keys, vec!["a"]);
    }

    #[test]
    fn uses_the_biber_dialect_for_addbibresource() {
        let project = texts(&[("main.tex", "\\addbibresource{refs.bib}"), ("refs.bib", "")]);
        let refs = refs_for(&["main.tex", "refs.bib"], &project, &BTreeMap::new());
        assert_eq!(refs.bib_key_dialect, Some(BibKeyDialect::Biber));
    }

    #[test]
    fn counts_an_unsaved_editor_buffer_as_a_known_path() {
        let project = texts(&[("main.tex", "\\bibliography{new}")]);
        let open = texts(&[("new.bib", "@misc{n,}")]);
        let refs = refs_for(&["main.tex"], &project, &open);
        assert!(refs.bib_loaded);
        assert!(refs.bib_keys.contains(&"n".to_string()));
    }

    #[test]
    fn unreferenced_float_labels_respect_engine_scopes() {
        let project = texts(&[
            ("main.tex", "\\label{fig:a}\\label{fig:b}\\ref{fig:a}"),
            ("other.typ", "<fig:b>"),
        ]);
        let refs = refs_for(&["main.tex", "other.typ"], &project, &BTreeMap::new());
        let labels: Vec<_> = refs
            .unreferenced_labels
            .unwrap()
            .into_iter()
            .map(|label| (label.label, label.file))
            .collect();
        assert_eq!(
            labels,
            vec![
                ("fig:b".to_string(), "main.tex".to_string()),
                ("fig:b".to_string(), "other.typ".to_string())
            ]
        );
        assert_eq!(refs.defined_labels, vec!["fig:a", "fig:b"]);
    }
}
