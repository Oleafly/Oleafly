import { parseJsonc } from "./jsonc";

export interface KeyedSnippet {
  name: string;
  /** Empty for a shortcut Oleafly has no counterpart for, such as two keys in a row. */
  keys: string;
  body: string;
  scope: string;
}

const NAMED: Readonly<Record<string, string>> = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  enter: "Enter",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
};
const COMMAND = "editor.action.insertSnippet";
const LANGUAGE = /editorLangId\s*={2,3}\s*['"]?([\w-]+)/gu;
const NAME_LENGTH = 48;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Only macOS has a cmd key, and there Ctrl is a key of its own. */
function keysFrom(written: string, apple: boolean): string {
  const parts = written.trim().toLowerCase().split(/\+(?=.)/u);
  const key = parts.pop() ?? "";
  const modifiers = new Set<string>();
  for (const part of parts) {
    if (part === "cmd" || part === "meta" || part === "win") modifiers.add("Mod");
    else if (part === "ctrl") modifiers.add(apple ? "Ctrl" : "Mod");
    else if (part === "alt") modifiers.add("Alt");
    else if (part === "shift") modifiers.add("Shift");
    else return "";
  }
  const name = NAMED[key] ?? (/^f\d{1,2}$/u.test(key) ? key.toUpperCase() : key);
  if (name.length === 0 || /\s/u.test(name) || (name.length > 1 && name === key)) return "";
  return [...["Mod", "Ctrl", "Alt", "Shift"].filter((modifier) => modifiers.has(modifier)), name].join("-");
}

/**
 * The snippets that a VS Code keybindings.json inserts, with their shortcuts.
 * Null for any other file.
 */
export function snippetsFromKeybindings(text: string): KeyedSnippet[] | null {
  const parsed = parseJsonc(text);
  if (!("value" in parsed) || !Array.isArray(parsed.value)) return null;
  const entries = parsed.value.filter(isObject);
  const apple = entries.some(({ key }) => typeof key === "string" && /\bcmd\b/iu.test(key));
  return entries.flatMap(({ key, command, when, args }) => {
    if (command !== COMMAND || !isObject(args) || typeof args.snippet !== "string" || !args.snippet.trim()) return [];
    const name = typeof args.name === "string" && args.name.trim() ? args.name : args.snippet;
    const languages = typeof when === "string" ? [...when.matchAll(LANGUAGE)].map(([, language]) => language) : [];
    return [
      {
        name: name.replace(/\s+/gu, " ").trim().slice(0, NAME_LENGTH),
        keys: typeof key === "string" ? keysFrom(key, apple) : "",
        body: args.snippet,
        scope: languages.join(","),
      },
    ];
  });
}
