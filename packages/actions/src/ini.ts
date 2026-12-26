/** Reads the INI files Qt programs write (QSettings), such as texmaker.ini and texstudio.ini. */
export type QtSettings = ReadonlyMap<string, readonly string[]>;

const ESCAPES: Readonly<Record<string, string>> = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "0": "\0" };

function qtKey(raw: string): string {
  return raw
    .replace(/%U([0-9A-Fa-f]{4})|%([0-9A-Fa-f]{2})/gu, (_all, wide: string | undefined, narrow: string | undefined) =>
      String.fromCodePoint(Number.parseInt(wide ?? narrow ?? "", 16)),
    )
    .replaceAll("\\", "/");
}

function qtValues(raw: string): string[] {
  const values: string[] = [];
  let value = "";
  let quoted = false;
  let wasQuoted = false;
  const push = () => {
    const text = wasQuoted ? value : value.trim();
    values.push(!wasQuoted && text === "@Invalid()" ? "" : text.startsWith("@@") ? text.slice(1) : text);
    value = "";
    wasQuoted = false;
  };
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === "\\") {
      const hex = /^x([0-9A-Fa-f]{1,4})/u.exec(raw.slice(index + 1, index + 6));
      const next = raw[index + 1] ?? "";
      if (hex) {
        value += String.fromCodePoint(Number.parseInt(hex[1], 16));
        index += hex[0].length;
      } else {
        value += ESCAPES[next] ?? next;
        index += 1;
      }
    } else if (char === '"') {
      quoted = !quoted;
      wasQuoted = true;
      if (quoted) value = value.trimStart();
    } else if (char === "," && !quoted) push();
    else if (!(wasQuoted && !quoted && /\s/u.test(char))) value += char;
  }
  push();
  return values;
}

export function readQtSettings(source: string, group: string): QtSettings {
  const settings = new Map<string, readonly string[]>();
  let section = "";
  for (const line of source.replace(/^\uFEFF/u, "").split(/\r?\n/u)) {
    if (!line || line.startsWith(";")) continue;
    const header = /^\[(.+)\]\s*$/u.exec(line);
    if (header) {
      section = qtKey(header[1]);
      continue;
    }
    const at = line.indexOf("=");
    if (at <= 0 || section !== group) continue;
    settings.set(qtKey(line.slice(0, at).trim()), qtValues(line.slice(at + 1)));
  }
  return settings;
}
