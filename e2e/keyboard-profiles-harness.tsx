import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { prepareHarnessI18n } from "./harness-i18n";
import "/src/styles/globals.css";

const params = new URLSearchParams(window.location.search);
const platform = params.get("platform");
if (platform) Object.defineProperty(navigator, "platform", { value: platform, configurable: true });

type Editors = { name: string; files: { profile: string | null; text: string }[] }[];

const calls: { command: string; args: unknown }[] = [];
const fixture = { editors: [] as Editors, picked: null as { name: string; text: string } | null, savePath: "C:/keys/profile.json" };
const LATEX = "\\documentclass{article}\n\\begin{document}\nalpha beta\ngamma\n\\end{document}\n";
const file = params.get("file") ?? "main.tex";

const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
  find_vscode_keybindings: () => fixture.editors,
  pick_settings_file: () => fixture.picked,
  pick_save_path: () => fixture.savePath,
  list_projects: () => [],
};

// Tauri's dialog plugin makes this one async, and the app then asks in a dialog of its own.
window.confirm = (async () => false) as unknown as typeof window.confirm;
mockWindows("main");
mockIPC(
  (command, args) => {
    calls.push({ command, args });
    return handlers[command]?.((args ?? {}) as Record<string, unknown>) ?? null;
  },
  { shouldMockEvents: true },
);

await prepareHarnessI18n((params.get("lang") ?? "en") as Parameters<typeof prepareHarnessI18n>[0]);
const [{ createRoot }, { loadNamespace }, sections, editor, controller, hosts, theme, files, settings, shortcuts, react] = await Promise.all([
  import("react-dom/client"),
  import("/src/i18n"),
  import("/src/components/settings/ShortcutsSection"),
  import("/src/components/editor/CodeMirrorEditor"),
  import("/src/components/editor/cm/controller"),
  Promise.all([import("/src/components/ui/confirm-host"), import("/src/components/ui/sonner"), import("/src/components/ui/announcer")]),
  import("/src/lib/theme"),
  import("/src/store/files"),
  import("/src/store/settings"),
  import("/src/store/shortcuts"),
  import("react"),
]);
await loadNamespace("settingsFile");
theme.applyTheme(params.get("theme") === "dark" ? "dark" : "light");

const text = file.endsWith(".typ") ? "alpha beta\ngamma\n" : file.endsWith(".md") ? "alpha beta\n\ngamma\n" : LATEX;
files.useFilesStore.setState((state) => ({
  projectId: "harness",
  activePath: file,
  openTabs: [file],
  files: { ...state.files, [file]: { ...state.files[file], path: file, content: text } as never },
  setContent: () => undefined,
  saveActive: async () => undefined as never,
}));
settings.useSettingsStore.setState({ notes: params.get("notes") === "1", spellcheck: false, harper: false });

const h = react.createElement;
const [{ ConfirmHost }, sonner, announcer] = hosts;
createRoot(document.getElementById("root") as HTMLElement).render(
  h(
    "div",
    { className: "mx-auto max-w-4xl space-y-6 p-6" },
    params.get("editor") === "0"
      ? null
      : h("div", { "data-testid": "editor", className: "h-56 overflow-hidden rounded-lg border" }, h(editor.CodeMirrorEditor)),
    h(sections.ShortcutsSection),
    h(ConfirmHost),
    h(sonner.Toaster),
    h(announcer.Announcer),
  ),
);

Object.assign(window, {
  __calls: calls,
  __keys: {
    fixture,
    text: () => controller.getEditorView()?.state.doc.toString(),
    selected: () => {
      const view = controller.getEditorView();
      return view ? view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) : null;
    },
    restore: () => {
      const view = controller.getEditorView();
      if (!view) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
      view.focus();
    },
    select: (needle: string, caret = false) => {
      const view = controller.getEditorView();
      if (!view) return;
      const from = view.state.doc.toString().indexOf(needle);
      view.dispatch({ selection: { anchor: caret ? from + needle.length : from, head: from + needle.length } });
      view.focus();
    },
    binding: (id: string) => shortcuts.useShortcutStore.getState().bindings[id as never],
  },
});
document.body.dataset.fixtureState = "mounted";
