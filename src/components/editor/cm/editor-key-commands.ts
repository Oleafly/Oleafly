import {
  blockComment,
  blockUncomment,
  deleteToLineEnd,
  isolateHistory,
  lineComment,
  lineUncomment,
  selectLine,
} from "@codemirror/commands";
import { findNext, findPrevious } from "@codemirror/search";
import { EditorSelection, type EditorState, type SelectionRange } from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";
import {
  closeEnvironmentAtCursor,
  escapeSnippetText,
  insertSnippetTemplate,
  openReplacePanel,
  surroundSelectionWithEnvironment,
  typstContextAt,
} from "@oleafly/editor";
import { goToNextProblem, goToPreviousProblem, toggleTabFocus } from "@/components/editor/cm/editor-a11y";
import { toggleInlineEdit } from "@/components/editor/cm/inline-ai/openSession";
import { insertEquation } from "@/components/editor/latex-commands";
import { formatMarkdown } from "@/components/editor/markdown-keymap";
import type { MarkdownTarget } from "@/components/editor/markdown-model";
import { insertTypstFraction, insertTypstNumberedEquation } from "@/components/editor/typst-commands";
import { type SourceLanguage, sourceLanguageForPath } from "@/lib/document-engine";
import type { AppEditorKeyId } from "@/store/editor-keymap";
import { useFilesStore } from "@/store/files";

type Wrapped = readonly [before: string, after: string];

// A read-only file keeps the key too, so nothing else answers it.
function onceEditable(run: (view: EditorView) => unknown): Command {
  return (view) => {
    if (!view.state.readOnly) void run(view);
    return true;
  };
}

function edit(rangeEdit: (state: EditorState, range: SelectionRange) => Wrapped): Command {
  return onceEditable((view) => {
    const { state } = view;
    const spec = state.changeByRange((range) => {
      const [before, after] = rangeEdit(state, range);
      const start = range.from + before.length;
      return {
        changes: [
          { from: range.from, insert: before },
          { from: range.to, insert: after },
        ],
        range: EditorSelection.range(start, start + range.to - range.from),
      };
    });
    view.dispatch(state.update(spec, {
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
      userEvent: "input",
    }));
  });
}

function wrap(before: string, after = ""): Command {
  return edit(() => [before, after]);
}

function lineBreak(mark: string): Command {
  return edit((state, range) => {
    const indent = /^\s*/u.exec(state.doc.lineAt(range.from).text)?.[0] ?? "";
    return [`${mark}\n${indent}`, ""];
  });
}

function typstMathOrText(math: Wrapped, text: Wrapped): Command {
  return edit((state, range) => (typstContextAt(state, range.from) === "math" ? math : text));
}

// Tab moves from the numerator to the denominator. A selection becomes the
// numerator, and the cursor waits in the denominator.
function latexFraction(command: "frac" | "dfrac"): Command {
  return onceEditable((view) => {
    const { from, to } = view.state.selection.main;
    const numerator = from === to ? `\${numerator}` : escapeSnippetText(view.state.sliceDoc(from, to));
    insertSnippetTemplate(view, `\\${command}{${numerator}}{\${denominator}}`, from, to);
  });
}

function markdown(act: (target: MarkdownTarget) => void): Command {
  return (view) => {
    formatMarkdown(view, act);
    return true;
  };
}

const LATEX_CLASS_FILE = /\.(?:sty|cls)$/iu;

function language(): SourceLanguage | null {
  const path = useFilesStore.getState().activePath;
  return path && LATEX_CLASS_FILE.test(path) ? "latex" : sourceLanguageForPath(path);
}

// Each format spells the same thing its own way. One without a spelling for
// it lets the key go on to whatever else is bound to it.
function writes(commands: Readonly<Partial<Record<SourceLanguage, Command>>>): Command {
  return (view) => {
    const current = language();
    return (current && commands[current]?.(view)) || false;
  };
}

function keepsKey(command: Command): Command {
  return (view) => command(view) || true;
}

function latexAndMarkdown(command: Command): Readonly<Partial<Record<SourceLanguage, Command>>> {
  return { latex: command, markdown: command };
}

export const EDITOR_KEY_COMMANDS: Readonly<Record<AppEditorKeyId, Command>> = {
  commentLine: (view) => lineComment(view) || blockComment(view),
  uncommentLine: (view) => lineUncomment(view) || blockUncomment(view),
  selectLine,
  deleteToLineEnd,
  findNext,
  findPrevious,
  replace: openReplacePanel,
  nextProblem: keepsKey(goToNextProblem),
  previousProblem: keepsKey(goToPreviousProblem),
  askAi: (view) => {
    toggleInlineEdit(view);
    return true;
  },
  toggleTabFocus,
  emphasis: writes({
    latex: wrap(String.raw`\emph{`, "}"),
    typst: wrap("_", "_"),
    markdown: markdown((target) => target.italic()),
  }),
  underline: writes({
    latex: wrap(String.raw`\underline{`, "}"),
    typst: wrap("#underline[", "]"),
    markdown: markdown((target) => target.underline()),
  }),
  slanted: writes({ latex: wrap(String.raw`\textsl{`, "}") }),
  typewriter: writes({
    latex: wrap(String.raw`\texttt{`, "}"),
    typst: wrap("`", "`"),
    markdown: markdown((target) => target.code()),
  }),
  smallCaps: writes({
    latex: wrap(String.raw`\textsc{`, "}"),
    typst: wrap("#smallcaps[", "]"),
    markdown: wrap("[", "]{.smallcaps}"),
  }),
  sansSerif: writes({ latex: wrap(String.raw`\textsf{`, "}") }),
  inlineMath: writes({ latex: wrap("$", "$"), typst: wrap("$", "$"), markdown: wrap("$", "$") }),
  displayMath: writes({
    latex: wrap(String.raw`\[ `, String.raw` \]`),
    typst: wrap("$ ", " $"),
    markdown: wrap("$$\n", "\n$$"),
  }),
  equation: writes({
    ...latexAndMarkdown(onceEditable(() => insertEquation())),
    typst: onceEditable(() => insertTypstNumberedEquation()),
  }),
  subscript: writes({
    latex: wrap("_{", "}"),
    typst: typstMathOrText(["_(", ")"], ["#sub[", "]"]),
    markdown: markdown((target) => target.subscript()),
  }),
  superscript: writes({
    latex: wrap("^{", "}"),
    typst: typstMathOrText(["^(", ")"], ["#super[", "]"]),
    markdown: markdown((target) => target.superscript()),
  }),
  fraction: writes({ ...latexAndMarkdown(latexFraction("frac")), typst: onceEditable(() => insertTypstFraction()) }),
  displayFraction: writes({ ...latexAndMarkdown(latexFraction("dfrac")), typst: onceEditable(() => insertTypstFraction()) }),
  squareRoot: writes({
    ...latexAndMarkdown(wrap(String.raw`\sqrt{`, "}")),
    typst: typstMathOrText(["sqrt(", ")"], ["$sqrt(", ")$"]),
  }),
  leftDelimiter: writes(latexAndMarkdown(wrap(String.raw`\left `))),
  rightDelimiter: writes(latexAndMarkdown(wrap(String.raw`\right `))),
  insertEnvironment: surroundSelectionWithEnvironment,
  closeEnvironment: (view) => {
    const spec = closeEnvironmentAtCursor(view.state);
    if (!spec) return false;
    view.dispatch(spec);
    return true;
  },
  listItem: writes({
    latex: wrap(String.raw`\item `),
    typst: wrap("- "),
    markdown: markdown((target) => target.bullet()),
  }),
  lineBreak: writes({
    latex: lineBreak(String.raw`\\`),
    typst: lineBreak(" \\"),
    markdown: lineBreak("\\"),
  }),
};
