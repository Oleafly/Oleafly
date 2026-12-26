use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const WOVEN_DIR: &str = "woven";
pub const WOVEN_TEX: &str = "oleafly-woven.tex";
const RESULT_NOT_SHOWN: &str = "??";
const KNITR_ERROR: &str = "\\color{errorcolor}{";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Weaver {
    Knitr,
    Julia,
}

impl Weaver {
    pub fn of(path: &str) -> Option<Self> {
        let extension = Path::new(path).extension()?.to_str()?;
        if extension.eq_ignore_ascii_case("rnw") {
            Some(Self::Knitr)
        } else if extension.eq_ignore_ascii_case("jnw") {
            Some(Self::Julia)
        } else {
            None
        }
    }

    pub const fn script_name(self) -> &'static str {
        match self {
            Self::Knitr => "weave.R",
            Self::Julia => "weave.jl",
        }
    }

    pub const fn script(self) -> &'static str {
        match self {
            Self::Knitr => include_str!("../resources/weave.R"),
            Self::Julia => include_str!("../resources/weave.jl"),
        }
    }
}

pub fn is_woven_source(path: &str) -> bool {
    Weaver::of(path).is_some()
}

pub fn woven_dir(out_dir: &Path) -> PathBuf {
    out_dir.join(WOVEN_DIR)
}

pub fn woven_tex(out_dir: &Path) -> PathBuf {
    woven_dir(out_dir).join(WOVEN_TEX)
}

pub fn chunk_options(line: &str) -> Option<&str> {
    let options = line.trim_start().strip_prefix("<<")?;
    let end = options.rfind(">>=")?;
    Some(&options[..end])
}

pub fn ends_chunk(line: &str) -> bool {
    line.trim_start()
        .strip_prefix('@')
        .map(str::trim)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('%'))
}

fn option_is_off(options: &str, name: &str) -> bool {
    options.split(',').any(|option| {
        option.split_once('=').is_some_and(|(key, value)| {
            key.trim() == name && matches!(value.trim(), "FALSE" | "F" | "false")
        })
    })
}

fn echo_is_off_by_default(source: &str) -> bool {
    source.split("opts_chunk$set(").skip(1).any(|call| {
        let call = call.split(')').next().unwrap_or_default();
        option_is_off(&call.replace('\n', " "), "echo")
    }) || source
        .split("\\SweaveOpts{")
        .skip(1)
        .any(|call| option_is_off(call.split('}').next().unwrap_or_default(), "echo"))
}

fn group_end(text: &str) -> Option<usize> {
    let mut depth = 0usize;
    for (index, character) in text.char_indices() {
        match character {
            '{' => depth += 1,
            '}' => {
                depth = depth.checked_sub(1)?;
                if depth == 0 {
                    return Some(index + 1);
                }
            }
            _ => {}
        }
    }
    None
}

fn without_results(line: &str) -> String {
    let mut shown = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(at) = rest.find("\\S") {
        let command = &rest[at..];
        let replacement = [
            ("\\Sexpr", RESULT_NOT_SHOWN),
            ("\\SweaveOpts", ""),
            ("\\SweaveInput", ""),
        ]
        .into_iter()
        .find_map(|(name, shown)| {
            let arguments = command.strip_prefix(name)?;
            arguments
                .starts_with('{')
                .then(|| group_end(arguments))
                .flatten()
                .map(|end| (shown, name.len() + end))
        });
        match replacement {
            Some((text, length)) => {
                shown.push_str(&rest[..at]);
                shown.push_str(text);
                rest = &command[length..];
            }
            None => {
                shown.push_str(&rest[..at + 2]);
                rest = &command[2..];
            }
        }
    }
    shown.push_str(rest);
    shown
}

/// The document with its code shown and not run. Every line keeps its number.
pub fn without_running(source: &str) -> String {
    let echo_off = echo_is_off_by_default(source);
    let mut out = String::with_capacity(source.len());
    let mut in_document = false;
    let mut chunk: Option<bool> = None;
    for line in source.lines() {
        match chunk {
            Some(shown) if ends_chunk(line) => {
                out.push_str(if shown { "\\end{verbatim}" } else { "%" });
                chunk = None;
            }
            Some(true) => out.push_str(&line.replace("\\end{verbatim}", "\\end {verbatim}")),
            Some(false) => out.push('%'),
            None => match chunk_options(line) {
                Some(options) => {
                    let hidden = option_is_off(options, "include")
                        || option_is_off(options, "echo")
                        || (echo_off && !options.contains("echo"));
                    let shown = in_document && !hidden;
                    out.push_str(if shown { "\\begin{verbatim}" } else { "%" });
                    chunk = Some(shown);
                }
                None => {
                    in_document |= line.contains("\\begin{document}");
                    out.push_str(&without_results(line));
                }
            },
        }
        out.push('\n');
    }
    if chunk == Some(true) {
        out.push_str("\\end{verbatim}\n");
    }
    out
}

pub fn has_code(source: &str) -> bool {
    source.contains("\\Sexpr{") || source.lines().any(|line| chunk_options(line).is_some())
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LineMap(Vec<u32>);

impl LineMap {
    pub fn same(lines: usize) -> Self {
        Self((1..=u32::try_from(lines).unwrap_or(u32::MAX)).collect())
    }

    pub fn between(source: &str, woven: &str) -> Self {
        let source: Vec<&str> = source.lines().map(str::trim_end).collect();
        let woven: Vec<&str> = woven.lines().map(str::trim_end).collect();
        let mut map = vec![0usize; woven.len()];
        let mut from = (None, None);
        for anchor in anchors(&source, &woven)
            .into_iter()
            .map(|(line, at)| (Some(line), Some(at)))
            .chain([(None, None)])
        {
            fill_between(&source, &woven, &mut map, from, anchor);
            if let (Some(line), Some(at)) = anchor {
                map[at] = line;
            }
            from = anchor;
        }
        Self(
            map.into_iter()
                .map(|line| u32::try_from(line + 1).unwrap_or(u32::MAX))
                .collect(),
        )
    }

    pub fn source_line(&self, woven: u32) -> u32 {
        let index = usize::try_from(woven).unwrap_or(usize::MAX).max(1) - 1;
        self.0
            .get(index)
            .or_else(|| self.0.last())
            .copied()
            .unwrap_or(woven)
    }
}

fn anchors(source: &[&str], woven: &[&str]) -> Vec<(usize, usize)> {
    #[derive(Default)]
    struct Seen {
        source: Option<usize>,
        woven: Option<usize>,
        repeated: bool,
    }
    let mut lines: HashMap<&str, Seen> = HashMap::new();
    let mut in_chunk = false;
    for (index, line) in source.iter().enumerate() {
        if in_chunk {
            in_chunk = !ends_chunk(line);
            continue;
        }
        if chunk_options(line).is_some() {
            in_chunk = true;
            continue;
        }
        if line.trim().is_empty() {
            continue;
        }
        let seen = lines.entry(line).or_default();
        seen.repeated |= seen.source.replace(index).is_some();
    }
    for (index, line) in woven.iter().enumerate() {
        if let Some(seen) = lines.get_mut(line) {
            seen.repeated |= seen.woven.replace(index).is_some();
        }
    }
    let mut pairs: Vec<(usize, usize)> = lines
        .into_values()
        .filter(|seen| !seen.repeated)
        .filter_map(|seen| Some((seen.source?, seen.woven?)))
        .collect();
    pairs.sort_unstable_by_key(|(_, at)| *at);
    longest_rising(&pairs)
}

fn longest_rising(pairs: &[(usize, usize)]) -> Vec<(usize, usize)> {
    let mut ends: Vec<usize> = Vec::new();
    let mut before: Vec<Option<usize>> = vec![None; pairs.len()];
    for (index, (line, _)) in pairs.iter().enumerate() {
        let at = ends.partition_point(|end| pairs[*end].0 < *line);
        before[index] = at.checked_sub(1).map(|previous| ends[previous]);
        if at == ends.len() {
            ends.push(index);
        } else {
            ends[at] = index;
        }
    }
    let mut rising = Vec::with_capacity(ends.len());
    let mut current = ends.last().copied();
    while let Some(index) = current {
        rising.push(pairs[index]);
        current = before[index];
    }
    rising.reverse();
    rising
}

type Anchor = (Option<usize>, Option<usize>);

fn came_from(source: &str, woven: &str) -> bool {
    if source == woven {
        return true;
    }
    let Some(first) = source.find("\\Sexpr{") else {
        return false;
    };
    let Some(mut rest) = woven.strip_prefix(&source[..first]) else {
        return false;
    };
    let mut after = &source[first..];
    while let Some(end) = after.strip_prefix("\\Sexpr").and_then(group_end) {
        let text = &after["\\Sexpr".len() + end..];
        let next = text.find("\\Sexpr{").unwrap_or(text.len());
        if next == text.len() {
            return rest.ends_with(text);
        }
        let Some(at) = rest.find(&text[..next]) else {
            return false;
        };
        rest = &rest[at + next..];
        after = &text[next..];
    }
    false
}

fn fill_between(source: &[&str], woven: &[&str], map: &mut [usize], from: Anchor, to: Anchor) {
    let mut line = from.0.map_or(0, |line| line + 1);
    let mut at = from.1.map_or(0, |at| at + 1);
    let mut last_line = to.0.unwrap_or(source.len());
    let mut last_at = to.1.unwrap_or(woven.len());
    while at < last_at && line < last_line && came_from(source[last_line - 1], woven[last_at - 1]) {
        last_at -= 1;
        last_line -= 1;
        map[last_at] = last_line;
    }
    while at < last_at {
        while at < last_at && line < last_line && came_from(source[line], woven[at]) {
            map[at] = line;
            at += 1;
            line += 1;
        }
        if at == last_at {
            return;
        }
        let Some(chunk) = (line..last_line).find(|index| chunk_options(source[*index]).is_some())
        else {
            break;
        };
        let after = (chunk + 1..last_line)
            .find(|index| ends_chunk(source[*index]))
            .map_or(last_line, |end| end + 1);
        let next = next_text(source, after..last_line).and_then(|index| {
            let found = (at..last_at).find(|place| came_from(source[index], woven[*place]))?;
            Some((index, found))
        });
        let (stop, resume) = next.map_or((last_at, last_line), |(index, found)| (found, index));
        fill_chunks(source, woven, map, chunk..resume, at..stop);
        at = stop;
        line = resume;
    }
    if at == last_at {
        return;
    }
    let same = last_line - line == last_at - at;
    let nearest = if line < last_line {
        line
    } else {
        line.saturating_sub(1)
    };
    for (offset, slot) in map[at..last_at].iter_mut().enumerate() {
        *slot = if same { line + offset } else { nearest };
    }
}

fn next_text(source: &[&str], lines: std::ops::Range<usize>) -> Option<usize> {
    let mut in_chunk = false;
    for index in lines {
        if in_chunk {
            in_chunk = !ends_chunk(source[index]);
        } else if chunk_options(source[index]).is_some() {
            in_chunk = true;
        } else if !source[index].trim().is_empty() {
            return Some(index);
        }
    }
    None
}

fn fill_chunks(
    source: &[&str],
    woven: &[&str],
    map: &mut [usize],
    lines: std::ops::Range<usize>,
    places: std::ops::Range<usize>,
) {
    let chunks: Vec<usize> = lines
        .filter(|index| chunk_options(source[*index]).is_some())
        .collect();
    let mut opened = 0usize;
    for index in places {
        if woven[index].contains("\\begin{knitrout}") {
            opened += 1;
        }
        let chunk = opened.saturating_sub(1).min(chunks.len().saturating_sub(1));
        map[index] = chunks.get(chunk).copied().unwrap_or(0);
    }
}

/// Points SyncTeX records of the generated file at the lines they came from.
pub fn with_source_lines(synctex: &str, source: &str, map: &LineMap) -> Option<String> {
    let mut tag: Option<&str> = None;
    let mut out = String::with_capacity(synctex.len());
    for line in synctex.split_inclusive('\n') {
        if let Some((found, path)) = line
            .strip_prefix("Input:")
            .and_then(|rest| rest.split_once(':'))
        {
            let name = path.trim_end().rsplit(['/', '\\']).next();
            if name == Some(WOVEN_TEX) {
                tag = Some(found);
                out.push_str("Input:");
                out.push_str(found);
                out.push(':');
                out.push_str(source);
                out.push_str(&path[path.trim_end().len()..]);
                continue;
            }
        }
        match tag.and_then(|tag| moved_record(line, tag, map)) {
            Some(moved) => out.push_str(&moved),
            None => out.push_str(line),
        }
    }
    tag.map(|_| out)
}

fn moved_record(line: &str, tag: &str, map: &LineMap) -> Option<String> {
    let kind = line.chars().next()?;
    if !"[(hvxkg$rf".contains(kind) {
        return None;
    }
    let rest = line[1..].strip_prefix(tag)?.strip_prefix(',')?;
    let digits = rest
        .find(|character: char| !character.is_ascii_digit())
        .unwrap_or(rest.len());
    let number: u32 = rest[..digits].parse().ok()?;
    Some(format!(
        "{kind}{tag},{}{}",
        map.source_line(number),
        &rest[digits..]
    ))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CodeFailure {
    pub message: String,
    pub file: Option<String>,
    pub line: Option<u32>,
}

pub fn code_failure(log: &str) -> Option<CodeFailure> {
    let lines: Vec<&str> = log.lines().map(str::trim_end).collect();
    let start = lines
        .iter()
        .rposition(|line| line.starts_with("Error") || line.starts_with("ERROR:"))?;
    let mut message = String::new();
    for line in lines[start..].iter().take(6) {
        let text = line.trim();
        let ended = text.is_empty()
            || [
                "Calls:",
                "Execution halted",
                "Backtrace:",
                "Stacktrace:",
                "In addition:",
            ]
            .iter()
            .any(|end| text.starts_with(end));
        if ended {
            break;
        }
        if !message.is_empty() {
            message.push(' ');
        }
        message.push_str(text.trim_start_matches("! "));
    }
    let (file, line) = lines
        .iter()
        .rev()
        .find_map(|line| stopped_at(line))
        .unwrap_or_default();
    Some(CodeFailure {
        message,
        file,
        line,
    })
}

fn stopped_at(line: &str) -> Option<(Option<String>, Option<u32>)> {
    let place = line.split_once("Quitting from ")?.1.trim();
    let leading = |text: &str| -> Option<u32> {
        let digits = text
            .find(|character: char| !character.is_ascii_digit())
            .unwrap_or(text.len());
        text[..digits].parse().ok()
    };
    if let Some(rest) = place
        .strip_prefix("lines ")
        .or_else(|| place.strip_prefix("line "))
    {
        let file = rest
            .rsplit_once('(')
            .and_then(|(_, file)| file.split_once(')'))
            .map(|(file, _)| file.to_owned());
        return Some((file, leading(rest)));
    }
    let place = place.split(" [").next().unwrap_or(place).trim();
    let (file, lines) = place.rsplit_once(':')?;
    Some((Some(file.to_owned()), leading(lines)))
}

/// Code that failed while the document went on: knitr prints the error into the page.
pub fn printed_errors(woven: &str) -> Vec<(u32, String)> {
    woven
        .lines()
        .enumerate()
        .filter_map(|(index, line)| {
            let (_, text) = line.split_once(KNITR_ERROR)?;
            let text = text
                .trim_end()
                .trim_end_matches('}')
                .trim_start_matches("\\#")
                .trim_start_matches('#')
                .trim();
            let text = text
                .replace("\\#", "#")
                .replace("\\_", "_")
                .replace("{}", "");
            let text = text.trim_start_matches(['#', '!', ' ']).to_owned();
            Some((u32::try_from(index + 1).ok()?, text)).filter(|(_, text)| !text.is_empty())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOURCE: &str = "\\documentclass{article}
<<setup, include=FALSE>>=
library(knitr)
opts_chunk$set(fig.width = 4)
@
\\begin{document}
\\section{Results}
The mean is \\Sexpr{mean(x$a)} over \\Sexpr{nrow(x)} rows.

<<numbers>>=
x <- data.frame(a = 1:3)
summary(x$a)
@

Between the chunks.

<<plot, echo=FALSE, fig.cap=\"A plot\">>=
plot(x$a)
@
% the end
\\end{document}
";

    const WOVEN: &str = "\\documentclass{article}\\usepackage[]{graphicx}
% maxwidth is the original width
\\makeatletter
\\newenvironment{knitrout}{}{}
\\makeatother

\\begin{document}
\\section{Results}
The mean is 2 over 3 rows.

\\begin{knitrout}
\\definecolor{shadecolor}{rgb}{0.969, 0.969, 0.969}\\color{fgcolor}\\begin{kframe}
\\begin{alltt}
\\hldef{x} \\hlkwb{<-} \\hlkwd{data.frame}
\\end{alltt}
\\end{kframe}
\\end{knitrout}

Between the chunks.

\\begin{knitrout}
\\includegraphics[width=\\maxwidth]{figure/plot-1}
\\end{knitrout}
% the end
\\end{document}
";

    fn line_of(text: &str, part: &str) -> u32 {
        u32::try_from(text.lines().position(|line| line.contains(part)).unwrap() + 1).unwrap()
    }

    #[test]
    fn the_extension_names_the_program() {
        assert_eq!(Weaver::of("paper.Rnw"), Some(Weaver::Knitr));
        assert_eq!(Weaver::of("a/b.rnw"), Some(Weaver::Knitr));
        assert_eq!(Weaver::of("paper.jnw"), Some(Weaver::Julia));
        assert_eq!(Weaver::of("paper.tex"), None);
        assert_eq!(Weaver::of("rnw"), None);
    }

    #[test]
    fn chunks_open_and_close_the_way_knitr_reads_them() {
        assert_eq!(chunk_options("<<>>="), Some(""));
        assert_eq!(chunk_options("  <<a, b=1>>="), Some("a, b=1"));
        assert_eq!(chunk_options("<<again>>"), None);
        assert_eq!(chunk_options("x <<a>>="), None);
        assert!(ends_chunk("@"));
        assert!(ends_chunk("  @  % done"));
        assert!(!ends_chunk("@field"));
        assert!(!ends_chunk("x@y"));
    }

    #[test]
    fn code_that_is_off_is_shown_without_its_results() {
        let shown = without_running(SOURCE);
        let lines: Vec<&str> = shown.lines().collect();
        assert_eq!(lines.len(), SOURCE.lines().count());
        assert_eq!(&lines[1..5], ["%", "%", "%", "%"]);
        assert_eq!(lines[7], "The mean is ?? over ?? rows.");
        assert_eq!(lines[9], "\\begin{verbatim}");
        assert_eq!(lines[10], "x <- data.frame(a = 1:3)");
        assert_eq!(lines[12], "\\end{verbatim}");
        assert_eq!(&lines[16..19], ["%", "%", "%"]);
        assert_eq!(lines[20], "\\end{document}");
    }

    #[test]
    fn a_document_that_hides_its_code_keeps_it_hidden() {
        let source = "\\SweaveOpts{concordance=TRUE, echo=FALSE}\n\\begin{document}\n<<a>>=\n1\n@\n<<b, echo=TRUE>>=\n2\n@\n\\end{document}\n";
        let shown = without_running(source);
        assert_eq!(
            shown,
            "\n\\begin{document}\n%\n%\n%\n\\begin{verbatim}\n2\n\\end{verbatim}\n\\end{document}\n"
        );
    }

    #[test]
    fn results_with_braces_and_an_open_chunk_are_handled() {
        assert_eq!(without_results("\\Sexpr{f({1})}, \\S 2"), "??, \\S 2");
        assert_eq!(without_results("\\Sexpr{open"), "\\Sexpr{open");
        assert_eq!(without_results("ação \\Sexpr{x} é"), "ação ?? é");
        assert_eq!(
            without_running("\\begin{document}\n<<a>>=\n1"),
            "\\begin{document}\n\\begin{verbatim}\n1\n\\end{verbatim}\n"
        );
    }

    #[test]
    fn woven_lines_find_the_line_they_came_from() {
        let map = LineMap::between(SOURCE, WOVEN);
        for part in [
            "\\section",
            "Between the chunks",
            "% the end",
            "\\end{document}",
        ] {
            assert_eq!(
                map.source_line(line_of(WOVEN, part)),
                line_of(SOURCE, part),
                "{part}"
            );
        }
        assert_eq!(
            map.source_line(line_of(WOVEN, "The mean")),
            line_of(SOURCE, "The mean")
        );
        assert_eq!(
            map.source_line(line_of(WOVEN, "\\hldef")),
            line_of(SOURCE, "<<numbers")
        );
        assert_eq!(
            map.source_line(line_of(WOVEN, "\\includegraphics")),
            line_of(SOURCE, "<<plot")
        );
        assert!(map.source_line(line_of(WOVEN, "maxwidth is")) <= 6);
        assert_eq!(
            map.source_line(line_of(WOVEN, "\\begin{document}")),
            line_of(SOURCE, "\\begin{document}")
        );
        assert_eq!(map.source_line(4000), line_of(SOURCE, "\\end{document}"));
    }

    #[test]
    fn a_line_with_results_is_recognised_by_its_text() {
        let line = "a \\Sexpr{f({1})} b \\Sexpr{x} c";
        assert!(came_from(line, "a 1 b 2 c"));
        assert!(!came_from(line, "a 1 2 c"));
        assert!(!came_from(line, "a 1 b 2 d"));
        assert!(came_from("\\Sexpr{x}", "anything"));
        assert!(!came_from("\\Sexpr{x", "anything"));
        assert!(!came_from("plain", "other"));
    }

    #[test]
    fn chunks_in_a_row_and_repeated_lines_keep_their_order() {
        let source = "x\n<<a>>=\n1\n@\n<<b>>=\n2\n@\nsame\n<<c>>=\n3\n@\nsame\ny\n";
        let woven = "x\n\\begin{knitrout}\n1\n\\end{knitrout}\n\\begin{knitrout}\n2\n\\end{knitrout}\nsame\n\\begin{knitrout}\n3\n\\end{knitrout}\nsame\ny\n";
        let map = LineMap::between(source, woven);
        let lines: Vec<u32> = (1..=13).map(|line| map.source_line(line)).collect();
        assert_eq!(lines, [1, 2, 2, 2, 5, 5, 5, 8, 9, 9, 9, 12, 13]);
    }

    #[test]
    fn the_same_text_maps_every_line_to_itself() {
        assert_eq!(
            LineMap::between(SOURCE, SOURCE),
            LineMap::same(SOURCE.lines().count())
        );
        assert_eq!(LineMap::between("", "a\nb").source_line(2), 1);
        assert_eq!(LineMap::between("a\n", "").source_line(3), 3);
    }

    #[test]
    fn synctex_records_of_the_woven_file_move_to_the_source() {
        let map = LineMap::between(SOURCE, WOVEN);
        let woven = line_of(WOVEN, "Between the chunks");
        let source = line_of(SOURCE, "Between the chunks");
        let synctex = format!(
            "SyncTeX Version:1\nInput:1:/b/_oleafly_entry.tex\nInput:2:/b/woven/{WOVEN_TEX}\nContent:\n{{1\n[1,4:0,0:9,9,9\n(2,{woven}:1,2:3,4,5\nx2,{woven}:7,8\n)\n]\n}}1\n"
        );
        let moved = with_source_lines(&synctex, "/p/paper.Rnw", &map).unwrap();
        assert!(moved.contains("Input:2:/p/paper.Rnw\n"), "{moved}");
        assert!(moved.contains(&format!("(2,{source}:1,2:3,4,5\n")));
        assert!(moved.contains(&format!("x2,{source}:7,8\n")));
        assert!(moved.contains("[1,4:0,0:9,9,9\n"));
        assert_eq!(with_source_lines(&moved, "/p/paper.Rnw", &map), None);
    }

    #[test]
    fn a_failed_run_names_the_error_and_its_place() {
        let old = "processing file: a.Rnw\nQuitting from lines 12-14 (a.Rnw) \nError in eval(expr, envir, enclos) : object 'y' not found\nCalls: knit -> process_file\nExecution halted\n";
        assert_eq!(
            code_failure(old).unwrap(),
            CodeFailure {
                message: "Error in eval(expr, envir, enclos) : object 'y' not found".into(),
                file: Some("a.Rnw".into()),
                line: Some(12),
            }
        );
        let new = "Error in `library()`:\n! there is no package called 'zoo'\nBacktrace:\n 1. base::library(zoo)\n\nQuitting from C:/p/a.Rnw:3-4 [setup]\nExecution halted\n";
        assert_eq!(
            code_failure(new).unwrap(),
            CodeFailure {
                message: "Error in `library()`: there is no package called 'zoo'".into(),
                file: Some("C:/p/a.Rnw".into()),
                line: Some(3),
            }
        );
        assert_eq!(code_failure("all good"), None);
    }

    #[test]
    fn errors_printed_into_the_page_are_found() {
        let woven = "text\n{\\ttfamily\\noindent\\bfseries\\color{errorcolor}{\\#\\# Error: object 'x\\_1' not found}}\\end{kframe}\n";
        let printed = printed_errors(woven);
        assert_eq!(printed.len(), 1);
        assert_eq!(printed[0].0, 2);
        assert!(
            printed[0].1.starts_with("Error: object 'x_1' not found"),
            "{printed:?}"
        );
    }

    #[test]
    fn code_is_found_in_chunks_and_in_the_text() {
        assert!(has_code("a\n<<>>=\n1\n@\n"));
        assert!(has_code("about \\Sexpr{1} of"));
        assert!(!has_code("plain text << not >> code"));
    }
}
