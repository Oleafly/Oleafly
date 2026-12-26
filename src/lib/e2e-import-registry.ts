import { E2E_HOOKS } from "@/lib/e2e-flags";

const registry: Record<string, () => Promise<unknown>> = !E2E_HOOKS ? {} : {
  "/src/lib/acp.ts": () => import("@/lib/acp"),
  "/src/components/editor/cm/controller.ts": () => import("@/components/editor/cm/controller"),
  "/src/components/editor/SymbolPicker.tsx": () => import("@/components/editor/SymbolPicker"),
  "/src/components/editor/wysiwyg/controller.ts": () =>
    import("@/components/editor/wysiwyg/controller"),
  "/src/features/project-import.ts": () => import("@/features/project-import"),
  "/src/features/table-import.ts": () => import("@/features/table-import"),
  "/src/store/table-import.ts": () => import("@/store/table-import"),
  "/src/store/home-view.ts": () => import("@/store/home-view"),
  "/src/components/ai/tabs/agent-tabs.ts": () => import("@/components/ai/tabs/agent-tabs"),
  "/src/components/ai/tabs/agent-tab-keys.ts": () => import("@/components/ai/tabs/agent-tab-keys"),
  "/src/components/ai/acp/acp-warm.ts": () => import("@/components/ai/acp/acp-warm"),
  "/src/store/acp-sessions.ts": () => import("@/store/acp-sessions"),
  "/packages/pdf-to-latex/src/index.ts": () => import("@oleafly/pdf-to-latex"),
  "/packages/pdf-to-latex/src/pdf-adapter.ts": () => import("../../packages/pdf-to-latex/src/pdf-adapter"),
  "/src/features/citation.ts": () => import("@/features/citation"),
  "/src/features/equation-export.ts": () => import("@/features/equation-export"),
  "/src/features/synctex.ts": () => import("@/features/synctex"),
  "/src/features/collab/live/peer-hue.ts": () => import("@/features/collab/live/peer-hue"),
  "/src/lib/ai-model-state.ts": () => import("@/lib/ai-model-state"),
  "/src/lib/ai-providers.ts": () => import("@/lib/ai-providers"),
  "/src/lib/aux-numbers.ts": () => import("@/lib/aux-numbers"),
  "/src/lib/compile-checkpoint.ts": () => import("@/lib/compile-checkpoint"),
  "/src/lib/dictionary.ts": () => import("@/lib/dictionary"),
  "/src/lib/e2e-probe.ts": () => import("@/lib/e2e-probe"),
  "/src/lib/editor-mutation-lease.ts": () => import("@/lib/editor-mutation-lease"),
  "/src/lib/mcp-bridge.ts": () => import("@/lib/mcp-bridge"),
  "/src/lib/preview-window.ts": () => import("@/lib/preview-window"),
  "/src/lib/project-intelligence/current.ts": () => import("@/lib/project-intelligence/current"),
  "/src/lib/proofreading/client.ts": () => import("@/lib/proofreading/client"),
  "/src/lib/proofreading/hunspell.ts": () => import("@/lib/proofreading/hunspell"),
  "/src/lib/research-tasks.ts": () => import("@/lib/research-tasks"),
  "/src/lib/tauri.ts": () => import("@/lib/tauri"),
  "/src/lib/tex-root.ts": () => import("@/lib/tex-root"),
  "/src/lib/tauri-collab.ts": () => import("@/lib/tauri-collab"),
  "/src/lib/typst-universe.ts": () => import("@/lib/typst-universe"),
  "/src/lib/window-events.ts": () => import("@/lib/window-events"),
  "/src/lib/wordcount.ts": () => import("@/lib/wordcount"),
  "/src/store/chats.ts": () => import("@/store/chats"),
  "/src/store/citation.ts": () => import("@/store/citation"),
  "/src/store/compile.ts": () => import("@/store/compile"),
  "/src/store/editor-keymap.ts": () => import("@/store/editor-keymap"),
  "/src/store/engine.ts": () => import("@/store/engine"),
  "/src/store/engine-picker.ts": () => import("@/store/engine-picker"),
  "/src/store/files.ts": () => import("@/store/files"),
  "/src/store/import.ts": () => import("@/store/import"),
  "/src/store/inlineEdit.ts": () => import("@/store/inlineEdit"),
  "/src/store/notes-view.ts": () => import("@/store/notes-view"),
  "/src/store/overleaf-import.ts": () => import("@/store/overleaf-import"),
  "/src/store/preflight.ts": () => import("@/store/preflight"),
  "/src/store/project-analysis.ts": () => import("@/store/project-analysis"),
  "/src/features/actions/runs.ts": () => import("@/features/actions/runs"),
  "/src/features/actions/store.ts": () => import("@/features/actions/store"),
  "/src/store/project-index.ts": () => import("@/store/project-index"),
  "/src/store/proofreading.ts": () => import("@/store/proofreading"),
  "/src/store/quick-capture.ts": () => import("@/store/quick-capture"),
  "/src/store/research-tasks.ts": () => import("@/store/research-tasks"),
  "/src/store/settings.ts": () => import("@/store/settings"),
  "/src/store/tours.ts": () => import("@/store/tours"),
  "/src/store/typst-forms.ts": () => import("@/store/typst-forms"),
  "/src/store/visual-mode.ts": () => import("@/store/visual-mode"),
  "/packages/editor/src/bibtex-linter.ts": () => import("../../packages/editor/src/bibtex-linter"),
  "/packages/editor/src/controller.ts": () => import("../../packages/editor/src/controller"),
  "/packages/editor/src/index.ts": () => import("@oleafly/editor"),
  "/packages/editor/src/latex-linter.ts": () => import("../../packages/editor/src/latex-linter"),
  "/packages/preflight/src/doc-type.ts": () => import("../../packages/preflight/src/doc-type"),
  "/packages/wysiwyg/src/latex/serialize.ts": () => import("../../packages/wysiwyg/src/latex/serialize"),
};

export function registerE2EImports() {
  (
    window as unknown as { __oleaflyE2EImport?: (path: string) => Promise<unknown> }
  ).__oleaflyE2EImport = (path: string) => {
    const load = registry[path];
    if (!load) {
      return Promise.reject(
        new Error(`e2e import registry has no entry for ${path}; add it to e2e-import-registry.ts`),
      );
    }
    return load();
  };
}
