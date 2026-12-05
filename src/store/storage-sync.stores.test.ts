// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSnippetStore } from "@/features/snippets/store";
import { useDictionary } from "@/lib/dictionary";
import { installStorageSync } from "@/lib/storage-sync";
import { createAiToolSettingsStore, useAiToolSettingsStore } from "./ai-tool-settings";
import { useAssistantRuntimeStore } from "./assistant-runtime";
import { useCloudStore } from "./cloud";
import { useCompileRootStore } from "./compile-root";
import { useDiffStore } from "./diff";
import { useEditorKeymapStore } from "./editor-keymap";
import { useFavoritesStore } from "./favorites";
import { useLiteratureLibraryStore } from "./literature";
import { useNoteTabsStore } from "./note-tabs";
import { useNotesPrefsStore } from "./notes-prefs";
import { useOverleafImportStore } from "./overleaf-import";
import { useProjectColorsStore } from "./project-colors";
import { useQuickCaptureStore } from "./quick-capture";
import { useSearchModeStore } from "./search-modes";
import { useShortcutStore } from "./shortcuts";
import { createTourState, useTourStore } from "./tours";
import { useTypstVariantStore } from "./typst-variant";

function changeElsewhere(write: () => void, ...keys: string[]): number {
  write();
  const writes = vi.spyOn(Storage.prototype, "setItem");
  for (const key of keys) window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
  const written = writes.mock.calls.length;
  writes.mockRestore();
  return written;
}

let uninstall: () => void = () => {};

beforeEach(() => {
  localStorage.clear();
  uninstall = installStorageSync(window);
});

afterEach(() => uninstall());

describe("stores following another window", () => {
  it("reload persisted stores without saving them again", () => {
    const heard = vi.fn();
    window.addEventListener("oleafly:proofreading-settings-changed", heard);

    const written = changeElsewhere(
      () => {
        createAiToolSettingsStore(localStorage).getState().setToolEnabled("web_search", false);
        localStorage.setItem(
          "oleafly.assistant-runtime.v1",
          JSON.stringify({ state: { runtime: "acp", runtimeByScope: { "note:1": "acp" } }, version: 0 }),
        );
        localStorage.setItem(
          "oleafly.dictionary",
          JSON.stringify({ state: { global: ["Oleafly"], ignored: { p1: ["tectonic"] } }, version: 0 }),
        );
      },
      "oleafly.ai-tools",
      "oleafly.assistant-runtime.v1",
      "oleafly.dictionary",
    );
    window.removeEventListener("oleafly:proofreading-settings-changed", heard);

    expect(written).toBe(0);
    expect(useAiToolSettingsStore.getState().enabledByName).toEqual({ web_search: false });
    expect(useAssistantRuntimeStore.getState()).toMatchObject({ runtime: "acp", runtimeByScope: { "note:1": "acp" } });
    expect(useDictionary.getState()).toMatchObject({ global: ["Oleafly"], ignored: { p1: ["tectonic"] } });
    expect(heard).toHaveBeenCalledOnce();
  });

  it("keeps the tour running here when another window finishes a different one", () => {
    expect(useTourStore.getState().restart("home", 1)).toBe(true);

    changeElsewhere(() => createTourState(localStorage).getState().complete("workspace"), "oleafly.tours");

    expect(useTourStore.getState()).toMatchObject({ activeTourId: "home", activeStepIndex: 1 });
    expect(useTourStore.getState().tours.workspace.status).toBe("completed");
    useTourStore.getState().stop();
  });

  it("re-read shortcuts, editor keys and Typst variants", () => {
    const bindings = { ...useShortcutStore.getState().bindings, openSettings: { key: "k", mod: true } };

    const written = changeElsewhere(
      () => {
        localStorage.setItem("oleafly.shortcuts", JSON.stringify(bindings));
        localStorage.setItem("oleafly.editorKeymap", JSON.stringify({ ...useEditorKeymapStore.getState().keys, toggleComment: "" }));
        localStorage.setItem("oleafly.typstVariants", JSON.stringify({ p1: "paper" }));
      },
      "oleafly.shortcuts",
      "oleafly.editorKeymap",
      "oleafly.typstVariants",
    );

    expect(written).toBe(0);
    expect(useShortcutStore.getState().bindings.openSettings).toEqual({ key: "k", mod: true });
    expect(useEditorKeymapStore.getState().keys.toggleComment).toBe("");
    expect(useTypstVariantStore.getState().selections).toEqual({ p1: "paper" });
  });

  it("re-read the library, Notes, compile and import choices", () => {
    const citation = { id: "doi:1", record: { title: "Paper" }, bibtex: "@article{a}", savedAt: 1 };
    const stored: Record<string, unknown> = {
      "oleafly.favorites": ["p1"],
      "oleafly.projectColors": { p1: "#ff0000" },
      "oleafly.literature-library.v1": [citation],
      "oleafly.diffMode": "unified",
      "oleafly.search.modes": { notes: "exact", files: "ranked" },
      "oleafly:compile:follow-open-file": false,
      "oleafly.notes.quickCapture": false,
      "oleafly.cloudSync.auto": "off",
      "oleafly.overleaf.importLayout": "grid",
      "oleafly.notes.editAsMarkdown": ["p1\u0000a.md"],
      "oleafly.snippets.uses": { frac: 3 },
      "oleafly.notes.prefs": { state: { homeLayout: "list", favorites: ["n1"] }, version: 1 },
    };
    const raw = (value: unknown) => (typeof value === "boolean" ? (value ? "1" : "0") : typeof value === "string" ? value : JSON.stringify(value));

    const written = changeElsewhere(
      () => {
        for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, raw(value));
      },
      ...Object.keys(stored),
    );

    expect(written).toBe(0);
    expect(useFavoritesStore.getState().favs).toEqual(["p1"]);
    expect(useProjectColorsStore.getState().colors).toEqual({ p1: "#ff0000" });
    expect(useLiteratureLibraryStore.getState().saved).toEqual([citation]);
    expect(useDiffStore.getState().mode).toBe("unified");
    expect(useSearchModeStore.getState()).toMatchObject({ notes: "exact", files: "ranked" });
    expect(useCompileRootStore.getState().followOpenFile).toBe(false);
    expect(useQuickCaptureStore.getState().enabled).toBe(false);
    expect(useCloudStore.getState().autoSync).toBe(false);
    expect(useOverleafImportStore.getState().layout).toBe("grid");
    expect(useNoteTabsStore.getState().markdown).toEqual({ "p1\u0000a.md": true });
    expect(useSnippetStore.getState().useCounts).toEqual({ frac: 3 });
    expect(useNotesPrefsStore.getState()).toMatchObject({ homeLayout: "list", favorites: ["n1"] });
  });
});
