// @vitest-environment jsdom
import {
  acceptCompletion,
  autocompletion,
  type Completion,
  CompletionContext,
  completionStatus,
  currentCompletions,
  setSelectedCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setEditorDocumentPath } from "./controller";
import { latexCommandCompletions, latexLanguage, STANDARD_ENVIRONMENTS } from "./latex";
import { loadSnippetRuntime } from "./snippets/loader";
import { snippetSessions } from "./snippets/session";
import { destroyViews, fakePort, press, snippetEditor, type, withCursor } from "./snippets/tests/editor";
import { wellFormedProblems } from "./snippets/tests/well-formed";
import { tabOrderKeymap } from "./tab-order";
import { stubRangeGeometry } from "./test-geometry";
import { installEnglishEditorMessages } from "./test-messages";

stubRangeGeometry();

function commandOptions(): readonly Completion[] {
  const state = EditorState.create({ doc: "\\" });
  const options = latexCommandCompletions(new CompletionContext(state, 1, true))?.options ?? [];
  const seen = new Set<string>();
  return options.filter((option) => !seen.has(option.label) && seen.add(option.label));
}

function editor(marked: string): EditorView {
  return snippetEditor(marked, {
    port: fakePort(),
    extensions: [
      latexLanguage(),
      autocompletion({ override: [latexCommandCompletions], activateOnTyping: false, interactionDelay: 0 }),
      tabOrderKeymap(),
    ],
  });
}

async function pick(view: EditorView, label: string, key = "Enter"): Promise<void> {
  startCompletion(view);
  await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"), { interval: 1 });
  const index = currentCompletions(view.state).findIndex((option) => option.label === label);
  expect(index).toBeGreaterThanOrEqual(0);
  view.dispatch({ effects: setSelectedCompletion(index) });
  if (key === "Enter") acceptCompletion(view);
  else press(view, key);
}

function finishFields(view: EditorView): void {
  for (let presses = 0; presses < 12 && snippetSessions(view.state).length > 0; presses += 1) press(view, "Tab");
  expect(snippetSessions(view.state)).toHaveLength(0);
}

beforeAll(async () => {
  installEnglishEditorMessages();
  await loadSnippetRuntime();
  setEditorDocumentPath("/papers/main.tex");
});

afterEach(() => {
  destroyViews();
});

describe("every LaTeX command the editor offers", () => {
  const options = commandOptions();

  it("offers the common commands", () => {
    expect(options.length).toBeGreaterThan(60);
    expect(options.map((option) => option.label)).toEqual(
      expect.arrayContaining(["\\begin", "\\frac", "\\section", "\\textbf", "\\cite", "\\ref"]),
    );
  });

  function host(label: string): string {
    if (label === "\\end") return "\\begin{x}\n|";
    if (label.startsWith("\\right")) return "Intro $\\left( x |$";
    if (label === "\\left") return "Intro $| x \\right)$";
    return "Intro\n\n|";
  }

  it.each(options.map((option) => [option.label] as const))(
    "%s inserts well-formed text whose fields Tab walks to the end",
    (label) => {
      const view = editor(host(label));
      const typed = /^\\[A-Za-z@]*/u.exec(label)?.[0] ?? label;
      type(view, typed);
      const head = view.state.selection.main.head;
      const option = latexCommandCompletions(new CompletionContext(view.state, head, true))?.options.find(
        (candidate) => candidate.label === label,
      );
      expect(typeof option?.apply, label).toBe("function");
      (option?.apply as (view: EditorView, completion: Completion, from: number, to: number) => void)(
        view,
        option as Completion,
        head - typed.length,
        head,
      );
      if (label === "\\end") type(view, "x");
      finishFields(view);
      const doc = view.state.doc.toString();
      expect(wellFormedProblems("latex", doc), `${label} gave ${JSON.stringify(doc)}`).toEqual([]);
    },
  );
});

describe("every standard environment", () => {
  it.each(STANDARD_ENVIRONMENTS.map((name) => [name] as const))(
    "%s opens with one matching \\end from \\begin{",
    async (name) => {
      const view = editor("Intro\n\n|");
      type(view, `\\begin{${name.slice(0, 3)}`);
      await pick(view, name);
      const doc = view.state.doc.toString();
      expect(doc.split(`\\end{${name}}`)).toHaveLength(2);
      expect(wellFormedProblems("latex", doc)).toEqual([]);
      finishFields(view);
      expect(wellFormedProblems("latex", view.state.doc.toString())).toEqual([]);
    },
  );

  it.each(STANDARD_ENVIRONMENTS.map((name) => [name] as const))(
    "%s taken with Tab in a \\begin snippet gives the same text as typing \\begin{",
    async (name) => {
      const direct = editor("Intro\n\n|");
      type(direct, `\\begin{${name.slice(0, 3)}`);
      await pick(direct, name);
      const view = editor("Intro\n\n|");
      type(view, "\\begin");
      await pick(view, "\\begin");
      expect(withCursor(view)).toBe("Intro\n\n\\begin{|}\n  \n\\end{}");
      type(view, name.slice(0, 3));
      await pick(view, name, "Tab");
      expect(withCursor(view)).toBe(withCursor(direct));
    },
  );

  it("offers the open environment first after \\end{", async () => {
    const view = editor("\\begin{itemize}\n  \\item x\n\\end{|");
    startCompletion(view);
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    expect(currentCompletions(view.state)[0]?.label).toBe("itemize");
  });
});
