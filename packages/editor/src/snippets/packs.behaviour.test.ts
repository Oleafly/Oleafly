// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath, URL as NodeUrl } from "node:url";
import {
  acceptCompletion,
  autocompletion,
  completionStatus,
  currentCompletions,
  setSelectedCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import { ensureSyntaxTree } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  buildLibrary,
  type LayerId,
  type ParsedSnippetFile,
  parseSnippetFile,
  type ResolvedPlace,
  type SnippetLanguage,
  type SnippetRecord,
} from "@oleafly/snippets";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isCompletionTextLexicallyTriggered } from "../completion-trigger";
import { latexLanguage } from "../latex";
import { markdownLanguage } from "../markdown";
import { tabOrderKeymap } from "../tab-order";
import { stubRangeGeometry } from "../test-geometry";
import { installEnglishEditorMessages } from "../test-messages";
import { loadTypstParser, typstLanguage } from "../typst";
import { snippetAutoExpand } from "./auto";
import { insertSnippet, snippetName } from "./insert";
import { loadSnippetRuntime, withSnippetCompletions } from "./loader";
import { snippetPlaceAt } from "./place";
import { snippetSessions } from "./session";
import { destroyViews, fakePort, press, snippetEditor, type } from "./tests/editor";
import { wellFormedProblems } from "./tests/well-formed";

stubRangeGeometry();

const BUNDLED = fileURLToPath(new NodeUrl("../../../../src/features/snippets/packs/", import.meta.url));
const FETCHED = fileURLToPath(new NodeUrl("../../../../public/snippets/", import.meta.url));

function load(folder: string, layer: LayerId): ParsedSnippetFile[] {
  return readdirSync(folder)
    .filter((entry) => entry.endsWith(".json") && entry !== "index.json")
    .sort()
    .map((name) => parseSnippetFile(readFileSync(`${folder}${name}`, "utf8"), name.replace(/\.json$/u, ""), layer));
}

const FILES = [...load(BUNDLED, "builtin"), ...load(FETCHED, "pack")];
const LIBRARY = buildLibrary({ files: FILES, disabledCollections: new Set(), overrides: [], disabledRegex: new Set() });
const RECORDS = LIBRARY.records;

const HOSTS: Record<SnippetLanguage, Partial<Record<ResolvedPlace, string>>> = {
  latex: { text: "Intro\n\n|\n", "inline-math": "Intro $|$ end\n", "display-math": "\\[ |\n\\]\n" },
  typst: { text: "Intro\n\n|\n", "inline-math": "Intro $|$ end\n", "display-math": "$ | $\n", code: "#{\n|\n}\n" },
  markdown: { text: "Intro\n\n|\n", "inline-math": "Intro $|$ end\n", "display-math": "$$\n|\n$$\n", code: "```\n|\n```\n" },
  bibtex: {},
};

const LANGUAGE: Record<SnippetLanguage, () => Extension> = {
  latex: latexLanguage,
  typst: typstLanguage,
  markdown: markdownLanguage,
  bibtex: () => [],
};

function places(record: SnippetRecord): ResolvedPlace[] {
  if (record.place === "any") return ["text"];
  if (record.place === "math") return ["inline-math", "display-math"];
  return [record.place];
}

function wrongPlace(record: SnippetRecord): ResolvedPlace | null {
  if (record.place === "any") return null;
  return record.place === "text" ? "inline-math" : "text";
}

function languages(record: SnippetRecord): SnippetLanguage[] {
  const declared = record.languages === "any" ? (["latex", "typst", "markdown"] as const) : record.languages;
  return declared.filter((language) => language !== "bibtex");
}

interface Case {
  record: SnippetRecord;
  language: SnippetLanguage;
  place: ResolvedPlace;
  host: string;
}

const CASES: Case[] = RECORDS.flatMap((record) =>
  languages(record).flatMap((language) =>
    places(record).flatMap((place) => {
      const host = HOSTS[language][place];
      return host ? [{ record, language, place, host }] : [];
    }),
  ),
);

function editorFor(language: SnippetLanguage, host: string, popup = false) {
  const port = fakePort({
    library: () => LIBRARY,
    language: () => language,
    filePath: () => `/papers/main.${{ latex: "tex", typst: "typ", markdown: "md", bibtex: "bib" }[language]}`,
    typstVersion: () => [1, 0],
  });
  const view = snippetEditor(host, {
    port,
    extensions: [
      LANGUAGE[language](),
      snippetAutoExpand(),
      ...(popup
        ? [autocompletion({ override: withSnippetCompletions([]), activateOnTyping: false, interactionDelay: 0 })]
        : []),
      tabOrderKeymap(),
    ],
  });
  ensureSyntaxTree(view.state, view.state.doc.length, 5_000);
  return { view, port };
}

function caretOf(view: EditorView): number {
  return view.state.selection.main.head;
}

beforeAll(async () => {
  installEnglishEditorMessages();
  await loadSnippetRuntime();
  await loadTypstParser();
});

afterEach(() => {
  destroyViews();
});

describe("every bundled and fetched snippet pack", () => {
  it("parses without errors", () => {
    expect(FILES.flatMap((file) => file.problems.filter((problem) => problem.severity === "error"))).toEqual([]);
    expect(RECORDS.length).toBeGreaterThan(200);
  });

  it.each(CASES.map((entry) => [`${entry.record.id} (${entry.language}, ${entry.place})`, entry] as const))(
    "%s expands, tabs through every field and leaves well-formed text",
    (_name, { record, language, place, host }) => {
      const { view } = editorFor(language, host);
      const at = caretOf(view);
      expect(snippetPlaceAt(view.state, at, language)).toBe(place);
      const before = view.state.doc.toString();
      expect(insertSnippet(view, record, at, at, "list", { captures: ["x", "x", "x", "x"] })).toBe(true);
      expect(view.state.doc.toString()).not.toBe(before);
      for (let presses = 0; presses < 24 && snippetSessions(view.state).length > 0; presses += 1) press(view, "Tab");
      expect(snippetSessions(view.state)).toHaveLength(0);
      expect(wellFormedProblems(language, view.state.doc.toString())).toEqual(wellFormedProblems(language, before));
    },
  );
});

const TRIGGERED = CASES.filter(({ record }) => record.trigger !== null && record.regex === null);

describe("every snippet trigger", () => {
  it.each(TRIGGERED.map((entry) => [`${entry.record.id} "${entry.record.trigger}" (${entry.language}, ${entry.place})`, entry] as const))(
    "%s fires its own snippet and nothing else",
    async (_name, { record, language, host }) => {
      const { view, port } = editorFor(language, host, record.expand === "list");
      const trigger = record.trigger as string;
      type(view, trigger);
      if (record.expand === "auto") {
        expect(vi.mocked(port.onAutoExpanded).mock.calls.map(([fired]) => fired.id)).toEqual([record.id]);
        return;
      }
      expect(vi.mocked(port.onAutoExpanded).mock.calls.map(([fired]) => fired.id)).toEqual([]);
      if (record.expand === "tab") {
        press(view, "Tab");
      } else {
        startCompletion(view);
        await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
        const index = currentCompletions(view.state).findIndex(
          (option) => option.label === trigger && option.displayLabel === `${trigger} ${snippetName(record)}`,
        );
        expect(index).toBeGreaterThanOrEqual(0);
        view.dispatch({ effects: setSelectedCompletion(index) });
        acceptCompletion(view);
      }
      expect(vi.mocked(port.recordUse).mock.calls.map(([id]) => id)).toEqual([record.id]);
    },
  );

  const AUTO_WRONG_PLACE = TRIGGERED.filter(({ record }) => record.expand === "auto")
    .map((entry) => ({ ...entry, host: HOSTS[entry.language][wrongPlace(entry.record) ?? "text"] }))
    .filter((entry) => wrongPlace(entry.record) !== null && entry.host !== undefined);

  it.each(AUTO_WRONG_PLACE.map((entry) => [`${entry.record.id} "${entry.record.trigger}" (${entry.language})`, entry] as const))(
    "%s stays as typed outside its place",
    (_name, { record, language, host }) => {
      const { view, port } = editorFor(language, host as string);
      type(view, record.trigger as string);
      expect(vi.mocked(port.onAutoExpanded).mock.calls.map(([fired]) => fired.id)).not.toContain(record.id);
    },
  );
});

describe("Fast math on an indented line of display maths", () => {
  it.each([
    ["a \\[ block", "\\[\n  |\n\\]\n"],
    ["an equation", "\\begin{equation}\n  |\n\\end{equation}\n"],
  ])("expands at the start of the line in %s", (_name, host) => {
    const typed = { "//": "\\frac{}{}", x1: "x_1", "1/": "\\frac{1}{}" };
    for (const [trigger, expanded] of Object.entries(typed)) {
      const { view } = editorFor("latex", host);
      type(view, trigger);
      expect(view.state.doc.lineAt(caretOf(view)).text).toBe(`  ${expanded}`);
      view.destroy();
    }
  });
});

describe("LaTeX @ shortcuts", () => {
  const AT = RECORDS.filter(
    (record) =>
      record.expand === "list" &&
      record.trigger?.startsWith("@") &&
      (record.languages === "any" || record.languages.includes("latex")),
  );

  it("keeps the list open for every @ trigger while it is typed, digits and symbols included", () => {
    expect(AT.length).toBeGreaterThan(20);
    const closed = AT.flatMap((record) => [record.trigger as string, ...record.aliases]).filter(
      (trigger) => !isCompletionTextLexicallyTriggered(`$x ${trigger}`, "latex"),
    );
    expect(closed).toEqual([]);
  });
});

describe("Typst's own math names typed by hand", () => {
  it.each(["sqrt(x)", "square", "union.sq", "sum_(k=0)^N", "limsup", "liminf", "norm(v)", "cases(a, b)"])(
    "leaves %s as typed in math",
    (name) => {
      for (const place of ["inline-math", "display-math"] as const) {
        const host = HOSTS.typst[place] as string;
        const { view, port } = editorFor("typst", host);
        type(view, name);
        expect(view.state.doc.toString()).toBe(host.replaceAll("|", name));
        expect(vi.mocked(port.onAutoExpanded)).not.toHaveBeenCalled();
        destroyViews();
      }
    },
  );
});

describe("snippets limited to environments", () => {
  const limited = parseSnippetFile(
    JSON.stringify({
      only: { prefix: "oo", body: "IN", expand: "auto", languages: ["latex"], inEnvironments: ["align"] },
      never: { prefix: "nn", body: "OUT", expand: "auto", languages: ["latex"], notInEnvironments: ["tikzpicture"] },
    }),
    "limited",
    "user",
  );
  const library = buildLibrary({ files: [limited], disabledCollections: new Set(), overrides: [], disabledRegex: new Set() });
  const typed = (doc: string, text: string) => {
    const view = snippetEditor(doc, { port: fakePort({ library: () => library, language: () => "latex" }), extensions: [latexLanguage(), snippetAutoExpand()] });
    type(view, text);
    return view.state.doc.toString();
  };

  it("expands only where the snippet may be used", () => {
    expect(typed("\\begin{align*}\n|\n\\end{align*}", "oo")).toContain("IN");
    expect(typed("\\begin{gather}\n|\n\\end{gather}", "oo")).not.toContain("IN");
    expect(typed("\\begin{gather}\n|\n\\end{gather}", "nn")).toContain("OUT");
    expect(typed("\\begin{tikzpicture}\n\\begin{scope}\n|\n\\end{scope}\n\\end{tikzpicture}", "nn")).not.toContain("OUT");
  });
});
