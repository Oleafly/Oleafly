import { isHistoryKey } from "@/lib/built-in-keys";
import { actionsMeet, type KeyAction } from "@/lib/keymap-conflicts";
import { canonicalChord, keyPlatform } from "@/lib/keyboard";
import type { EditorKeyBindings, EditorKeyId } from "@/store/editor-keymap";
import { isValidEditorKey, normalizeEditorKey, originalEditorKeys } from "@/store/editor-keymap";
import { isValidAppKey, type KeymapSource } from "@/store/keymap-profiles";
import {
  bindingFromKey,
  bindingKey,
  originalBindings,
  reservedShortcutAction,
  SHORTCUT_DEFINITIONS,
  type ShortcutId,
} from "@/store/shortcuts";

const app = (id: ShortcutId): KeyAction => ({ kind: "app", id });
const editor = (id: EditorKeyId): KeyAction => ({ kind: "editor", id });

/** VS Code's own commands and LaTeX Workshop's, by the Oleafly action that does the same. */
const ACTIONS: ReadonlyMap<string, KeyAction> = new Map([
  ["workbench.action.showCommands", app("commandPalette")],
  ["workbench.action.findInFiles", app("searchDocuments")],
  ["workbench.view.search", app("searchDocuments")],
  ["workbench.action.openGlobalKeybindings", app("shortcutReference")],
  ["workbench.action.openSettings", app("openSettings")],
  ["workbench.action.terminal.toggleTerminal", app("toggleTerminal")],
  ["workbench.action.terminal.new", app("newTerminal")],
  ["workbench.action.terminal.kill", app("closeTerminal")],
  ["workbench.action.terminal.killActiveTab", app("closeTerminal")],
  ["workbench.action.terminal.focusNext", app("nextTerminal")],
  ["workbench.action.terminal.focusPrevious", app("previousTerminal")],
  ["workbench.action.terminal.split", app("splitTerminalSideBySide")],
  ["workbench.action.toggleSidebarVisibility", app("toggleSidebar")],
  ["workbench.action.toggleAuxiliaryBar", app("toggleAssistant")],
  ["workbench.action.chat.open", app("toggleAssistant")],
  ["workbench.action.toggleZenMode", app("toggleZenMode")],
  ["workbench.action.files.openFolder", app("openFolder")],
  ["workbench.action.files.openFileFolder", app("openFolder")],
  ["workbench.action.files.openFolderViaWorkspace", app("openFolder")],
  ["workbench.action.newWindow", app("newWindow")],
  ["workbench.action.zoomIn", app("zoomIn")],
  ["workbench.action.zoomOut", app("zoomOut")],
  ["workbench.action.zoomReset", app("resetZoom")],
  ["workbench.action.nextEditor", app("nextTab")],
  ["workbench.action.nextEditorInGroup", app("nextTab")],
  ["workbench.action.previousEditor", app("previousTab")],
  ["workbench.action.previousEditorInGroup", app("previousTab")],
  ["workbench.action.focusNextPart", app("focusNextPart")],
  ["workbench.action.focusPreviousPart", app("focusPreviousPart")],
  ["copyFilePath", app("copyPath")],
  ["copyRelativeFilePath", app("copyRelativePath")],
  ["revealFileInOS", app("revealInFileManager")],
  ["latex-workshop.build", app("recompile")],
  ["latex-workshop.recipes", app("recompile")],
  ["latex-workshop.view", app("togglePreview")],
  ["latex-workshop.tab", app("togglePreview")],
  ["latex-workshop.synctex", app("forwardSync")],

  ["workbench.action.gotoLine", editor("gotoLine")],
  ["editor.action.transformToUppercase", editor("uppercase")],
  ["editor.action.transformToLowercase", editor("lowercase")],
  ["editor.action.transformToTitlecase", editor("titleCase")],
  ["editor.action.deleteLines", editor("deleteLine")],
  ["deleteAllRight", editor("deleteToLineEnd")],
  ["editor.action.duplicateSelection", editor("duplicate")],
  ["expandLineSelection", editor("selectLine")],
  ["editor.action.insertCursorAbove", editor("addCursorAbove")],
  ["editor.action.insertCursorBelow", editor("addCursorBelow")],
  ["editor.action.addSelectionToNextFindMatch", editor("selectNextOccurrence")],
  ["editor.action.nextMatchFindAction", editor("findNext")],
  ["editor.action.previousMatchFindAction", editor("findPrevious")],
  ["editor.action.startFindReplaceAction", editor("replace")],
  ["editor.action.marker.next", editor("nextProblem")],
  ["editor.action.marker.nextInFiles", editor("nextProblem")],
  ["editor.action.marker.prev", editor("previousProblem")],
  ["editor.action.marker.prevInFiles", editor("previousProblem")],
  ["editor.action.commentLine", editor("toggleComment")],
  ["editor.action.addCommentLine", editor("commentLine")],
  ["editor.action.removeCommentLine", editor("uncommentLine")],
  ["editor.action.indentLines", editor("indentMore")],
  ["editor.action.outdentLines", editor("indentLess")],
  ["editor.action.toggleTabFocusMode", editor("toggleTabFocus")],
  ["inlineChat.start", editor("askAi")],
  ["latex-workshop.shortcut.emph", editor("emphasis")],
  ["latex-workshop.shortcut.underline", editor("underline")],
  ["latex-workshop.shortcut.textsl", editor("slanted")],
  ["latex-workshop.shortcut.texttt", editor("typewriter")],
  ["latex-workshop.shortcut.textsc", editor("smallCaps")],
  ["latex-workshop.shortcut.textsf", editor("sansSerif")],
  ["latex-workshop.shortcut.item", editor("listItem")],
  ["latex-workshop.surround", editor("insertEnvironment")],
  ["latex-workshop.wrap-env", editor("insertEnvironment")],
  ["latex-workshop.close-env", editor("closeEnvironment")],
]);

interface Rule {
  readonly key: string;
  readonly command: string;
}

export type SkippedReason = "unknownCommand" | "keySequence" | "unusableKey";

export interface SkippedRule extends Rule {
  readonly reason: SkippedReason;
}

export interface ImportedKey {
  readonly action: KeyAction;
  /** "" is an action whose key was taken away. */
  readonly key: string;
}

export interface VscodeImport {
  readonly source: KeymapSource;
  readonly imported: readonly ImportedKey[];
  readonly skipped: readonly SkippedRule[];
}

function endOfString(text: string, start: number): number {
  let index = start + 1;
  while (index < text.length && text[index] !== '"') index += text[index] === "\\" ? 2 : 1;
  return index + 1;
}

function endOfComment(text: string, start: number): number | null {
  const line = text.startsWith("//", start);
  if (!line && !text.startsWith("/*", start)) return null;
  const end = text.indexOf(line ? "\n" : "*/", start + 2);
  if (end < 0) return text.length;
  return line ? end : end + 2;
}

function withoutLastComma(json: string): string {
  const trimmed = json.trimEnd();
  return trimmed.endsWith(",") ? trimmed.slice(0, -1) : json;
}

/** JSON as VS Code writes it: with comments, and a comma after the last item. */
export function parseJsonWithComments(text: string): unknown {
  let json = "";
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const afterComment = endOfComment(text, index);
    if (afterComment !== null) {
      index = afterComment;
      continue;
    }
    const next = char === '"' ? endOfString(text, index) : index + 1;
    if (char === "]" || char === "}") json = withoutLastComma(json);
    json += text.slice(index, next);
    index = next;
  }
  return JSON.parse(json.replace(/^\uFEFF/u, ""));
}

export function isVscodeKeybindings(value: unknown): value is unknown[] {
  return (
    Array.isArray(value) &&
    value.every((rule) => typeof (rule as Rule | null)?.key === "string" && typeof (rule as Rule).command === "string")
  );
}

const NAMED_KEYS: Readonly<Record<string, string>> = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  pageup: "PageUp",
  pagedown: "PageDown",
  home: "Home",
  end: "End",
  insert: "Insert",
  delete: "Delete",
  backspace: "Backspace",
  enter: "Enter",
  tab: "Tab",
  escape: "Escape",
  space: "Space",
  minus: "-",
  equal: "=",
  bracketleft: "[",
  bracketright: "]",
  backslash: "\\",
  semicolon: ";",
  quote: "'",
  backquote: "`",
  comma: ",",
  period: ".",
  slash: "/",
};

const SHIFTED: Readonly<Record<string, string>> = {
  "`": "~", "1": "!", "2": "@", "3": "#", "4": "$", "5": "%", "6": "^", "7": "&", "8": "*", "9": "(", "0": ")",
  "-": "_", "=": "+", "[": "{", "]": "}", "\\": "|", ";": ":", "'": '"', ",": "<", ".": ">", "/": "?",
};

function keyName(raw: string): string | null {
  // "[KeyK]" names the key by its place on the keyboard.
  const code = /^\[(.+)\]$/u.exec(raw)?.[1];
  const name = (code ?? raw).toLowerCase().replace(/^(?:key|digit|arrow)(?=.)/u, "");
  if (name.length === 1) return name;
  if (/^f\d{1,2}$/u.test(name)) return name.toUpperCase();
  return NAMED_KEYS[name] ?? null;
}

/** "ctrl+shift+m" as the app writes it, or null for a key it has no name for. */
export function chordFromVscode(raw: string): string | null {
  const parts = raw.trim().split(/\+(?!$)/u);
  const key = keyName(parts.pop() ?? "");
  if (!key) return null;
  const mac = keyPlatform() === "mac";
  const modifiers = new Set<string>();
  for (const part of parts) {
    const name = part.toLowerCase();
    if (name === "ctrl") modifiers.add(mac ? "Ctrl" : "Mod");
    else if (name === "cmd" && mac) modifiers.add("Mod");
    else if (name === "alt" || name === "option") modifiers.add("Alt");
    else if (name === "shift") modifiers.add("Shift");
    else return null;
  }
  return [...["Mod", "Ctrl", "Alt", "Shift"].filter((modifier) => modifiers.has(modifier)), key].join("-");
}

// An app shortcut is compared with the character typed, so Shift with "/" is "?".
function appKey(chord: string): string {
  const key = chord.slice(chord.lastIndexOf("-", chord.length - 2) + 1);
  const shifted = /(?:^|-)Shift-/u.test(chord) ? SHIFTED[key] : undefined;
  return shifted ? `${chord.slice(0, chord.length - key.length)}${shifted}` : chord;
}

function usableKey(action: KeyAction, chord: string): string | null {
  const key = action.kind === "app" ? appKey(chord) : normalizeEditorKey(chord);
  const valid = action.kind === "app" ? isValidAppKey(key) : isValidEditorKey(key);
  return valid && !isHistoryKey(key) && !reservedShortcutAction(bindingFromKey(key)) ? key : null;
}

function originalKeyOf(action: KeyAction): string {
  return action.kind === "app" ? bindingKey(originalBindings("oleafly")[action.id]) : originalEditorKeys("oleafly")[action.id];
}

const idOf = ({ kind, id }: KeyAction) => `${kind}:${id}`;

// "-command" takes VS Code's own key away, which only matters here when
// Oleafly uses the same one.
function removeKey(keys: Map<string, ImportedKey>, { key: raw, command }: Rule): void {
  const action = ACTIONS.get(command.slice(1));
  const chord = chordFromVscode(raw);
  if (!action || !chord || keys.has(idOf(action))) return;
  if (canonicalChord(chord) === canonicalChord(originalKeyOf(action))) keys.set(idOf(action), { action, key: "" });
}

function addKey(keys: Map<string, ImportedKey>, { key: raw, command }: Rule): SkippedReason | null {
  const action = ACTIONS.get(command);
  if (!action) return "unknownCommand";
  if (/\s/u.test(raw.trim())) return "keySequence";
  const chord = chordFromVscode(raw);
  const key = chord && usableKey(action, chord);
  if (!key) return "unusableKey";
  // A later rule wins in VS Code, both for the same command and for the same key.
  for (const [id, other] of keys) {
    if (other.key && canonicalChord(other.key) === canonicalChord(key) && actionsMeet(other.action, action)) keys.delete(id);
  }
  keys.delete(idOf(action));
  keys.set(idOf(action), { action, key });
  return null;
}

/**
 * Turns the rules someone added in VS Code into changes on top of Oleafly's own
 * keys, which already follow VS Code. An action that had an imported key before
 * gives it up, as it would in VS Code.
 */
export function readVscodeKeybindings(rules: readonly unknown[]): VscodeImport {
  const keys = new Map<string, ImportedKey>();
  const skipped: SkippedRule[] = [];
  for (const { key, command } of rules as readonly Rule[]) {
    if (command.startsWith("-")) removeKey(keys, { key, command });
    else {
      const reason = addKey(keys, { key, command });
      if (reason) skipped.push({ key, command, reason });
    }
  }
  const imported = [...keys.values()];
  const changes = { app: {} as Partial<Record<ShortcutId, string>>, editor: {} as Partial<EditorKeyBindings> };
  const put = (action: KeyAction, key: string) => {
    if (action.kind === "app") changes.app[action.id] = key;
    else changes.editor[action.id] = key;
  };
  const originals = [
    ...SHORTCUT_DEFINITIONS.map(({ id }) => app(id)),
    ...(Object.keys(originalEditorKeys("oleafly")) as EditorKeyId[]).map(editor),
  ].filter((action) => !keys.has(idOf(action)));
  for (const action of originals) {
    const original = canonicalChord(originalKeyOf(action));
    const lost = imported.some(
      (each) => each.key && canonicalChord(each.key) === original && actionsMeet(each.action, action),
    );
    if (original && lost) put(action, "");
  }
  for (const { action, key } of imported) put(action, key);
  return { source: { base: "oleafly", ...changes }, imported, skipped };
}
