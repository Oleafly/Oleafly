import { keyPlatform, type KeyPlatform } from "@/lib/keyboard";

export type BuiltInKeyCategory = "editor" | "codeIntelligence" | "pdf" | "notes";
export type BuiltInKeyLanguage = "latex" | "typst" | "markdown";

type KeySpec = string | Readonly<Partial<Record<"key" | KeyPlatform, string>>>;

interface BuiltInKeyDefinition {
  readonly category: BuiltInKeyCategory;
  readonly keys: readonly KeySpec[];
  readonly languages?: readonly BuiltInKeyLanguage[];
  readonly label?: string;
}

const MARKDOWN: readonly BuiltInKeyLanguage[] = ["markdown"];
const LATEX: readonly BuiltInKeyLanguage[] = ["latex"];
const TYPST: readonly BuiltInKeyLanguage[] = ["typst"];

export const BUILT_IN_KEYS = {
  cut: { category: "editor", keys: ["Mod-x"] },
  copy: { category: "editor", keys: ["Mod-c"] },
  paste: { category: "editor", keys: ["Mod-v"] },
  selectAll: { category: "editor", keys: ["Mod-a"] },
  askAiEditSelection: { category: "editor", keys: ["Mod-l"] },
  addComment: { category: "editor", keys: ["Mod-Alt-m"] },
  bold: { category: "editor", keys: ["Mod-b"] },
  italic: { category: "editor", keys: ["Mod-i"] },
  findAndReplace: { category: "editor", keys: ["Mod-f"] },
  findNext: { category: "editor", keys: ["F3", "Mod-g"] },
  findPrevious: { category: "editor", keys: ["Shift-F3", "Mod-Shift-g"] },
  undo: { category: "editor", keys: ["Mod-z"] },
  redo: { category: "editor", keys: ["Mod-Shift-z", "Mod-y"] },
  triggerAutocomplete: { category: "editor", keys: ["Ctrl-Space", { mac: "Alt-Escape" }] },
  slashCommandMenu: { category: "editor", keys: ["/"], languages: ["latex", "typst"] },
  indentOrAcceptAutocomplete: { category: "editor", keys: ["Tab"] },
  moveLineUp: { category: "editor", keys: ["Alt-ArrowUp"] },
  moveLineDown: { category: "editor", keys: ["Alt-ArrowDown"] },
  copyLineUp: { category: "editor", keys: [{ key: "Shift-Alt-ArrowUp", linux: "Ctrl-Shift-Alt-ArrowUp" }] },
  copyLineDown: { category: "editor", keys: [{ key: "Shift-Alt-ArrowDown", linux: "Ctrl-Shift-Alt-ArrowDown" }] },
  expandSelection: {
    category: "editor",
    keys: [{ key: "Shift-Alt-ArrowRight", mac: "Ctrl-Shift-Cmd-ArrowRight" }, { mac: "Ctrl-Shift-ArrowRight" }],
  },
  changeAllOccurrences: { category: "editor", keys: ["Mod-F2"] },
  findWithSelection: { category: "editor", keys: [{ mac: "Mod-e" }] },
  findSelectionNext: { category: "editor", keys: ["Mod-F3"] },
  findSelectionPrevious: { category: "editor", keys: ["Shift-Mod-F3"] },
  openReplace: { category: "editor", keys: [{ key: "Ctrl-h", mac: "Mod-Alt-f" }] },
  wordPartLeft: { category: "editor", keys: [{ mac: "Ctrl-Alt-ArrowLeft" }] },
  wordPartRight: { category: "editor", keys: [{ mac: "Ctrl-Alt-ArrowRight" }] },
  toggleWordWrap: { category: "editor", keys: [{ windows: "Alt-z", linux: "Alt-z" }] },
  saveFile: { category: "editor", keys: ["Mod-s"] },
  selectAllMatches: { category: "editor", keys: ["Mod-Shift-l"] },
  insertBlankLine: { category: "editor", keys: ["Mod-Enter"] },
  selectLine: { category: "editor", keys: [{ key: "Alt-l", mac: "Ctrl-l" }] },
  indentLess: { category: "editor", keys: ["Mod-["] },
  indentMore: { category: "editor", keys: ["Mod-]"] },
  reindentSelection: { category: "editor", keys: ["Mod-Alt-\\"] },
  jumpToMatchingBracket: { category: "editor", keys: ["Shift-Mod-\\"] },
  toggleBlockComment: { category: "editor", keys: [{ windows: "Shift-Alt-a", linux: "Ctrl-Shift-a" }] },
  toggleTabFocusMode: { category: "editor", keys: [{ key: "Ctrl-m", mac: "Ctrl-Shift-m" }] },
  foldRegion: { category: "editor", keys: [{ key: "Ctrl-Shift-[", mac: "Cmd-Alt-[" }] },
  unfoldRegion: { category: "editor", keys: [{ key: "Ctrl-Shift-]", mac: "Cmd-Alt-]" }] },
  foldAll: { category: "editor", keys: ["Ctrl-Alt-["] },
  unfoldAll: { category: "editor", keys: ["Ctrl-Alt-]"] },
  undoSelection: { category: "editor", keys: ["Mod-u"] },
  redoSelection: { category: "editor", keys: [{ key: "Alt-u", mac: "Mod-Shift-u" }] },
  nextDiagnostic: { category: "editor", keys: ["F8", "Alt-F8"] },
  previousDiagnostic: { category: "editor", keys: ["Shift-F8", "Shift-Alt-F8"] },
  closeEnvironment: { category: "editor", keys: ["Mod-Alt-."], languages: LATEX },
  surroundEnvironment: { category: "editor", keys: ["Mod-Alt-e"], languages: LATEX },
  latexContinueItem: { category: "editor", keys: ["Enter"], languages: LATEX },
  latexPlainNewline: { category: "editor", keys: ["Shift-Enter"], languages: LATEX },
  latexRemoveItem: { category: "editor", keys: ["Backspace"], languages: LATEX },
  formatTypstDocument: { category: "editor", keys: [{ windows: "Shift-Alt-f", linux: "Shift-Alt-f" }, { linux: "Ctrl-Shift-i" }], languages: TYPST },
  saveAndFormatTypst: { category: "editor", keys: ["Mod-s"], languages: TYPST },
  typstContinueList: { category: "editor", keys: ["Enter"], languages: TYPST },
  typstItemNewLine: { category: "editor", keys: ["Shift-Enter"], languages: TYPST },
  typstRemoveMarker: { category: "editor", keys: ["Backspace"], languages: TYPST },
  typstIndentItem: { category: "editor", keys: ["Tab"], languages: TYPST },
  typstOutdentItem: { category: "editor", keys: ["Shift-Tab"], languages: TYPST },
  typstMathPair: { category: "editor", keys: ["$ Space"], languages: TYPST },
  typstWrapSelection: { category: "editor", keys: ["*", "_", "`", "$"], languages: TYPST },
  markdownBold: { category: "editor", keys: ["Mod-b"], languages: MARKDOWN, label: "noteBold" },
  markdownItalic: { category: "editor", keys: ["Mod-i", "Mod-Shift-i"], languages: MARKDOWN, label: "noteItalic" },
  markdownUnderline: { category: "editor", keys: ["Mod-u", "Mod-Shift-u"], languages: MARKDOWN, label: "noteUnderline" },
  markdownCode: { category: "editor", keys: ["Mod-e"], languages: MARKDOWN, label: "noteCode" },
  markdownStrike: { category: "editor", keys: ["Mod-Shift-s"], languages: MARKDOWN, label: "noteStrike" },
  markdownSuperscript: { category: "editor", keys: ["Mod-."], languages: MARKDOWN, label: "noteSuperscript" },
  markdownSubscript: { category: "editor", keys: ["Mod-Shift-,"], languages: MARKDOWN, label: "noteSubscript" },
  markdownText: { category: "editor", keys: ["Mod-Alt-0"], languages: MARKDOWN, label: "noteText" },
  markdownHeadings: { category: "editor", keys: ["Mod-Alt-1–6"], languages: MARKDOWN, label: "noteHeadings" },
  markdownNumberedList: { category: "editor", keys: ["Mod-Shift-7"], languages: MARKDOWN, label: "noteNumberedList" },
  markdownBulletList: { category: "editor", keys: ["Mod-Shift-8"], languages: MARKDOWN, label: "noteBulletList" },
  markdownQuote: { category: "editor", keys: ["Mod-Shift-b"], languages: MARKDOWN, label: "noteQuote" },
  markdownCodeBlock: { category: "editor", keys: ["Mod-Alt-c"], languages: MARKDOWN, label: "noteCodeBlock" },
  goToDefinition: { category: "codeIntelligence", keys: ["F12"] },
  goToDefinitionWithPointer: { category: "codeIntelligence", keys: ["Mod-Click"] },
  findReferences: { category: "codeIntelligence", keys: ["Shift-F12", "Shift-Alt-F12"] },
  renameSymbol: { category: "codeIntelligence", keys: ["F2"] },
  jumpToSourceFromPdf: { category: "pdf", keys: ["Mod-Click"] },
  pdfFind: { category: "pdf", keys: ["Mod-f"] },
  pdfRotate: { category: "pdf", keys: ["Mod-Shift-r"] },
  noteBold: { category: "notes", keys: ["Mod-b"] },
  noteItalic: { category: "notes", keys: ["Mod-i"] },
  noteUnderline: { category: "notes", keys: ["Mod-u"] },
  noteStrike: { category: "notes", keys: ["Mod-Shift-s"] },
  noteCode: { category: "notes", keys: ["Mod-e"] },
  noteHighlight: { category: "notes", keys: ["Mod-Shift-h"] },
  noteSuperscript: { category: "notes", keys: ["Mod-."] },
  noteSubscript: { category: "notes", keys: ["Mod-Shift-,"] },
  noteHeadings: { category: "notes", keys: ["Mod-Alt-1–6"] },
  noteText: { category: "notes", keys: ["Mod-Alt-0"] },
  noteQuote: { category: "notes", keys: ["Mod-Shift-b"] },
  noteCodeBlock: { category: "notes", keys: ["Mod-Alt-c"] },
  noteBulletList: { category: "notes", keys: ["Mod-Shift-8"] },
  noteNumberedList: { category: "notes", keys: ["Mod-Shift-7"] },
  noteTaskList: { category: "notes", keys: ["Mod-Shift-9"] },
  noteToggleTask: { category: "notes", keys: ["Mod-Enter"] },
  noteIndent: { category: "notes", keys: ["Tab"] },
  noteOutdent: { category: "notes", keys: ["Shift-Tab"] },
  noteLineBreak: { category: "notes", keys: ["Shift-Enter"] },
  noteFind: { category: "notes", keys: ["Mod-f"] },
  noteSelectAll: { category: "notes", keys: ["Mod-a"] },
  noteUndo: { category: "notes", keys: ["Mod-z"] },
  noteRedo: { category: "notes", keys: ["Mod-Shift-z"] },
  noteInsertMenu: { category: "notes", keys: ["/"] },
  noteLinkMenu: { category: "notes", keys: ["[["] },
  noteTag: { category: "notes", keys: ["#"] },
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

export function headingKey(id: "markdownHeadings" | "noteHeadings", level: number): string {
  return builtInKey(id).replace("1–6", String(level));
}

export function builtInKeyLabelId(id: BuiltInKeyId): BuiltInLabelId {
  const definition: BuiltInKeyDefinition = BUILT_IN_KEYS[id];
  return (definition.label ?? id) as BuiltInLabelId;
}
