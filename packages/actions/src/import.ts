import { type QtSettings, readQtSettings } from "./ini";
import { convertLegacy, programAndArguments } from "./legacy";
import type { Step } from "./types";

export interface ImportedAction {
  kind: "action";
  name: string;
  original: string;
  steps: Step[];
  keys: string;
}

export interface ImportedSnippet {
  kind: "snippet";
  name: string;
  original: string;
  body: string;
  trigger: string;
  keys: string;
}

export type ImportedCompilerId = "pdflatex" | "xelatex" | "lualatex" | "latexmk";

export interface ImportedCompiler {
  kind: "compiler";
  name: ImportedCompilerId;
  original: string;
  options: string;
}

export interface SkippedImport {
  kind: "skipped";
  name: string;
  original: string;
}

export type ImportedItem = ImportedAction | ImportedSnippet | ImportedCompiler | SkippedImport;

const MAX_ITEMS = 500;
const PLACEHOLDER = "\u2022";

const one = (settings: QtSettings, key: string): string => (settings.get(key) ?? []).join(", ");

const escapeBody = (text: string): string => text.replace(/[\\$}]/gu, "\\$&");

const SELECTED = "TM_SELECTED_TEXT";
function texmakerBody(code: string): string {
  if (/^%[A-Za-z]/u.test(code)) return `\\\\begin{${code.slice(1)}\\}\n\${0:\${TM_SELECTED_TEXT}}\n\\\\end{${code.slice(1)}\\}`;
  let number = 0;
  let body = "";
  let at = 0;
  let wraps = false;
  for (const match of code.matchAll(/@@|@|\u2022|#bib#|#label#/gu)) {
    body += escapeBody(code.slice(at, match.index));
    at = match.index + match[0].length;
    if (match[0] === "@@") body += "@";
    else {
      number += 1;
      if (match[0] === "#bib#") body += `\${${number}@cite}`;
      else if (match[0] === "#label#") body += `\${${number}@label}`;
      else {
        body += wraps ? `$${number}` : `\${${number}:\${${SELECTED}}}`;
        wraps = true;
      }
    }
  }
  return body + escapeBody(code.slice(at));
}

function tag(name: string, code: string, trigger: string, keys = ""): ImportedItem {
  return { kind: "snippet", name: name || code.slice(0, 40), original: code, body: texmakerBody(code), trigger, keys };
}

function command(name: string, original: string, keys = ""): ImportedItem {
  const steps = convertLegacy(original);
  return steps.length > 0 ? { kind: "action", name, original, steps, keys } : { kind: "skipped", name, original };
}

const COMPILER_KEYS: readonly (readonly [ImportedCompilerId, string])[] = [
  ["pdflatex", "Pdflatex"],
  ["xelatex", "Xelatex"],
  ["lualatex", "Lualatex"],
  ["latexmk", "Latexmk"],
];
const UNCHANGED_LATEXMK = /^-(?:pdf -silent -synctex=1 %|e "\$pdflatex=q\/[^/"]*\/" -pdf %\.tex)$/u;

function compilerLines(settings: QtSettings): ImportedCompiler[] {
  return COMPILER_KEYS.flatMap(([name, key]): ImportedCompiler[] => {
    const original = one(settings, `Tools/Commands/${name}`) || one(settings, `Tools/${key}`);
    const [, options = ""] = original.split("|").map(programAndArguments).find(([program]) => program === name) ?? [];
    return options && !UNCHANGED_LATEXMK.test(options) ? [{ kind: "compiler", name, original, options }] : [];
  });
}

export function importTexmaker(source: string): ImportedItem[] {
  const settings = readQtSettings(source, "texmaker");
  const items: ImportedItem[] = compilerLines(settings);
  for (let index = 1; index <= 5; index += 1) {
    const original = one(settings, `User/Tool${index}`);
    if (original.trim()) items.push(command(one(settings, `User/ToolName${index}`).trim() || `${index}`, original, `Alt-Shift-F${index}`));
  }
  for (let index = 1; index <= 10; index += 1) {
    const code = one(settings, `User/Tag${index}`);
    if (code.trim()) items.push(tag(one(settings, `User/Menu${index}`).trim(), code, "", `Shift-F${index}`));
  }
  for (const entry of settings.get("User/TagList") ?? []) {
    const [name = "", code = "", trigger = ""] = entry.split("#");
    if (code.trim()) items.push(tag(name.trim(), code, trigger.trim()));
  }
  for (const code of settings.get("Editor/UserCompletion") ?? []) {
    if (code.trim() && code !== "true") items.push(tag(code.replaceAll(PLACEHOLDER, "").slice(0, 60), code, ""));
  }
  return items.slice(0, MAX_ITEMS);
}

const USER_COMMAND = /^user\d+$/u;

export function importTexstudio(source: string, macros: readonly string[]): ImportedItem[] {
  const settings = readQtSettings(source, "texmaker");
  const order = settings.get("Tools/User Order") ?? [];
  const names = settings.get("Tools/Display Names") ?? [];
  const ids = [...new Set([...order, ...[...settings.keys()].filter((key) => key.startsWith("Tools/Commands/")).map((key) => key.slice(15)).filter((id) => USER_COMMAND.test(id))])];
  const items: ImportedItem[] = compilerLines(settings);
  for (const id of ids) {
    const original = one(settings, `Tools/Commands/${id}`);
    if (id && original.trim()) items.push(command(names[order.indexOf(id)]?.trim() || id, original));
  }
  const own = macros.flatMap((text) => importTexstudioMacro(text));
  if (own.length > 0) return [...items, ...own].slice(0, MAX_ITEMS);
  for (let index = 0; settings.has(`Macros/${index}`); index += 1) {
    const [name = "", typed = "", , trigger = "", , shortcut = ""] = settings.get(`Macros/${index}`) ?? [];
    items.push(macro({ name, ...typedTag(typed), trigger, shortcut }));
  }
  return items.slice(0, MAX_ITEMS);
}

type MacroType = "Snippet" | "Environment" | "Script" | "AIQuery";

function typedTag(typed: string): { type: MacroType; code: string } {
  if (typed.startsWith("%SCRIPT\n")) return { type: "Script", code: typed.slice(8) };
  if (typed.startsWith("%AIQUERY\n")) return { type: "AIQuery", code: typed.slice(9) };
  if (/^%[A-Za-z]/u.test(typed)) return { type: "Environment", code: typed.slice(1) };
  return { type: "Snippet", code: typed };
}

interface MacroField {
  mark: string;
  text: string;
  closed: boolean;
  from: number;
  to: number;
}

const FIELD_ENDS: Readonly<Record<string, string>> = { "<": "%>", "(": "%)", "|": "%|" };

function macroFields(code: string): MacroField[] {
  const fields: MacroField[] = [];
  const neverEnds = new Set<string>();
  let from = code.indexOf("%");
  while (from >= 0) {
    const mark = code[from + 1] ?? "";
    let to = from + 1;
    if (mark === "%") {
      to = from + 2;
      fields.push({ mark, text: "", closed: true, from, to });
    } else if (Object.hasOwn(FIELD_ENDS, mark)) {
      const end = neverEnds.has(mark) ? -1 : code.indexOf(FIELD_ENDS[mark], from + 2);
      if (end < 0) neverEnds.add(mark);
      if (end >= 0 || mark === "|") {
        to = end < 0 ? code.length : end + 2;
        fields.push({ mark, text: code.slice(from + 2, end < 0 ? undefined : end), closed: end >= 0, from, to });
      }
    }
    from = code.indexOf("%", to);
  }
  return fields;
}

const hasProp = (text: string, prop: string): boolean => (text.split("%:")[1] ?? "").split(",").includes(prop);
function texstudioBody(code: string): string {
  const ids = new Map<string, number>();
  let number = 0;
  let body = "";
  let at = 0;
  let ended = false;
  const fields = macroFields(code);
  const texts = fields.filter(({ mark, text }) => mark === "<" && !hasProp(text, "mirror"));
  const wrapped = texts.find(({ text }) => hasProp(text, "cutInsert")) ?? texts[0];
  for (const field of fields) {
    const { mark, text, closed, from, to } = field;
    body += escapeBody(code.slice(at, from));
    at = to;
    if (mark === "<") {
      const [shown, props = ""] = text.split("%:");
      const id = /(?:^|,)id:(\d+)/u.exec(props)?.[1];
      const known = id === undefined ? undefined : ids.get(id);
      if (known !== undefined && /(?:^|,)mirror/u.test(props)) body += `$${known}`;
      else {
        number += 1;
        if (id !== undefined) ids.set(id, number);
        if (field !== wrapped) body += `\${${number}:${escapeBody(shown)}}`;
        else body += `\${${number}:\${${SELECTED}${shown ? `:${escapeBody(shown)}` : ""}}}`;
      }
    } else if (mark === "(") {
      number += 1;
      body += `\${${number}@file}`;
    } else if (mark === "%") body += "%";
    else {
      const exit = wrapped ? "$0" : `\${0:\${${SELECTED}}}`;
      body += !ended && text && closed ? `\${0:${escapeBody(text)}}` : `${ended ? "" : exit}${escapeBody(text)}`;
      ended = true;
    }
  }
  return body + escapeBody(code.slice(at));
}

function plainTrigger(trigger: string): string {
  const bare = trigger.replace(/^\(\?(?:language|highlighted-as|not-highlighted-as|inEnv):[^)]*\)/gu, "").trim();
  return /^[^\s\\^$.*+?()[\]{}|]{1,30}$/u.test(bare) ? bare : "";
}

const shortcutKeys = (shortcut: string): string => {
  const parts = shortcut.trim().split("+");
  const key = parts.pop() ?? "";
  if (!key || shortcut.includes(",") || parts.some((part) => !/^(?:ctrl|alt|shift|meta)$/iu.test(part))) return "";
  const has = (name: string) => parts.some((part) => part.toLowerCase() === name);
  return [has("ctrl") ? "Mod" : "", has("alt") ? "Alt" : "", has("shift") ? "Shift" : "", key.length === 1 ? key.toLowerCase() : key].filter(Boolean).join("-");
};

function macro({ name, type, code, trigger, shortcut }: { name: string; type: MacroType; code: string; trigger: string; shortcut: string }): ImportedItem {
  const label = name.trim() || code.trim().slice(0, 40) || "?";
  if (!code.trim() || type === "Script") return { kind: "skipped", name: label, original: code };
  if (type === "AIQuery") return { kind: "action", name: label, original: code, steps: [{ kind: "assistant", prompt: `${code.trim()}\n\n\${SELECTION}` }], keys: shortcutKeys(shortcut) };
  const body = type === "Environment" ? texmakerBody(`%${code.trim()}`) : texstudioBody(code);
  return { kind: "snippet", name: label, original: code, body, trigger: plainTrigger(trigger), keys: shortcutKeys(shortcut) };
}

export function importTexstudioMacro(source: string): ImportedItem[] {
  let value: unknown;
  try {
    value = JSON.parse(source.replace(/^\uFEFF/u, ""));
  } catch {
    return [];
  }
  if (typeof value !== "object" || value === null || !("formatVersion" in value)) return [];
  const raw = value as Record<string, unknown>;
  const text = (key: string): string => {
    const field = raw[key];
    if (typeof field === "string") return field;
    return Array.isArray(field) ? field.filter((line): line is string => typeof line === "string").join("\n") : "";
  };
  const type = text("type");
  const tagged = raw.formatVersion === 1 ? typedTag(text("tag")) : { type: (["Script", "Environment", "AIQuery"].includes(type) ? type : "Snippet") as MacroType, code: text("tag") };
  return [macro({ name: text("name"), ...tagged, trigger: text("trigger"), shortcut: text("shortcut") })];
}

const WORKSHOP: readonly (readonly [RegExp, string])[] = [
  [/%DOC_EXT%|%DOCFILE_EXT%/gu, "${MAIN_FILE}"],
  [/%DOC%|%DOCFILE%|%RELATIVE_DOC%|%DOC_W32%/gu, "${MAIN_NAME}"],
  [/%OUTDIR%|%AUXDIR%|%OUTDIR_W32%|%TMPDIR%/gu, "${BUILD_FOLDER}"],
  [/%DIR%|%WORKSPACE_FOLDER%|%DIR_W32%|%WORKSPACE_FOLDER_W32%/gu, "${PROJECT_FOLDER}"],
];
const WORKSHOP_COMPILERS = /^(?:latexmk|pdflatex|xelatex|lualatex|latex|tectonic)$/u;

const quoted = (argument: string) => (/\s/u.test(argument) || argument === "" ? `"${argument.replaceAll('"', '\\"')}"` : argument);

export function importWorkshop(settings: unknown): ImportedItem[] {
  if (typeof settings !== "object" || settings === null) return [];
  const raw = settings as Record<string, unknown>;
  const list = (key: string) => (Array.isArray(raw[key]) ? raw[key] : []).filter((entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null);
  const tools = new Map(list("latex-workshop.latex.tools").map((tool) => [tool.name, tool]));
  return list("latex-workshop.latex.recipes")
    .slice(0, MAX_ITEMS)
    .map((recipe): ImportedItem => {
      const name = typeof recipe.name === "string" ? recipe.name : "?";
      const lines: string[] = [];
      const steps: Step[] = [];
      for (const toolName of Array.isArray(recipe.tools) ? recipe.tools : []) {
        const tool = tools.get(toolName);
        const program = typeof tool?.command === "string" ? tool.command : typeof toolName === "string" ? toolName : "";
        const args = (Array.isArray(tool?.args) ? tool.args : []).filter((argument): argument is string => typeof argument === "string");
        if (!program) continue;
        lines.push([program, ...args].map(quoted).join(" "));
        if (WORKSHOP_COMPILERS.test(program) && !args.some((argument) => /shell-escape|draftmode/u.test(argument))) {
          if (steps.at(-1)?.kind !== "app") steps.push({ kind: "app", command: "recompile" });
          continue;
        }
        if (!tool || /^(?:biber|bibtex8?|makeindex|makeglossaries)$/u.test(program)) steps.push(...convertLegacy(`${program} %`));
        else {
          const line = [program, ...args].map(quoted).join(" ");
          steps.push(...convertLegacy(WORKSHOP.reduce((text, [pattern, value]) => text.replace(pattern, value), line)));
        }
      }
      const original = lines.join("\n");
      return steps.length > 0 ? { kind: "action", name, original, steps, keys: "" } : { kind: "skipped", name, original };
    });
}
