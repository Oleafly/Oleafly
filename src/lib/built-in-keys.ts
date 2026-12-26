import { canonicalChord, keyPlatform, type KeyPlatform } from "@/lib/keyboard";

export type BuiltInKeyCategory = "editor" | "codeIntelligence" | "pdf" | "notes";
export type BuiltInKeyLanguage = "latex" | "typst" | "markdown";

type KeySpec = string | Readonly<Partial<Record<"key" | KeyPlatform, string>>>;

interface BuiltInKeyDefinition {
  readonly category: BuiltInKeyCategory;
  readonly keys: readonly KeySpec[];
  readonly languages?: readonly BuiltInKeyLanguage[];
}

function group(category: BuiltInKeyCategory, languages?: readonly BuiltInKeyLanguage[]) {
  return (...keys: KeySpec[]): BuiltInKeyDefinition => ({ category, keys, languages });
}

const editor = group("editor");
const source = group("editor", ["latex", "typst"]);
const latex = group("editor", ["latex"]);
const typst = group("editor", ["typst"]);
const markdown = group("editor", ["markdown"]);
const intelligence = group("codeIntelligence");
const pdf = group("pdf");
const notes = group("notes");

export const BUILT_IN_KEYS = {
  cut: editor("Mod-x"),
  copy: editor("Mod-c"),
  paste: editor("Mod-v"),
  selectAll: editor("Mod-a"),
  askAiEditSelection: editor("Mod-l"),
  addComment: editor("Mod-Alt-m"),
  bold: editor("Mod-b"),
  italic: editor("Mod-i"),
  findAndReplace: editor("Mod-f"),
  findNext: editor("F3", { mac: "Mod-g" }),
  findPrevious: editor("Shift-F3", { mac: "Mod-Shift-g" }),
  undo: editor("Mod-z"),
  redo: editor("Mod-Shift-z", "Mod-y"),
  triggerAutocomplete: editor("Ctrl-Space", { mac: "Alt-Escape" }),
  slashCommandMenu: source("/"),
  indentOrAcceptAutocomplete: editor("Tab"),
  moveLineUp: editor("Alt-ArrowUp"),
  moveLineDown: editor("Alt-ArrowDown"),
  copyLineUp: editor({ key: "Shift-Alt-ArrowUp", linux: "Ctrl-Shift-Alt-ArrowUp" }),
  copyLineDown: editor({ key: "Shift-Alt-ArrowDown", linux: "Ctrl-Shift-Alt-ArrowDown" }),
  expandSelection: editor({ key: "Shift-Alt-ArrowRight", mac: "Ctrl-Shift-Cmd-ArrowRight" }, { mac: "Ctrl-Shift-ArrowRight" }),
  changeAllOccurrences: editor("Mod-F2"),
  findWithSelection: editor({ mac: "Mod-e" }),
  findSelectionNext: editor("Mod-F3"),
  findSelectionPrevious: editor("Shift-Mod-F3"),
  openReplace: editor({ key: "Ctrl-h", mac: "Mod-Alt-f" }),
  wordPartLeft: editor({ mac: "Ctrl-Alt-ArrowLeft" }),
  wordPartRight: editor({ mac: "Ctrl-Alt-ArrowRight" }),
  toggleWordWrap: editor({ windows: "Alt-z", linux: "Alt-z" }),
  saveFile: editor("Mod-s"),
  closeTab: editor("Mod-w"),
  selectAllMatches: editor("Mod-Shift-l"),
  insertBlankLine: editor("Mod-Enter"),
  selectLine: editor({ key: "Alt-l", mac: "Ctrl-l" }),
  indentLess: editor("Mod-["),
  indentMore: editor("Mod-]"),
  reindentSelection: editor("Mod-Alt-\\"),
  jumpToMatchingBracket: editor("Shift-Mod-\\"),
  toggleBlockComment: editor({ windows: "Shift-Alt-a", linux: "Ctrl-Shift-a" }),
  toggleTabFocusMode: editor({ key: "Ctrl-m", mac: "Ctrl-Shift-m" }),
  foldRegion: editor({ key: "Ctrl-Shift-[", mac: "Cmd-Alt-[" }),
  unfoldRegion: editor({ key: "Ctrl-Shift-]", mac: "Cmd-Alt-]" }),
  foldAll: editor("Ctrl-Alt-["),
  unfoldAll: editor("Ctrl-Alt-]"),
  undoSelection: editor("Mod-u"),
  redoSelection: editor({ key: "Alt-u", mac: "Mod-Shift-u" }),
  nextDiagnostic: editor("F8", "Alt-F8"),
  previousDiagnostic: editor("Shift-F8", "Shift-Alt-F8"),
  closeEnvironment: latex("Mod-Alt-."),
  surroundEnvironment: latex("Mod-Alt-e"),
  latexContinueItem: latex("Enter"),
  latexPlainNewline: latex("Shift-Enter"),
  latexRemoveItem: latex("Backspace"),
  formatLatexDocument: latex({ windows: "Shift-Alt-f", linux: "Shift-Alt-f" }, { linux: "Ctrl-Shift-i" }),
  formatTypstDocument: typst({ windows: "Shift-Alt-f", linux: "Shift-Alt-f" }, { linux: "Ctrl-Shift-i" }),
  saveAndFormatTypst: typst("Mod-s"),
  typstContinueList: typst("Enter"),
  typstItemNewLine: typst("Shift-Enter"),
  typstRemoveMarker: typst("Backspace"),
  typstIndentItem: typst("Tab"),
  typstOutdentItem: typst("Shift-Tab"),
  typstMathPair: typst("$ Space"),
  typstWrapSelection: typst("*", "_", "`", "$"),
  markdownBold: markdown("Mod-b"),
  markdownItalic: markdown("Mod-i", "Mod-Shift-i"),
  markdownUnderline: markdown("Mod-u", "Mod-Shift-u"),
  markdownCode: markdown("Mod-e"),
  markdownStrike: markdown("Mod-Shift-s"),
  markdownSuperscript: markdown("Mod-."),
  markdownSubscript: markdown("Mod-Shift-,"),
  markdownText: markdown("Mod-Alt-0"),
  markdownHeadings: markdown("Mod-Alt-1–6"),
  markdownNumberedList: markdown("Mod-Shift-7"),
  markdownBulletList: markdown("Mod-Shift-8"),
  markdownQuote: markdown("Mod-Shift-b"),
  markdownCodeBlock: markdown("Mod-Alt-c"),
  goToDefinition: intelligence("F12"),
  goToDefinitionWithPointer: intelligence("Mod-Click"),
  findReferences: intelligence("Shift-F12", "Shift-Alt-F12"),
  renameSymbol: intelligence("F2"),
  jumpToSourceFromPdf: pdf("Mod-Click"),
  pdfFind: pdf("Mod-f"),
  pdfRotate: pdf("Mod-Shift-r"),
  noteBold: notes("Mod-b"),
  noteItalic: notes("Mod-i"),
  noteUnderline: notes("Mod-u"),
  noteStrike: notes("Mod-Shift-s"),
  noteCode: notes("Mod-e"),
  noteHighlight: notes("Mod-Shift-h"),
  noteSuperscript: notes("Mod-."),
  noteSubscript: notes("Mod-Shift-,"),
  noteHeadings: notes("Mod-Alt-1–6"),
  noteText: notes("Mod-Alt-0"),
  noteQuote: notes("Mod-Shift-b"),
  noteCodeBlock: notes("Mod-Alt-c"),
  noteBulletList: notes("Mod-Shift-8"),
  noteNumberedList: notes("Mod-Shift-7"),
  noteTaskList: notes("Mod-Shift-9"),
  noteToggleTask: notes("Mod-Enter"),
  noteIndent: notes("Tab"),
  noteOutdent: notes("Shift-Tab"),
  noteLineBreak: notes("Shift-Enter"),
  noteFind: notes("Mod-f"),
  noteSelectAll: notes("Mod-a"),
  noteUndo: notes("Mod-z"),
  noteRedo: notes("Mod-Shift-z"),
  noteInsertMenu: notes("/"),
  noteLinkMenu: notes("[["),
  noteTag: notes("#"),
} as const satisfies Readonly<Record<string, BuiltInKeyDefinition>>;

export type BuiltInKeyId = keyof typeof BUILT_IN_KEYS;
export type BuiltInLabelId = Exclude<BuiltInKeyId, `markdown${string}`>;

export const BUILT_IN_KEY_IDS = Object.keys(BUILT_IN_KEYS) as BuiltInKeyId[];

function resolveSpec(spec: KeySpec, platform: KeyPlatform): string | null {
  if (typeof spec === "string") return spec;
  return spec[platform] ?? spec.key ?? null;
}

export function builtInKeys(id: BuiltInKeyId): string[] {
  const platform = keyPlatform();
  const definition: BuiltInKeyDefinition = BUILT_IN_KEYS[id];
  return definition.keys.flatMap((spec) => {
    const key = resolveSpec(spec, platform);
    return key ? [key] : [];
  });
}

export function builtInKey(id: BuiltInKeyId): string {
  return builtInKeys(id)[0] ?? "";
}

/** Undo and redo answer in the window, before the editor or a shortcut sees the key. */
export function isHistoryKey(key: string): boolean {
  const canonical = canonicalChord(key);
  return [...builtInKeys("undo"), ...builtInKeys("redo")].some((history) => canonicalChord(history) === canonical);
}

export function headingKey(id: "markdownHeadings" | "noteHeadings", level: number): string {
  return builtInKey(id).replace("1–6", String(level));
}

export function builtInKeyLabelId(id: BuiltInKeyId): BuiltInLabelId {
  return (id.startsWith("markdown") ? `note${id.slice("markdown".length)}` : id) as BuiltInLabelId;
}
