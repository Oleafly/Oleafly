import { autocompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { type EditorState, RangeSetBuilder } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, lineNumbers, placeholder, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { type ActionLanguage, APP_COMMANDS, convertLegacy, fromRecipe, looksLegacy, RECIPE_OUTPUT_WORDS, type RecipeLookup, type RecipeNames, type RecipeProblem, type Step, toRecipe } from "@oleafly/actions";
import type { SnippetLanguage } from "@oleafly/snippets";
import { TriangleAlert, WandSparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { editorTheme } from "@/components/editor/cm/theme";
import { Button } from "@/components/ui/button";
import { sameHome, useActionStore } from "@/features/actions/store";
import { appCommandLabel } from "@/features/actions/step-text";
import { snippetFits, snippetName } from "@/features/snippets/records";
import { useSnippetStore } from "@/features/snippets/store";
import { i18n } from "@/i18n";
import { InsertMenu, templateChips, variableCompletions } from "./CommandField";

const mark = (name: string) => Decoration.mark({ class: name });
const COMMENT = mark("text-muted-foreground italic");
const KEYWORD = mark("text-primary font-medium");
const TARGET = mark("text-violet-700 dark:text-violet-300");
const QUIET = mark("text-muted-foreground");
const PROGRAM = mark("font-medium");

/** Where the words about input, output and waiting begin at the end of a line. */
function tailStart(text: string): number {
  let rest = text.trimEnd();
  for (const part of [/\s&$/u, /\s>\s[^\s<>|&]+$/u, /\s<\s(?:selection|file)$/u]) rest = rest.slice(0, part.exec(rest)?.index);
  return rest.length;
}

function paint(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  let fence: string | null = null;
  for (let number = 1; number <= state.doc.lines; number += 1) {
    const { from, to, text } = state.doc.line(number);
    const marks = /^(?:in \w+:\s+)?(?:-\s*)?(`{3,})/u.exec(text.trimStart())?.[1];
    if (marks && (fence === null || text.trim() === fence)) {
      builder.add(from, to, QUIET);
      fence = fence === null ? marks : null;
      continue;
    }
    if (fence !== null || !text.trim()) continue;
    if (/^\s*#/u.test(text)) {
      builder.add(from, to, COMMENT);
      continue;
    }
    let at = 0;
    for (const prefix of [/^\s*if\s+\S+:\s+/u, /^\s*in\s+(?:build|file):\s+/u]) {
      const length = prefix.exec(text.slice(at))?.[0].length ?? 0;
      if (length > 0) builder.add(from + at, from + at + length, KEYWORD);
      at += length;
    }
    at = text.length - text.slice(at).trimStart().length;
    const first = /^(?:-\s*)?(?:@[\w-]*|"[^"]+"|[^\s$]+)/u.exec(text.slice(at))?.[0] ?? "";
    if (first) builder.add(from + at, from + at + first.length, first.includes("@") ? KEYWORD : PROGRAM);
    const tail = tailStart(text);
    if (tail < text.trimEnd().length && tail >= at + first.length) builder.add(from + tail, to, TARGET);
  }
  return builder.finish();
}

const colours = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = paint(view.state);
    }
    update(update: ViewUpdate) {
      if (update.docChanged) this.decorations = paint(update.state);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Where the action is kept and what it is for decide which actions and snippets a name can mean. */
export interface RecipeScope {
  shared: boolean;
  language: ActionLanguage | null;
}

const sameName = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();
const SNIPPETS_OF: Readonly<Record<ActionLanguage, SnippetLanguage>> = { latex: "latex", typst: "typst", markdown: "markdown", quarto: "markdown", calepin: "typst" };

function namesIn({ shared, language }: RecipeScope): { names: RecipeNames; lookup: RecipeLookup } {
  const lookup: RecipeLookup = {
    snippet: (name) => {
      const { records, byId } = useSnippetStore.getState().library;
      if (byId(name)) return name;
      const named = records.filter((record) => sameName(snippetName(record), name));
      return (named.find((record) => language !== null && snippetFits(record, SNIPPETS_OF[language])) ?? named[0])?.id ?? null;
    },
    action: (name) => {
      const records = useActionStore.getState().records.filter((record) => sameHome(record.id, shared));
      return (records.find((record) => record.id === name) ?? records.find((record) => sameName(record.name, name)))?.id ?? null;
    },
  };
  // Two snippets can have one name. The one that a name doesn't lead back to is written by its id.
  const nameOf = (id: string, name: string | undefined, found: (name: string) => string | null) => (name && found(name) === id ? name : null);
  return {
    lookup,
    names: {
      snippet: (id) => {
        const record = useSnippetStore.getState().library.byId(id);
        return nameOf(id, record && snippetName(record), lookup.snippet);
      },
      action: (id) => nameOf(id, useActionStore.getState().byId.get(id)?.name, lookup.action),
    },
  };
}

const completionsIn = ({ shared, names }: RecipeScope & { names: RecipeNames }) => (context: CompletionContext): CompletionResult | null => {
  const snippet = context.matchBefore(/@snippet .*$/u);
  if (snippet) {
    return {
      from: snippet.from + "@snippet ".length,
      options: useSnippetStore.getState().library.records.filter((record) => record.regex === null).map((record) => ({ label: snippetName(record), detail: record.trigger ?? "", apply: names.snippet(record.id) ?? record.id })),
    };
  }
  const run = context.matchBefore(/@run .*$/u);
  if (run) return { from: run.from + "@run ".length, options: useActionStore.getState().records.filter((record) => sameHome(record.id, shared)).map((record) => ({ label: record.name, apply: names.action(record.id) ?? record.id })) };
  const command = context.matchBefore(/@[\w-]*$/u);
  if (command && /^\s*(?:if \S+: )?$/u.test(context.state.sliceDoc(context.state.doc.lineAt(context.pos).from, command.from))) {
    const extra = (["snippet", "run", "assistant"] as const).map((id) => ({ label: `@${id}`, detail: i18n.t(($) => $.automation.recipe.words[id]), apply: `@${id} ` }));
    return { from: command.from, options: [...APP_COMMANDS.map((id) => ({ label: `@${id}`, detail: appCommandLabel(id) })), ...extra] };
  }
  const target = context.matchBefore(/\s>\s?[\w-]*$/u);
  if (target) return { from: target.from + 1, options: RECIPE_OUTPUT_WORDS.map((word) => ({ label: `> ${word}` })) };
  const source = context.matchBefore(/\s<\s?\w*$/u);
  if (source) return { from: source.from + 1, options: ["selection", "file"].map((word) => ({ label: `< ${word}` })) };
  return variableCompletions(context);
};

const RECIPE_THEME = EditorView.theme({ "&.cm-editor": { height: "auto", minHeight: "9rem" }, "&.cm-focused": { outline: "none" }, ".cm-scroller": { minHeight: "9rem" } });

function problemText({ code, detail }: RecipeProblem): string {
  switch (code) {
    case "open-script":
      return i18n.t(($) => $.automation.recipe.problems.openScript);
    case "script-language":
      return i18n.t(($) => $.automation.recipe.problems.scriptLanguage, { language: detail });
    case "unknown-snippet":
      return i18n.t(($) => $.automation.recipe.problems.unknownSnippet, { name: detail });
    case "unknown-action":
      return i18n.t(($) => $.automation.recipe.problems.unknownAction, { name: detail });
    case "unknown-command":
      return i18n.t(($) => $.automation.recipe.problems.unknownCommand, { name: detail });
    case "loose-system":
      return i18n.t(($) => $.automation.recipe.problems.looseSystem, { system: detail });
    case "comment":
      return i18n.t(($) => $.automation.recipe.problems.comment);
  }
}

/** All steps as text, one line each, for people who write them faster than they click. */
export function RecipeField({ steps, scope, onChange }: Readonly<{ steps: readonly Step[]; scope: RecipeScope; onChange: (steps: Step[], problems: number) => void }>) {
  const { t } = useTranslation(["automation"]);
  // Fixed while the text is open. Otherwise a name could change its meaning without anyone touching it.
  const [{ names, lookup, completions }] = useState(() => {
    const known = namesIn(scope);
    return { ...known, completions: completionsIn({ ...scope, names: known.names }) };
  });
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [text, setText] = useState(() => toRecipe(steps, names));
  const latest = useRef({ onChange, text });
  latest.current = { onChange, text };
  const { problems } = useMemo(() => fromRecipe(text, lookup), [lookup, text]);
  const label = t(($) => $.automation.recipe.label);
  const hint = t(($) => $.automation.recipe.hint);
  useEffect(() => {
    if (!host.current) return;
    const made = new EditorView({
      parent: host.current,
      doc: latest.current.text,
      extensions: [
        lineNumbers(), history(), keymap.of([...defaultKeymap, ...historyKeymap]), EditorView.lineWrapping, autocompletion({ override: [completions], icons: false }), colours, templateChips, editorTheme(), RECIPE_THEME,
        placeholder(hint),
        EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const next = update.state.doc.toString();
          setText(next);
          const parsed = fromRecipe(next, lookup);
          latest.current.onChange(parsed.steps, parsed.problems.length);
        }),
      ],
    });
    view.current = made;
    made.focus();
    return () => {
      view.current = null;
      made.destroy();
    };
  }, [completions, hint, label, lookup]);
  const lines = text.split("\n");
  const legacy = lines.some((line) => looksLegacy(line));
  const convert = () => {
    const current = view.current;
    if (!current) return;
    const next = lines.map((line) => (looksLegacy(line) ? toRecipe(convertLegacy(line), names) : line)).join("\n");
    current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: next } });
  };
  const legend = [["@", "command"], ["$", "variable"], [">", "output"], ["<", "input"], ["if file:", "guard"], ["in build:", "folder"], ["-", "keepGoing"], ["&", "detached"]] as const;
  return (
    <div className="space-y-2">
      <div ref={host} data-modal-escape-inner="" data-testid="action-recipe" className="overflow-hidden rounded-md border border-input bg-background focus-within:border-primary [&_.cm-editor]:text-[0.8125rem]" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {legend.map(([sign, key]) => (
          <span key={key}>
            <code className="font-mono text-foreground">{sign}</code> {t(($) => $.automation.recipe.legend[key])}
          </span>
        ))}
        <span className="ml-auto">
          <InsertMenu view={() => view.current} />
        </span>
      </div>
      {legacy ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md bg-muted/60 px-2.5 py-1.5 text-xs">
          <WandSparkles aria-hidden className="size-3.5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">{t(($) => $.automation.recipe.legacy)}</span>
          <Button type="button" size="sm" variant="secondary" onClick={convert}>
            {t(($) => $.automation.editor.convert)}
          </Button>
        </div>
      ) : null}
      {problems.map((problem) => (
        <p key={`${problem.line}:${problem.code}`} role="alert" className="flex items-center gap-2 text-xs text-destructive">
          <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
          {t(($) => $.automation.recipe.line, { line: problem.line, problem: problemText(problem) })}
        </p>
      ))}
    </div>
  );
}
