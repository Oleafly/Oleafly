import { undo } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import { createElement, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { CodeMirrorEditor, type EditorHost } from "/packages/editor/src/CodeMirrorEditor.tsx";
import { getEditorView } from "/packages/editor/src/controller.ts";
import { setEditorTranslator } from "/packages/editor/src/messages.ts";
import { setEditorEndRoom } from "/packages/editor/src/scroll-surface.ts";
import { stickyScrollFor } from "/packages/editor/src/sticky-scroll.ts";
import { englishEditorMessage } from "/packages/editor/src/test-messages.ts";
import { loadTypstParser } from "/packages/editor/src/typst.ts";
import { NameDialog } from "/src/components/ui/name-dialog.tsx";
import { lineChanges, linesOf } from "/src/lib/line-changes.ts";
import { provideTestCatalogs } from "/packages/i18n-contract/src/testing.ts";
import editorTexts from "/src/i18n/locales/en/editor.json";
import "/src/styles/globals.css";

type Settings = ReturnType<EditorHost["useSettings"]>;

interface Fixture {
  files: Record<string, string>;
  path: string;
  version: number;
  settings: Settings;
}

interface MountOptions {
  settings?: Partial<Settings>;
  width?: number;
  height?: number;
  dark?: boolean;
  room?: string;
  open?: string;
}

const SETTINGS: Settings = {
  keymap: "default",
  spellcheck: false,
  harper: false,
  editorTheme: "system",
  tabSize: 4,
  lineWrap: true,
  autocomplete: false,
  autoCloseBrackets: true,
  cursorBlinking: "off",
  highlightCurrentLine: true,
  cursorHeight: "text",
  ghostCompletion: false,
  stickyScroll: false,
  mathPreview: false,
};

let fixture: Fixture = { files: {}, path: "", version: 0, settings: SETTINGS };
let opened: Record<string, string[]> = {};
const listeners = new Set<() => void>();
const useFixture = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => fixture,
  );

function change(next: Partial<Fixture>): void {
  fixture = { ...fixture, ...next };
  flushSync(() => {
    for (const listener of listeners) listener();
  });
}

const host: EditorHost = {
  t: englishEditorMessage,
  stickyScroll: stickyScrollFor,
  useActivePath: () => useFixture().path,
  getActivePath: () => fixture.path,
  useDocVersion: () => useFixture().version,
  useCompletionSyntax: () => null,
  getContent: (path) => fixture.files[path] ?? "",
  setContent: (path, content) => {
    fixture = { ...fixture, files: { ...fixture.files, [path]: content } };
  },
  lineChanges: {
    changes: (path, doc) => lineChanges(opened[path] ?? [], doc.toJSON()),
    subscribe: () => () => {},
  },
  useSettings: () => useFixture().settings,
  useVisualMode: () => false,
  useEditorKeymap: () => ({}),
  useLintRefreshDeps: () => [],
};

let root: Root | null = null;

function view(): EditorView {
  const current = getEditorView();
  if (!current) throw new Error("no editor is mounted");
  return current;
}

function settled(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function mount(files: Record<string, string>, options: MountOptions = {}): Promise<void> {
  root?.unmount();
  const element = document.getElementById("host");
  if (!element) throw new Error("host is missing");
  const path = options.open ?? Object.keys(files)[0];
  if (Object.keys(files).some((name) => name.endsWith(".typ"))) await loadTypstParser();
  element.style.width = `${options.width ?? 900}px`;
  element.style.height = `${options.height ?? 640}px`;
  document.documentElement.classList.toggle("dark", options.dark ?? false);
  opened = Object.fromEntries(Object.entries(files).map(([name, content]) => [name, linesOf(content)]));
  fixture = { files, path, version: fixture.version + 1, settings: { ...SETTINGS, ...options.settings } };
  root = createRoot(element);
  root.render(createElement(CodeMirrorEditor, { active: true, host }));
  while (!getEditorView()) await settled();
  if (options.room) setEditorEndRoom(view(), options.room);
  ensureSyntaxTree(view().state, view().state.doc.length, 5_000);
  view().dispatch({});
  await document.fonts.ready;
  await new Promise((resolve) => setTimeout(resolve, 60));
  await settled();
}

async function set(settings: Partial<Settings>): Promise<void> {
  change({ settings: { ...fixture.settings, ...settings } });
  await new Promise((resolve) => setTimeout(resolve, 30));
  await settled();
}

async function open(path: string): Promise<void> {
  change({ path });
  await settled();
}

function NameBox() {
  const [open, setOpen] = useState(true);
  const [value, onChange] = useState("");
  const onClose = () => setOpen(false);
  const texts = { title: "Name", titleId: "name-box", placeholder: "New name", submitLabel: "Save", closeLabel: "Close" };
  return createElement(NameDialog, { ...texts, open, value, onChange, onClose, onSubmit: onClose, submitIcon: null });
}

async function askName(): Promise<void> {
  createRoot(document.body.appendChild(document.createElement("div"))).render(createElement(NameBox));
  await settled();
}

provideTestCatalogs({ editor: editorTexts.package });
setEditorTranslator(englishEditorMessage);
Object.assign(window, { __aids: { mount, set, open, view, settled, askName, undo: () => undo(view()) } });
document.body.dataset.fixtureState = "mounted";
