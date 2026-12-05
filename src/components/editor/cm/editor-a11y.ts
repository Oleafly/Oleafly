import { type Command, EditorView, keymap, ViewPlugin } from "@codemirror/view";
import { type Extension, Prec } from "@codemirror/state";
import { forEachDiagnostic, nextDiagnostic, previousDiagnostic } from "@codemirror/lint";
import { announce } from "@/components/ui/announcer";
import { i18n } from "@/i18n";
import { builtInKeys } from "@/lib/built-in-keys";
import { keyText } from "@/lib/keyboard";
import { basename } from "@/lib/path-utils";

const hintIds = new WeakMap<EditorView, string>();
const tabFocus = new WeakMap<EditorView, boolean>();
let hintCount = 0;

function hintIdFor(view: EditorView): string {
  let id = hintIds.get(view);
  if (!id) {
    hintCount += 1;
    id = `cm-tab-hint-${hintCount}`;
    hintIds.set(view, id);
  }
  return id;
}

function tabExitHint(): string {
  return i18n.t(($) => $.editor.a11y.tabExit, {
    keys: builtInKeys("toggleTabFocusMode").map(keyText).join(" / "),
  });
}

const tabHint = ViewPlugin.define((view) => {
  const hint = document.createElement("span");
  hint.id = hintIdFor(view);
  hint.className = "sr-only";
  hint.textContent = tabExitHint();
  view.dom.appendChild(hint);
  return { destroy: () => hint.remove() };
});

const toggleTabFocus: Command = (view) => {
  const next = !(tabFocus.get(view) ?? false);
  tabFocus.set(view, next);
  view.setTabFocusMode(next);
  announce(next ? i18n.t(($) => $.editor.a11y.tabFocusOn) : i18n.t(($) => $.editor.a11y.tabFocusOff));
  return true;
};

function announceDiagnosticAtCursor(view: EditorView): void {
  const head = view.state.selection.main.head;
  let spoken: string | null = null;
  forEachDiagnostic(view.state, (diagnostic, from, to) => {
    if (spoken === null && from <= head && head <= Math.max(to, from)) {
      spoken = i18n.t(($) => $.editor.a11y.problem[diagnostic.severity], { message: diagnostic.message });
    }
  });
  if (spoken) announce(spoken);
}

function moveToDiagnostic(step: Command): Command {
  return (view) => {
    if (!step(view)) return false;
    announceDiagnosticAtCursor(view);
    return true;
  };
}

const accessibilityKeymap: Extension = Prec.high(
  keymap.of([
    ...builtInKeys("toggleTabFocusMode").map((key) => ({ key, run: toggleTabFocus })),
    ...builtInKeys("nextDiagnostic").map((key) => ({ key, run: moveToDiagnostic(nextDiagnostic) })),
    ...builtInKeys("previousDiagnostic").map((key) => ({ key, run: moveToDiagnostic(previousDiagnostic) })),
  ]),
);

export const editorAccessibility: Extension = [
  tabHint,
  EditorView.contentAttributes.of((view) => ({ "aria-describedby": hintIdFor(view) })),
  accessibilityKeymap,
];

export function editorAccessibleName(path: string | null): Extension {
  const label = path
    ? i18n.t(($) => $.editor.a11y.editorLabel, { file: basename(path) })
    : i18n.t(($) => $.editor.a11y.editor);
  return EditorView.contentAttributes.of({ "aria-label": label });
}
