import type { EditorView } from "@codemirror/view";
import { type CodeMirrorV, getCM, Vim } from "@replit/codemirror-vim";
import { vimOwnsInput } from "../latex-structure-commands";

/** A snippet with something to fill in needs insert mode: in normal mode the next letter would be a command. */
export function startTypingInVim(view: EditorView): void {
  if (!vimOwnsInput(view)) return;
  const cm = getCM(view);
  if (!cm?.state.vim) return;
  const selection = view.state.selection;
  if (cm.state.vim.visualMode) Vim.exitVisualMode(cm as CodeMirrorV, false);
  Vim.handleKey(cm, "i", "mapping");
  // Both steps move the cursor the way Vim does, away from the text the snippet is for.
  view.dispatch({ selection });
}
