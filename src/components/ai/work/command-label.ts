interface ShellWord {
  readonly value: string;
  readonly operator: boolean;
}

const OPERATORS = ["&&", "||", ";;", ";", "|&", "|", "&", "(", ")", "\n"] as const;
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "ash"]);
const POWERSHELLS = new Set(["powershell", "pwsh"]);
const CONTROL = new Set([
  "if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done", "case", "esac", "function",
  "select", "{", "}", "[[", "[", "!", "((",
]);
const SETUP = new Set([
  "cd", "pushd", "popd", "source", ".", "export", "set", "unset", "alias", "local", "declare", "typeset",
  "shopt", "ulimit", "umask", "trap", "setopt",
]);
const LOOKUPS = new Set(["-v", "-V"]);
const OPTION_ARGUMENTS: Readonly<Record<string, ReadonlySet<string>>> = {
  sudo: new Set(["-u", "-g", "-h", "-p", "-C", "-T", "-r", "-t", "-U", "-D"]),
  env: new Set(["-u", "-C", "-S", "--unset", "--chdir"]),
  timeout: new Set(["-s", "-k", "--signal", "--kill-after"]),
  nice: new Set(["-n", "--adjustment"]),
  stdbuf: new Set(["-i", "-o", "-e"]),
};
const WRAPPERS = new Set(["sudo", "env", "timeout", "nice", "nohup", "time", "exec", "stdbuf", "doas"]);
const ASSIGNMENT = /^[A-Za-z_]\w*=/;
const SKIP = Symbol("skip");
const MAX_DEPTH = 4;

interface WordScan {
  readonly text: string;
  readonly words: ShellWord[];
  index: number;
  current: string;
  started: boolean;
  quote: "'" | '"' | null;
}

function flushWord(scan: WordScan): void {
  if (scan.started) scan.words.push({ value: scan.current, operator: false });
  scan.current = "";
  scan.started = false;
}

function scanQuoted(scan: WordScan, char: string): void {
  if (char === scan.quote) scan.quote = null;
  else if (scan.quote === '"' && char === "\\" && '"\\$`'.includes(scan.text[scan.index + 1] ?? "")) {
    scan.current += scan.text[++scan.index];
  } else scan.current += char;
}

function scanOperator(scan: WordScan): boolean {
  const operator = OPERATORS.find((candidate) => scan.text.startsWith(candidate, scan.index));
  if (!operator) return false;
  flushWord(scan);
  scan.words.push({ value: operator, operator: true });
  scan.index += operator.length - 1;
  return true;
}

function scanUnquoted(scan: WordScan, char: string): void {
  const { text } = scan;
  if (char === "'" || char === '"') {
    scan.quote = char;
    scan.started = true;
    return;
  }
  if (char === "\\" && scan.index + 1 < text.length && text[scan.index + 1] !== "\n") {
    scan.current += text[++scan.index];
    scan.started = true;
    return;
  }
  if (scanOperator(scan)) return;
  if (/\s/.test(char)) {
    flushWord(scan);
    return;
  }
  scan.current += char;
  scan.started = true;
}

function shellWords(text: string): { words: ShellWord[]; balanced: boolean } {
  const scan: WordScan = { text, words: [], index: 0, current: "", started: false, quote: null };
  while (scan.index < text.length) {
    const char = text[scan.index];
    if (scan.quote) scanQuoted(scan, char);
    else if (char === "#" && !scan.started) {
      const end = text.indexOf("\n", scan.index);
      if (end < 0) break;
      scan.index = end - 1;
    } else scanUnquoted(scan, char);
    scan.index += 1;
  }
  flushWord(scan);
  return { words: scan.words, balanced: scan.quote === null };
}

function splitCommands(words: readonly ShellWord[]): string[][] {
  const commands: string[][] = [[]];
  for (const word of words) {
    if (word.operator) commands.push([]);
    else commands[commands.length - 1].push(word.value);
  }
  return commands.filter((command) => command.length > 0);
}

function programName(word: string): string {
  const base = word.slice(Math.max(word.lastIndexOf("/"), word.lastIndexOf("\\")) + 1);
  return base.replace(/\.exe$/i, "");
}

function afterOptions(name: string, words: readonly string[]): string[] {
  const takesArgument = OPTION_ARGUMENTS[name];
  let index = 0;
  while (index < words.length) {
    const word = words[index];
    if (name === "env" && ASSIGNMENT.test(word)) {
      index++;
      continue;
    }
    if (!word.startsWith("-") || word === "-") break;
    if (word === "--") {
      index++;
      break;
    }
    index += takesArgument?.has(word) ? 2 : 1;
  }
  const rest = words.slice(index);
  return name === "timeout" ? rest.slice(1) : rest;
}

function isScriptFlag(word: string): boolean {
  return /^-[A-Za-z]+$/.test(word) && word.includes("c");
}

function shellScript(words: readonly string[]): string | null {
  const flag = words.findIndex((word) => isScriptFlag(word));
  return flag >= 0 && flag + 1 < words.length ? words[flag + 1] : null;
}

function powerShellScript(words: readonly string[]): string | null {
  const flag = words.findIndex((word) => /^-(?:c|command)$/i.test(word));
  return flag >= 0 && flag + 1 < words.length ? words.slice(flag + 1).join(" ") : null;
}

function interpreterScript(lower: string, rest: readonly string[]): string | null | undefined {
  if (SHELLS.has(lower)) return shellScript(rest);
  if (POWERSHELLS.has(lower)) return powerShellScript(rest);
  if (lower === "cmd" && /^\/[ck]$/i.test(rest[0] ?? "")) return rest.slice(1).join(" ");
  return undefined;
}

function commandWord(words: readonly string[], depth: number): string | null | typeof SKIP {
  const start = words.findIndex((word) => !ASSIGNMENT.test(word));
  if (start < 0) return SKIP;
  const word = words[start];
  const rest = words.slice(start + 1);
  if (CONTROL.has(word)) return null;
  const name = programName(word);
  if (SETUP.has(name)) return SKIP;
  if (name === "command") return LOOKUPS.has(rest[0] ?? "") ? null : chainProgram(rest.join(" "), depth + 1);
  if (WRAPPERS.has(name)) {
    const inner = afterOptions(name, rest);
    return inner.length > 0 ? programOfWords(inner, depth + 1) : name;
  }
  const script = interpreterScript(name.toLowerCase(), rest);
  if (script !== undefined) return script === null ? name : chainProgram(script, depth + 1);
  if (/^[-$<>(`]/.test(word) || word.includes("$(")) return null;
  return name || null;
}

function programOfWords(words: readonly string[], depth: number): string | null {
  if (depth > MAX_DEPTH) return null;
  const result = commandWord(words, depth);
  return result === SKIP ? null : result;
}

function chainProgram(script: string, depth: number): string | null {
  if (depth > MAX_DEPTH) return null;
  for (const command of splitCommands(shellWords(script).words)) {
    const result = commandWord(command, depth);
    if (result !== SKIP) return result;
  }
  return null;
}

export function commandProgram(command: string): string | null {
  return chainProgram(command, 0);
}

function unwrappedScript(text: string): string | null {
  const { words, balanced } = shellWords(text);
  if (!balanced || words.length < 2 || words.some((word) => word.operator)) return null;
  const values = words.map((word) => word.value);
  const name = programName(values[0]).toLowerCase();
  const last = values.length - 1;
  if (SHELLS.has(name)) {
    const flags = values.slice(1, last);
    const valid = flags.every((flag) => flag.startsWith("-")) && flags.some((flag) => isScriptFlag(flag));
    return valid ? values[last] : null;
  }
  if (POWERSHELLS.has(name)) {
    return /^-(?:c|command)$/i.test(values[last - 1] ?? "") ? values[last] : null;
  }
  if (name === "cmd" && /^\/c$/i.test(values[1]) && values.length > 2) {
    return text.slice(text.search(/\/c\s/i) + 3).trim();
  }
  return null;
}

const KEPT_CONTROLS = new Set(["\t", "\n", "\r"]);

function controlPictures(text: string): string {
  let shown = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x7f) shown += String.fromCodePoint(0x2421);
    else if (code < 0x20 && !KEPT_CONTROLS.has(char)) shown += String.fromCodePoint(0x2400 + code);
    else shown += char;
  }
  return shown;
}

export function commandDisplayText(command: string): string {
  const trimmed = command.trim();
  const script = unwrappedScript(trimmed)?.trim();
  return controlPictures(script || trimmed);
}
