import type { EditorState } from "@codemirror/state";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { setMathPreviewMacros } from "@oleafly/editor/visual/math-preview-macros";
import { latexMathMacros } from "@/lib/project-intelligence/analyze-file";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";

const LATEX_SOURCE = /\.(?:tex|latex|ltx|sty|cls)$/i;
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)\s*(?:\r?\n|$)/u;
const SETTLE_MS = 400;

function projectMacros(activePath: string, activeText: string): Record<string, string> {
  if (!LATEX_SOURCE.test(activePath)) {
    const header = FRONT_MATTER.exec(activeText)?.[1];
    return header ? latexMathMacros(header) : {};
  }
  const { mainDoc } = useFilesStore.getState();
  const texts = { ...useIndexStore.getState().texts, [activePath]: activeText };
  const paths = Object.keys(texts)
    .filter((path) => LATEX_SOURCE.test(path))
    .sort((left, right) => Number(right === mainDoc) - Number(left === mainDoc) || left.localeCompare(right));
  return Object.assign({}, ...paths.map((path) => latexMathMacros(texts[path] ?? "")));
}

function sameMacros(left: Readonly<Record<string, string>>, right: Readonly<Record<string, string>>): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

export function mathPreviewMacrosFromProject() {
  return ViewPlugin.fromClass(
    class {
      private macros: Readonly<Record<string, string>> = {};
      private timer: ReturnType<typeof setTimeout> | null = null;
      private readonly unsubscribe: () => void;

      constructor(private readonly view: EditorView) {
        this.unsubscribe = useIndexStore.subscribe((state, previous) => {
          if (state.texts !== previous.texts) this.schedule();
        });
        this.schedule();
      }

      update(update: ViewUpdate) {
        if (update.docChanged) this.schedule();
      }

      private schedule() {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = null;
          this.refresh(this.view.state);
        }, SETTLE_MS);
      }

      private refresh(state: EditorState) {
        const path = useFilesStore.getState().activePath;
        if (!path || !this.view.dom.isConnected) return;
        const next = projectMacros(path, state.doc.toString());
        if (sameMacros(next, this.macros)) return;
        this.macros = next;
        this.view.dispatch({ effects: setMathPreviewMacros.of(next) });
      }

      destroy() {
        this.unsubscribe();
        if (this.timer !== null) clearTimeout(this.timer);
      }
    },
  );
}
