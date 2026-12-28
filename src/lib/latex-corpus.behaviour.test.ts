// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath, URL as NodeUrl } from "node:url";
import {
  autocompletion,
  type Completion,
  CompletionContext,
  completionStatus,
  currentCompletions,
  selectedCompletion,
} from "@codemirror/autocomplete";
import { EditorState, Prec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { gateCompletionSource, latexCommandCompletions, latexLanguage, setEditorDocumentPath } from "@oleafly/editor";
import { setCorpusTransport } from "@oleafly/latex-intelligence";
import {
  buildLibrary,
  type LayerId,
  parseCodeMirrorTemplate,
  parseSnippetFile,
  renderBody,
} from "@oleafly/snippets";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { projectIntelligenceCompletion } from "@/components/editor/cm/project-intelligence";
import { catalogNamesForSnapshot, installLatexCorpus, loadedCatalogsFor } from "@/lib/latex-corpus";
import { analyzeProjectFile } from "@/lib/project-intelligence/analyze-file";
import { assembleProjectIntelligence } from "@/lib/project-intelligence/assemble";
import type { ProjectIntelligenceSnapshot } from "@/lib/project-intelligence/types";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { LATEX_DELIMITER_SIZES } from "../../packages/editor/src/latex-delimiters";
import { latexPairInputHandler, latexPairKeymap } from "../../packages/editor/src/latex-pairs";
import { snippetAutoExpand } from "../../packages/editor/src/snippets/auto";
import { loadSnippetRuntime, withSnippetCompletions } from "../../packages/editor/src/snippets/loader";
import { snippetSessions } from "../../packages/editor/src/snippets/session";
import { destroyViews, fakePort, input, press, snippetEditor } from "../../packages/editor/src/snippets/tests/editor";
import { wellFormedProblems } from "../../packages/editor/src/snippets/tests/well-formed";
import { tabOrderKeymap } from "../../packages/editor/src/tab-order";
import { stubRangeGeometry } from "../../packages/editor/src/test-geometry";
import { installEnglishEditorMessages } from "../../packages/editor/src/test-messages";

stubRangeGeometry();

const ROOT = fileURLToPath(new NodeUrl("../../", import.meta.url));
const CORPUS = `${ROOT}public/latex-intelligence/`;
const TAIL = "\n\\end{document}\n";

interface Macro {
  name: string;
  snippet?: string;
  detail?: string;
  unusual?: boolean;
}

interface Catalog {
  macros?: Macro[];
  envs?: { name: string; unusual?: boolean }[];
  deps?: string[];
}

function readJson<T>(relative: string): T {
  return JSON.parse(readFileSync(`${CORPUS}${relative}`, "utf8")) as T;
}

function snippetFiles(folder: string, layer: LayerId) {
  return readdirSync(folder)
    .filter((entry) => entry.endsWith(".json") && entry !== "index.json")
    .sort()
    .map((name) => parseSnippetFile(readFileSync(`${folder}${name}`, "utf8"), name.replace(/\.json$/u, ""), layer));
}

const LIBRARY = buildLibrary({
  files: [
    ...snippetFiles(`${ROOT}src/features/snippets/packs/`, "builtin"),
    ...snippetFiles(`${ROOT}public/snippets/`, "pack"),
  ],
  disabledCollections: new Set(),
  overrides: [],
  disabledRegex: new Set(),
});

const CORE = readJson<{ commands: Macro[]; environments: { name: string }[] }>("core.json");
const PACKAGE_FILES = new Set(readdirSync(`${CORPUS}packages`).filter((name) => name.endsWith(".json")));

const COMMON_PACKAGES = [
  "amsmath", "amssymb", "amsthm", "mathtools", "graphicx", "hyperref", "cleveref", "xcolor", "geometry",
  "booktabs", "siunitx", "tikz", "pgfplots", "biblatex", "natbib", "listings", "minted", "algorithm2e",
  "algpseudocode", "subcaption", "caption", "enumitem", "float", "multirow", "array", "tabularx",
  "longtable", "fontspec", "babel", "csquotes", "physics", "bm", "url", "xparse", "etoolbox", "fancyhdr",
  "titlesec", "setspace", "microtype", "glossaries", "acro", "todonotes", "tcolorbox",
].filter((name) => PACKAGE_FILES.has(`${name}.json`));

const EDITOR_PACKAGES = ["amsmath", "amssymb", "graphicx", "hyperref", "cleveref", "natbib", "biblatex", "xcolor"];
const LETTERS = /^[A-Za-z@]+$/u;

function preamble(packages: readonly string[]): string {
  return `\\documentclass{article}\n${packages.map((name) => `\\usepackage{${name}}\n`).join("")}\\begin{document}\n`;
}

function resolvePlaceholders(snippet: string): string {
  let text = snippet;
  for (let round = 0; round < 8; round += 1) {
    const next = text
      .replace(/\$\{\}/gu, "")
      .replace(/\$\{\d+\|([^|},]*)[^|}]*\|\}/gu, "$1")
      .replace(/\$\{\d+:([^${}]*)\}/gu, "$1")
      .replace(/\$\{\d+\}|\$\d+/gu, "");
    if (next === text) break;
    text = next;
  }
  return text.replace(/^\t/gmu, "  ");
}

function rendered(snippet: string): string {
  return renderBody(parseCodeMirrorTemplate(snippet), {
    selection: "",
    clipboard: "",
    now: new Date(2026, 0, 1),
    fileName: "main.tex",
    projectName: null,
    lineComment: "%",
    captures: [],
    indent: "",
    indentUnit: "  ",
  }).text;
}

function installProject(head: string): ProjectIntelligenceSnapshot {
  const source = `${head}${TAIL}`;
  const snapshot = assembleProjectIntelligence({
    identity: { projectId: "corpus-project", projectRevision: 1, requestGeneration: 1 },
    files: { "main.tex": analyzeProjectFile("main.tex", source, 1) },
    knownFiles: ["main.tex"],
    mainDocument: "main.tex",
    stats: { fileCount: 1, characterCount: source.length, parsedFileCount: 1, reusedFileCount: 0, durationMs: 0 },
  });
  useFilesStore.setState({
    projectId: "corpus-project",
    activePath: "main.tex",
    files: { "main.tex": { content: source, dirty: false } },
  });
  useIndexStore.setState({
    texts: { "main.tex": source },
    intelligenceState: { status: "success", identity: snapshot.identity, data: snapshot, stale: false },
  });
  setEditorDocumentPath("main.tex");
  return snapshot;
}

async function catalogsReady(snapshot: ProjectIntelligenceSnapshot): Promise<Map<string, Catalog>> {
  const names = catalogNamesForSnapshot(snapshot).filter((name) => PACKAGE_FILES.has(`${name}.json`));
  const wanted = new Set(names);
  for (const name of names) {
    for (const dep of readJson<Catalog>(`packages/${name}.json`).deps ?? []) {
      if (PACKAGE_FILES.has(`${dep}.json`)) wanted.add(dep);
    }
  }
  await vi.waitFor(() => expect(loadedCatalogsFor(names).size).toBe(wanted.size), { interval: 5, timeout: 5_000 });
  return loadedCatalogsFor(names) as Map<string, Catalog>;
}

function editor(head: string): EditorView {
  return snippetEditor(`${head}|${TAIL}`, {
    port: fakePort({ library: () => LIBRARY, filePath: () => "main.tex" }),
    extensions: [
      snippetAutoExpand(),
      latexLanguage(),
      latexPairInputHandler({ math: true, brackets: true }),
      Prec.highest(keymap.of(latexPairKeymap)),
      autocompletion({
        override: withSnippetCompletions([
          gateCompletionSource(projectIntelligenceCompletion, "latex"),
          latexCommandCompletions,
        ]),
        activateOnTyping: true,
        activateOnTypingDelay: 0,
        // With 0, CodeMirror ignores Enter when the system clock steps back after the popup opens.
        interactionDelay: Number.NEGATIVE_INFINITY,
      }),
      tabOrderKeymap(),
    ],
  });
}

function finishFields(view: EditorView): string {
  for (let presses = 0; presses < 16 && snippetSessions(view.state).length > 0; presses += 1) press(view, "Tab");
  expect(snippetSessions(view.state)).toHaveLength(0);
  const doc = view.state.doc.toString();
  return doc.slice(doc.indexOf("\\begin{document}\n") + "\\begin{document}\n".length, doc.length - TAIL.length);
}

interface Typed {
  readonly selected: Completion;
  readonly offered: readonly Completion[];
  readonly text: string;
}

async function typeThenAccept(head: string, typed: string, key: "Enter" | "Tab", after = ""): Promise<Typed> {
  const view = editor(head);
  for (const character of typed) input(view, character);
  await vi.waitFor(
    () => {
      expect(completionStatus(view.state)).toBe("active");
      expect(selectedCompletion(view.state)).not.toBeNull();
    },
    { interval: 1, timeout: 3_000 },
  );
  const selected = selectedCompletion(view.state) as Completion;
  const offered = currentCompletions(view.state);
  press(view, key);
  for (const character of after) input(view, character);
  return { selected, offered, text: finishFields(view) };
}

function bare(label: string): string {
  return label.replace(/^\\/u, "");
}

function expectPicked(result: Typed, name: string): void {
  const picked = bare(result.selected.label);
  if (result.offered.some((option) => bare(option.label) === name)) expect(picked).toBe(name);
  else expect(picked.startsWith(name) && !LETTERS.test(picked.charAt(name.length)), `picked ${picked}`).toBe(true);
}

const OPENING_SIZES = new Set(LATEX_DELIMITER_SIZES.map((size) => size.open));
const CLOSING_SIZES = new Set(
  LATEX_DELIMITER_SIZES.flatMap((size) => (size.open === size.close ? [] : [size.close, size.middle ?? ""])),
);

function coreText(option: Completion): string | undefined {
  const name = (option.displayLabel ?? option.label).replace(/^\\/u, "");
  const command = CORE.commands.find((entry) => entry.name === name);
  if (!command || option.detail !== (command.detail || "LaTeX command")) return undefined;
  return `\\${resolvePlaceholders(command.snippet ?? command.name)}`;
}

function expectEnvironment(result: Typed, name: string): void {
  expect(result.selected.label).toBe(name);
  expect(result.text.startsWith(`\\begin{${name}}`)).toBe(true);
  expect(result.text.split(`\\end{${name}}`)).toHaveLength(2);
  expect(wellFormedProblems("latex", result.text)).toEqual([]);
}

beforeAll(async () => {
  installEnglishEditorMessages();
  await loadSnippetRuntime();
  setCorpusTransport(async (relative) => readJson(relative));
  installLatexCorpus();
  await vi.waitFor(
    () => {
      const state = EditorState.create({ doc: "\\" });
      const options = latexCommandCompletions(new CompletionContext(state, 1, true))?.options ?? [];
      expect(options.some((option) => option.detail === "LaTeX command")).toBe(true);
    },
    { interval: 20, timeout: 5_000 },
  );
});

afterEach(() => {
  destroyViews();
});

afterAll(() => {
  setCorpusTransport(null);
});

describe("every command the editor offers", () => {
  const head = preamble(EDITOR_PACKAGES);
  const options = (): readonly Completion[] => {
    const state = EditorState.create({ doc: `${head}\\` });
    return latexCommandCompletions(new CompletionContext(state, state.doc.length, true))?.options ?? [];
  };

  beforeAll(async () => {
    await catalogsReady(installProject(head));
  });

  it.each(["left", "right", "middle", "bigl", "Biggr"])("keeps the list to delimiters after \\%s\\", async (size) => {
    const view = editor(head);
    for (const character of `\\${size}\\`) input(view, character);
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"), { interval: 1, timeout: 3_000 });
    const labels = currentCompletions(view.state).map((option) => option.displayLabel ?? option.label);
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.filter((label) => !label.startsWith(`\\${size}`))).toEqual([]);
  });

  it("loads every core command into the list", () => {
    const labels = new Set(options().map((option) => option.displayLabel ?? option.label));
    const missing = CORE.commands
      .map((command) => `\\${command.name}`)
      .filter((label) => !labels.has(label) && !/^\\[A-Za-z@]+(?:\{\})+$/u.test(label));
    expect(missing).toEqual([]);
  });

  it.each(CORE.commands.map((command) => [command.name, command] as const))(
    "\\%s from the core list inserts exactly its text",
    (_name, command) => {
      const option = options().find((candidate) => (candidate.displayLabel ?? candidate.label) === `\\${command.name}`);
      if (!option || option.detail !== (command.detail || "LaTeX command")) return;
      const view = editor(head);
      const at = view.state.selection.main.head;
      if (typeof option.apply === "function") option.apply(view, option, at, at);
      else view.dispatch({ changes: { from: at, insert: option.label } });
      expect(finishFields(view)).toBe(`\\${resolvePlaceholders(command.snippet ?? command.name)}`);
    },
  );

  const names = (): string[] =>
    [
      ...new Set(
        options()
          .map((option) => /^\\([A-Za-z@]+)/u.exec(option.label)?.[1])
          .filter((name): name is string => name !== undefined),
      ),
    ].sort();

  it("types more than two hundred and fifty distinct commands", () => {
    expect(names().length).toBeGreaterThan(250);
  });

  for (const key of ["Enter", "Tab"] as const) {
    it(`accepts each one typed in full with ${key}`, async () => {
      const failures: string[] = [];
      for (const name of names()) {
        try {
          const result = await typeThenAccept(head, `\\${name}`, key, OPENING_SIZES.has(name) ? "(" : "");
          expectPicked(result, name);
          expect(result.text.startsWith(`\\${name}\n`)).toBe(false);
          const core = coreText(result.selected);
          if (core !== undefined) expect(result.text).toBe(core);
          else expect(result.text.startsWith(`\\${name}`) || result.text.startsWith(`\\begin{${name}}`)).toBe(true);
          if (CLOSING_SIZES.has(name)) expect(result.text).toBe(`\\${name}`);
          else if (name !== "begin" && name !== "end") expect(wellFormedProblems("latex", result.text)).toEqual([]);
        } catch (error) {
          failures.push(`\\${name}: ${String(error).split("\n")[0]}`);
        } finally {
          destroyViews();
        }
      }
      expect(failures).toEqual([]);
    }, 120_000);
  }

  it("opens every core environment typed after \\begin{", async () => {
    const failures: string[] = [];
    for (const { name } of CORE.environments.filter((environment) => environment.name !== "document")) {
      try {
        expectEnvironment(await typeThenAccept(head, `\\begin{${name}`, "Enter"), name);
      } catch (error) {
        failures.push(`${name}: ${String(error).split("\n")[0]}`);
      } finally {
        destroyViews();
      }
    }
    expect(failures).toEqual([]);
  }, 60_000);
});

describe.each(COMMON_PACKAGES)("every macro and environment of %s", (pkg) => {
  const head = preamble([pkg]);
  const catalog = readJson<Catalog>(`packages/${pkg}.json`);

  it("accepts each macro typed in full with Enter, and each environment typed after \\begin{", async () => {
    const catalogs = await catalogsReady(installProject(head));
    const withArguments = new Set(
      [...catalogs.values()].flatMap((entry) =>
        (entry.macros ?? []).filter((macro) => macro.snippet !== undefined).map((macro) => macro.name),
      ),
    );
    const expected = new Map<string, string>();
    for (const entry of catalogs.values()) {
      for (const macro of entry.macros ?? []) {
        if (macro.unusual || expected.has(macro.name)) continue;
        if (macro.snippet === undefined && withArguments.has(macro.name)) continue;
        expected.set(macro.name, `\\${resolvePlaceholders(macro.snippet ?? macro.name)}`);
      }
    }
    const macros = new Set(
      (catalog.macros ?? []).filter((macro) => !macro.unusual && LETTERS.test(macro.name)).map((macro) => macro.name),
    );
    const environments = new Set((catalog.envs ?? []).filter((entry) => !entry.unusual).map((entry) => entry.name));
    const failures: string[] = [];
    for (const name of macros) {
      try {
        const result = await typeThenAccept(head, `\\${name}`, "Enter", OPENING_SIZES.has(name) ? "(" : "");
        expectPicked(result, name);
        expect(result.text.startsWith(`\\${name}\n`)).toBe(false);
        if (result.selected.label === name) expect(result.text).toBe(expected.get(name));
        else expect(result.text.startsWith(`\\${name}`) || result.text.startsWith(`\\begin{${name}}`)).toBe(true);
        if (CLOSING_SIZES.has(name)) expect(result.text).toBe(`\\${name}`);
        else if (name !== "begin" && name !== "end") expect(wellFormedProblems("latex", result.text)).toEqual([]);
      } catch (error) {
        failures.push(`\\${name}: ${String(error).split("\n")[0]}`);
      } finally {
        destroyViews();
      }
    }
    for (const name of environments) {
      try {
        expectEnvironment(await typeThenAccept(head, `\\begin{${name}`, "Enter"), name);
      } catch (error) {
        failures.push(`\\begin{${name}}: ${String(error).split("\n")[0]}`);
      } finally {
        destroyViews();
      }
    }
    expect(macros.size + environments.size).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  }, 240_000);
});

describe("every snippet in all package catalogs", () => {
  it("renders through the editor's parser to the text it describes", () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const file of PACKAGE_FILES) {
      for (const macro of readJson<Catalog>(`packages/${file}`).macros ?? []) {
        if (!macro.snippet) continue;
        checked += 1;
        if (rendered(macro.snippet) !== resolvePlaceholders(macro.snippet)) {
          wrong.push(`${file}: ${macro.name} -> ${JSON.stringify(rendered(macro.snippet))}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(90_000);
    expect(wrong.slice(0, 40)).toEqual([]);
  }, 60_000);
});
