// Key values that never name a shortcut key: modifiers and lock keys on
// their own, dead and compose keys, IME mode and layout-switch keys, and keys
// the layout cannot identify. IME mode keys report a different value as the
// IME changes state (Hankaku or Zenkaku), so a binding on them would only
// fire some of the time.
const UNBINDABLE_KEYS = new Set([
  "Alt",
  "AltGraph",
  "CapsLock",
  "Control",
  "Fn",
  "FnLock",
  "Hyper",
  "Meta",
  "NumLock",
  "OS",
  "ScrollLock",
  "Shift",
  "Super",
  "Symbol",
  "SymbolLock",
  "Compose",
  "Dead",
  "GroupFirst",
  "GroupLast",
  "GroupNext",
  "GroupPrevious",
  "ModeChange",
  "Process",
  "Unidentified",
  "Accept",
  "AllCandidates",
  "Alphanumeric",
  "CodeInput",
  "Convert",
  "NonConvert",
  "FinalMode",
  "NextCandidate",
  "PreviousCandidate",
  "SingleCandidate",
  "HangulMode",
  "HanjaMode",
  "JunjaMode",
  "Eisu",
  "Hankaku",
  "Zenkaku",
  "ZenkakuHankaku",
  "Hiragana",
  "Katakana",
  "HiraganaKatakana",
  "KanaMode",
  "KanjiMode",
  "Romaji",
]);

export function isUnbindableKey(key: string): boolean {
  return UNBINDABLE_KEYS.has(key);
}

const NAMED_KEY = /^[A-Z][A-Za-z0-9]+$/;
const PRINTABLE_ASCII = /^[\x21-\x7e]$/;

function platform(): string {
  return typeof navigator !== "undefined" ? (navigator.platform ?? "") : "";
}

export const KEY_MODIFIERS = ["Mod", "Cmd", "Ctrl", "Alt", "Shift"] as const;
export type KeyModifier = (typeof KEY_MODIFIERS)[number];

const MODIFIER_ALIASES: Readonly<Record<string, KeyModifier>> = {
  mod: "Mod",
  cmd: "Cmd",
  meta: "Cmd",
  ctrl: "Ctrl",
  control: "Ctrl",
  alt: "Alt",
  option: "Alt",
  shift: "Shift",
};

export interface KeyChord {
  modifiers: KeyModifier[];
  key: string;
}

export function parseKeyChord(value: string): KeyChord | null {
  const parts = value.trim().split(/-(?!$)/);
  const key = parts.pop() ?? "";
  if (!key || /\s/.test(key)) return null;
  const modifiers: KeyModifier[] = [];
  for (const part of parts) {
    const modifier = MODIFIER_ALIASES[part.toLowerCase()];
    if (!modifier || modifiers.includes(modifier)) return null;
    modifiers.push(modifier);
  }
  return { modifiers, key };
}

function parseKeySequence(value: string): KeyChord[] {
  const chords = value.trim().split(/\s+/).map(parseKeyChord);
  return chords.every((chord): chord is KeyChord => chord !== null) ? chords : [];
}

export type KeyPlatform = "mac" | "windows" | "linux";

export function keyPlatform(): KeyPlatform {
  const os = platform();
  if (/Mac|iPhone|iPad/.test(os)) return "mac";
  return os.startsWith("Win") ? "windows" : "linux";
}

/** One spelling per chord on this platform, so equal chords compare as strings. */
export function canonicalChord(value: string): string | null {
  const chord = value ? parseKeyChord(value) : null;
  if (!chord) return null;
  const mod = keyPlatform() === "mac" ? "Cmd" : "Ctrl";
  const held = new Set<KeyModifier>(chord.modifiers.map((modifier) => (modifier === "Mod" ? mod : modifier)));
  const key = chord.key.length === 1 ? chord.key.toLowerCase() : chord.key;
  return [...KEY_MODIFIERS.filter((modifier) => held.has(modifier)), key].join("-");
}

const MODIFIER_ORDER: Readonly<Record<KeyPlatform, readonly KeyModifier[]>> = {
  mac: ["Mod", "Cmd", "Ctrl", "Shift", "Alt"],
  windows: ["Mod", "Ctrl", "Shift", "Alt", "Cmd"],
  linux: ["Mod", "Ctrl", "Shift", "Alt", "Cmd"],
};

export interface KeyNames {
  readonly ctrl: string;
  readonly shift: string;
  readonly alt: string;
  readonly win: string;
  readonly super: string;
  readonly enter: string;
  readonly escape: string;
  readonly space: string;
  readonly tab: string;
  readonly backspace: string;
  readonly delete: string;
  readonly insert: string;
  readonly home: string;
  readonly end: string;
  readonly pageUp: string;
  readonly pageDown: string;
  readonly click: string;
}

export const ENGLISH_KEY_NAMES: KeyNames = {
  ctrl: "Ctrl",
  shift: "Shift",
  alt: "Alt",
  win: "Win",
  super: "Super",
  enter: "Enter",
  escape: "Esc",
  space: "Space",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageUp: "PageUp",
  pageDown: "PageDown",
  click: "Click",
};

let keyNames: KeyNames = ENGLISH_KEY_NAMES;

export function setKeyNames(names: KeyNames): void {
  keyNames = names;
}

function modifierText(os: KeyPlatform, modifier: KeyModifier): string {
  if (os === "mac") return { Mod: "⌘", Cmd: "⌘", Ctrl: "⌃", Shift: "⇧", Alt: "⌥" }[modifier];
  if (modifier === "Cmd") return os === "windows" ? keyNames.win : keyNames.super;
  if (modifier === "Shift") return keyNames.shift;
  if (modifier === "Alt") return keyNames.alt;
  return keyNames.ctrl;
}

const ARROWS: Readonly<Record<string, string>> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

const MAC_GLYPHS: Readonly<Record<string, string>> = {
  Enter: "↵",
  Backspace: "⌫",
  Delete: "⌦",
};

function namedKeyText(key: string): string | undefined {
  const names: Readonly<Record<string, string>> = {
    Enter: keyNames.enter,
    Escape: keyNames.escape,
    Esc: keyNames.escape,
    " ": keyNames.space,
    Space: keyNames.space,
    Tab: keyNames.tab,
    Backspace: keyNames.backspace,
    Delete: keyNames.delete,
    Insert: keyNames.insert,
    Home: keyNames.home,
    End: keyNames.end,
    PageUp: keyNames.pageUp,
    PageDown: keyNames.pageDown,
    Click: keyNames.click,
  };
  return names[key];
}

function chordKeyText(chord: KeyChord, os: KeyPlatform): string {
  const { key } = chord;
  if (key === "~" && chord.modifiers.includes("Shift")) return "`";
  const named = ARROWS[key] ?? (os === "mac" ? MAC_GLYPHS[key] : undefined) ?? namedKeyText(key);
  return named ?? (key.length === 1 ? key.toUpperCase() : key);
}

export function modifierKeyText(): string {
  return modifierText(keyPlatform(), "Mod");
}

function chordTokens(chord: KeyChord, os: KeyPlatform): string[] {
  const modifiers = MODIFIER_ORDER[os]
    .filter((modifier) => chord.modifiers.includes(modifier))
    .map((modifier) => modifierText(os, modifier));
  return [...new Set(modifiers), chordKeyText(chord, os)];
}

export function keyTokens(value: string): string[] {
  const os = keyPlatform();
  return parseKeySequence(value).flatMap((chord) => chordTokens(chord, os));
}

export function keyText(value: string): string {
  const os = keyPlatform();
  return parseKeySequence(value)
    .map((chord) => chordTokens(chord, os).join(os === "mac" ? "" : "+"))
    .join(" ");
}

const ARIA_MODIFIERS: Readonly<Record<Exclude<KeyModifier, "Mod">, string>> = {
  Cmd: "Meta",
  Ctrl: "Control",
  Alt: "Alt",
  Shift: "Shift",
};

const ARIA_KEYS: Readonly<Record<string, string>> = {
  " ": "Space",
  "+": "Plus",
  Esc: "Escape",
};

function ariaChord(chord: KeyChord, os: KeyPlatform): string | null {
  if (chord.key === "Click") return null;
  const mod = os === "mac" ? "Meta" : "Control";
  const modifiers = new Set(chord.modifiers.map((modifier) => (modifier === "Mod" ? mod : ARIA_MODIFIERS[modifier])));
  const key = ARIA_KEYS[chord.key] ?? (chord.key.length === 1 ? chord.key.toUpperCase() : chord.key);
  return [...modifiers, key].join("+");
}

export function ariaKeyShortcuts(...values: readonly (string | null | undefined)[]): string | undefined {
  const os = keyPlatform();
  const shortcuts = values.flatMap((value) => {
    const chords = value ? parseKeySequence(value) : [];
    const aria = chords.length === 1 ? ariaChord(chords[0], os) : null;
    return aria ? [aria] : [];
  });
  return shortcuts.length > 0 ? shortcuts.join(" ") : undefined;
}

// True when the key types a character through the layout's AltGr or Option
// level, such as "@" from AltGr+Q on a German layout, so it is text and not a
// shortcut.
//
// Windows: AltGr is Ctrl+Alt. It arrives with AltGraph set and Ctrl and Alt
// either both set or both clear, and holding Ctrl as well still types the
// character. A real Ctrl+Alt+Q on a US layout has key "q" and no AltGraph.
// Linux: WebKitGTK reports AltGraph from 2.54 and never sets Ctrl or Alt for
// AltGr. Ctrl+AltGr types nothing there, so it stays a shortcut.
// macOS: WKWebView never reports AltGraph. Option alone with a key that types
// plain ASCII, such as Option+L for "@" on a German layout, is text. The US
// Option level only types other characters (∂, ®), so those stay bindable.
export function isAltGraphCharacter(event: KeyboardEvent): boolean {
  if (!event.key || NAMED_KEY.test(event.key)) return false;
  const os = platform();
  if (/Mac|iPhone|iPad/.test(os)) {
    return (
      event.altKey && !event.ctrlKey && !event.metaKey && PRINTABLE_ASCII.test(event.key)
    );
  }
  if (typeof event.getModifierState !== "function" || !event.getModifierState("AltGraph")) {
    return false;
  }
  return os.startsWith("Win") || (!event.ctrlKey && !event.metaKey);
}
