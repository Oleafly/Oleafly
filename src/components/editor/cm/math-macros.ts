import type { Extension } from "@codemirror/state";
import { type EditorView, ViewPlugin } from "@codemirror/view";
import { mathMacrosField, mathMacrosIn, setMathMacros } from "@oleafly/editor/math-macros";
import { mathMacrosForPath } from "@/lib/math-macros";
import { useIndexStore } from "@/store/project-index";

const IDLE_MS = 300;

class MathMacroSync {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly stop: () => void;

  constructor(
    private readonly view: EditorView,
    private readonly path: string,
  ) {
    this.stop = useIndexStore.subscribe((state, previous) => {
      if (state.texts !== previous.texts || state.intelligenceState.data !== previous.intelligenceState.data) {
        this.schedule(IDLE_MS);
      }
    });
    this.schedule(0);
  }

  destroy(): void {
    this.stop();
    if (this.timer !== null) clearTimeout(this.timer);
  }

  private schedule(delay: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.view.composing) {
        this.schedule(IDLE_MS);
        return;
      }
      const macros = mathMacrosForPath(this.path);
      if (macros !== mathMacrosIn(this.view.state)) this.view.dispatch({ effects: setMathMacros.of(macros) });
    }, delay);
  }
}

export function projectMathMacros(path: string): Extension {
  return [
    mathMacrosField.init(() => mathMacrosForPath(path)),
    ViewPlugin.define((view) => new MathMacroSync(view, path)),
  ];
}
