// @vitest-environment jsdom
import { buildLibrary, parseSnippetFile } from "@oleafly/snippets";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  view: { state: { readOnly: false, selection: { main: { from: 2, to: 6 } } }, contentDOM: null as unknown as HTMLElement, focus: () => {} },
  visual: { isEditable: true, view: { dom: null as unknown as HTMLElement } },
  visualActive: false,
  inMath: false,
  insert: vi.fn(),
}));
vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: () => mocks.view }));
vi.mock("@/components/editor/wysiwyg/controller", () => ({ isWysiwygActive: () => mocks.visualActive, getWysiwygEditor: () => mocks.visual, getWysiwygInsertions: () => null }));
vi.mock("@oleafly/editor/snippets/runtime", () => ({
  insertSnippet: mocks.insert,
  snippetFitsAt: (_state: unknown, record: { place: string }) => record.place === "any" || (record.place === "math") === mocks.inMath,
}));

import { listenForSnippetKeys, snippetsForKey } from "./keys";
import { useActionStore } from "@/features/actions/store";
import { testAction } from "@/features/actions/test-helpers";
import { useFilesStore } from "@/store/files";
import { useEditorKeymapStore } from "@/store/editor-keymap";
import { useShortcutStore } from "@/store/shortcuts";
import { keysKeptBy, keysTakenFrom, snippetKeysToImport } from "./key-bindings";
import { draftScope, newDraft } from "./draft";
import { rivalForKeys } from "./rival-keys";
import { useSnippetStore } from "./store";

const ENTRIES = {
  hl: { name: "Highlight", body: "\\hl{$SELECTION}", keys: "Shift-F1", languages: ["latex", "typst"] },
  mathHl: { name: "Colored math", body: "x", keys: "Shift-F1", languages: ["latex"], where: "math" },
  previous: { name: "Own F3", body: "x", keys: "Shift-F3", languages: ["latex"] },
  compile: { name: "On compile's key", body: "x", keys: "Mod-Enter" },
  callout: { name: "Callout", body: "x", keys: "Mod-Alt-q", languages: ["quarto"] },
  polish: { name: "Unreadable", body: "x", keys: "Mod" },
};

function setLibrary(entries: Record<string, unknown> = ENTRIES, disabled: string[] = []) {
  const files = [parseSnippetFile(JSON.stringify(entries), "mine", "user")];
  useSnippetStore.setState({ library: buildLibrary({ files, disabledCollections: new Set(disabled), overrides: [], disabledRegex: new Set() }) });
}

function press(init: KeyboardEventInit, target: HTMLElement = mocks.view.contentDOM): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const F1 = { key: "F1", shiftKey: true };
const inserted = () => mocks.insert.mock.calls.map(([, record, from, to, kind]) => [record.id, from, to, kind]);
const initialActions = useActionStore.getState();
let stop = () => {};

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '<div id="source" tabindex="0"></div><div id="visual"></div><input id="other" />';
  mocks.view.contentDOM = document.getElementById("source") as HTMLElement;
  mocks.visual.view.dom = document.getElementById("visual") as HTMLElement;
  mocks.view.state.readOnly = false;
  mocks.visualActive = false;
  mocks.inMath = false;
  useFilesStore.setState({ projectId: "p", activePath: "main.tex", mainDoc: "main.tex" });
  setLibrary();
  stop = listenForSnippetKeys();
});

afterEach(() => {
  stop();
  useActionStore.setState(initialActions, true);
  useShortcutStore.getState().resetAll();
  useEditorKeymapStore.getState().resetAll();
});

describe("a snippet's shortcut", () => {
  it("inserts it once, keeps the key from the editor and leaves other keys alone", async () => {
    expect(press(F1).defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(inserted()).toEqual([["hl", 2, 6, "key"]]));
    expect(press({ ...F1, repeat: true }).defaultPrevented).toBe(true);
    expect(press({ key: "F1" }).defaultPrevented).toBe(false);
    expect(press({ key: "h" }).defaultPrevented).toBe(false);
    expect(inserted()).toHaveLength(1);
  });

  it("chooses by place, and by the language of the open file", async () => {
    press(F1);
    await vi.waitFor(() => expect(inserted()).toHaveLength(1));
    mocks.inMath = true;
    press(F1);
    expect(inserted().at(-1)?.[0]).toBe("mathHl");
    useFilesStore.setState({ activePath: "main.typ" });
    press(F1);
    expect(inserted().at(-1)?.[0]).toBe("hl");
    useFilesStore.setState({ activePath: "notes.md" });
    expect(press(F1).defaultPrevented).toBe(false);
    expect(press({ key: "q", ctrlKey: true, altKey: true }).defaultPrevented).toBe(false);
    useFilesStore.setState({ activePath: "paper.qmd" });
    expect(press({ key: "q", ctrlKey: true, altKey: true }).defaultPrevented).toBe(true);
  });

  it("takes a fixed key of the editor, and never one of the app or of an action", () => {
    expect(press({ key: "F3", shiftKey: true }).defaultPrevented).toBe(true);
    expect(press({ key: "Enter", ctrlKey: true }).defaultPrevented).toBe(false);
    useShortcutStore.getState().setBinding("toggleDiffPanel", { key: "F1", shift: true });
    expect(press(F1).defaultPrevented).toBe(false);
    useShortcutStore.getState().resetAll();
    useActionStore.setState({ records: [{ ...testAction("a", [], { keys: "Shift-F1" }), source: "mine", changed: false }] });
    expect(press(F1).defaultPrevented).toBe(false);
  });

  it("works only while the document has the focus and can be changed", () => {
    expect(press(F1, document.getElementById("other") as HTMLElement).defaultPrevented).toBe(false);
    mocks.view.state.readOnly = true;
    expect(press(F1).defaultPrevented).toBe(false);
    useFilesStore.setState({ activePath: "notes.typ" });
    mocks.visualActive = true;
    expect(press(F1).defaultPrevented).toBe(false);
    expect(press(F1, mocks.visual.view.dom).defaultPrevented).toBe(true);
    mocks.visual.isEditable = false;
    expect(press(F1, mocks.visual.view.dom).defaultPrevented).toBe(false);
    mocks.visual.isEditable = true;
  });

  it("stops with its collection", () => {
    setLibrary(ENTRIES, ["mine"]);
    expect(snippetsForKey(new KeyboardEvent("keydown", F1))).toBeNull();
  });
});

describe("keys that are taken", () => {
  it("names who keeps them, and what a snippet takes over", () => {
    expect(keysKeptBy({ key: "Enter", mod: true })).toBe("Recompile");
    expect(keysKeptBy({ key: "z", mod: true })).toBe("Undo");
    expect(keysKeptBy({ key: "s", mod: true })).toBe("");
    expect(keysKeptBy({ key: "F3", shift: true })).toBeNull();
    // Closing a terminal works only in the terminal.
    expect(keysKeptBy({ key: "w", ctrl: true, shift: true })).toBeNull();
    // Reasoning effort works only in the assistant's message box.
    expect(keysKeptBy({ key: "t", ctrl: true })).toBeNull();
    expect(keysTakenFrom({ key: "F3", shift: true }, "any")).toBe("Find previous");
    expect(keysTakenFrom({ key: "e", mod: true, alt: true }, ["latex"])).toBe("Surround the selection with an environment");
    expect(keysTakenFrom({ key: "e", mod: true, alt: true }, ["typst"])).toBeNull();
  });

  it("leaves a key to the editor action that a keyboard profile gave it", () => {
    useEditorKeymapStore.getState().setKey("findPrevious", "Shift-F3");
    expect(keysKeptBy({ key: "F3", shift: true })).toBe("Find previous");
    expect(press({ key: "F3", shiftKey: true }).defaultPrevented).toBe(false);
  });

  it("finds a snippet with the same shortcut only where both work", () => {
    const { library } = useSnippetStore.getState();
    const record = (id: string) => library.byId(id) ?? expect.fail(id);
    expect(rivalForKeys(record("mathHl"), { key: "F1", shift: true })?.id).toBe("hl");
    expect(rivalForKeys(record("callout"), { key: "F1", shift: true })).toBeUndefined();
  });

  it("finds no rival for a draft limited to another environment", () => {
    setLibrary({ aligned: { body: "x", keys: "Shift-F1", languages: ["latex"], inEnvironments: ["align"] } });
    const rival = (limits: object) => rivalForKeys(draftScope({ ...newDraft("latex"), ...limits }), { key: "F1", shift: true })?.id;
    expect(rival({})).toBe("aligned");
    expect(rival({ inEnvironments: "align*, gather" })).toBe("aligned");
    expect(rival({ inEnvironments: "gather, multline" })).toBeUndefined();
    expect(rival({ notInEnvironments: "align" })).toBeUndefined();
  });

  it("imports only shortcuts that are free", () => {
    const taken = new Set<string>();
    expect(["Shift-F2", "Shift-F2", "Shift-F1", "Mod-Enter", "Shift-F3", "", "nonsense"].map((keys) => snippetKeysToImport(keys, taken))).toEqual(["Shift-F2", "", "", "", "", "", ""]);
    setLibrary({});
    expect(snippetKeysToImport("Shift-F3", taken)).toBe("Shift-F3");
  });
});
