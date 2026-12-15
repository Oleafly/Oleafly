import { CodeMirror, Vim } from "@replit/codemirror-vim";
import { runHostClose, runHostSave } from "./host-save";

// codemirror-vim's built-in :write/:w command calls this CM5-compatible save
// hook. Route it back to the host that owns the EditorView so the reusable
// editor package does not need to know about the app's file store.
CodeMirror.commands.save = (cm: CodeMirror) => {
  runHostSave(cm.cm6);
};

const saveAndClose = (cm: CodeMirror) => {
  runHostSave(cm.cm6);
  runHostClose(cm.cm6);
};

Vim.defineEx("quit", "q", (cm: CodeMirror) => {
  runHostClose(cm.cm6);
});
Vim.defineEx("wq", "wq", saveAndClose);
Vim.defineEx("xit", "x", saveAndClose);
