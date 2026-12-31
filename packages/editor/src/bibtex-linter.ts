import { linter, type Diagnostic } from "@codemirror/lint";
import {
  bibtexEntryType,
  isBibtexDirective,
  missingBibtexRequiredFields,
} from "@oleafly/latex";
import { bibtexEntryEnd, type BibtexEntryHead, bibtexEntryHead } from "./bibtex-entries";
import { novalidateDirective } from "./latex-novalidate";
import { editorMessage, type EditorMessageKey } from "./messages";

interface BibtexRange {
  readonly from: number;
  readonly to: number;
}

interface BibtexFieldSpan extends BibtexRange {
  readonly name: string;
  readonly value: string;
  readonly valueFrom: number;
  readonly valueTo: number;
}

interface BibtexEntrySpan {
  readonly type: string;
  readonly typeRange: BibtexRange;
  readonly key: string;
  readonly keyRange: BibtexRange;
  readonly fields: readonly BibtexFieldSpan[];
  readonly complete: boolean;
}

const FIELD_HEAD = /^([A-Za-z][A-Za-z0-9_+:-]*)[ \t\r\n]*=/u;
const YEAR_VALUE = /^\d{4}[a-z]?$/u;
const HEAD_LOOKAHEAD = 128;

function lineEndFrom(text: string, cursor: number): number {
  const newline = text.indexOf("\n", cursor);
  return newline < 0 ? text.length : newline;
}

function skipBlank(text: string, cursor: number, limit: number): number {
  let index = cursor;
  while (index < limit && /\s/u.test(text[index])) index += 1;
  return index;
}

function bracedValueEnd(text: string, cursor: number, limit: number): number {
  let depth = 1;
  let index = cursor + 1;
  while (index < limit && depth > 0) {
    const char = text[index];
    if (char === "\\") index += 1;
    else if (char === "{") depth += 1;
    else if (char === "}") depth -= 1;
    index += 1;
  }
  return index;
}

function quotedValueEnd(text: string, cursor: number, limit: number): number {
  let index = cursor + 1;
  while (index < limit && text[index] !== '"') {
    index += text[index] === "\\" ? 2 : 1;
  }
  return Math.min(index + 1, limit);
}

function bareValueEnd(text: string, cursor: number, limit: number): number {
  let index = cursor;
  while (index < limit && text[index] !== "," && text[index] !== "\n") {
    index += 1;
  }
  return index;
}

function valueEnd(text: string, cursor: number, limit: number): number {
  if (text[cursor] === "{") return bracedValueEnd(text, cursor, limit);
  if (text[cursor] === '"') return quotedValueEnd(text, cursor, limit);
  return bareValueEnd(text, cursor, limit);
}

function unwrapValue(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseFields(
  text: string,
  from: number,
  limit: number,
): BibtexFieldSpan[] {
  const fields: BibtexFieldSpan[] = [];
  let cursor = from;
  while (cursor < limit) {
    cursor = skipBlank(text, cursor, limit);
    if (cursor >= limit) break;
    if (text[cursor] === ",") {
      cursor += 1;
      continue;
    }
    const head = FIELD_HEAD.exec(
      text.slice(cursor, Math.min(limit, cursor + HEAD_LOOKAHEAD)),
    );
    if (!head) {
      cursor = skipToFieldBoundary(text, cursor, limit);
      continue;
    }
    const nameFrom = cursor;
    const valueFrom = skipBlank(text, cursor + head[0].length, limit);
    const valueTo = valueEnd(text, valueFrom, limit);
    fields.push({
      name: head[1].toLowerCase(),
      from: nameFrom,
      to: nameFrom + head[1].length,
      value: unwrapValue(text.slice(valueFrom, valueTo)),
      valueFrom,
      valueTo: Math.max(valueFrom + 1, valueTo),
    });
    cursor = Math.max(valueTo, nameFrom + 1);
  }
  return fields;
}

function skipToFieldBoundary(
  text: string,
  cursor: number,
  limit: number,
): number {
  let index = cursor;
  while (index < limit && text[index] !== ",") index += 1;
  return index + 1;
}

function parseEntry(text: string, head: BibtexEntryHead): { entry: BibtexEntrySpan; next: number } {
  const { type, at, bodyFrom } = head;
  const { end, complete } = bibtexEntryEnd(text, head);
  const keyFrom = skipBlank(text, bodyFrom, end);
  let keyTo = keyFrom;
  while (keyTo < end && text[keyTo] !== "," && !/\s/u.test(text[keyTo])) {
    keyTo += 1;
  }
  const comma = text.indexOf(",", keyFrom);
  const fieldsFrom = comma >= 0 && comma < end ? comma + 1 : end;
  return {
    entry: {
      type,
      typeRange: { from: at + 1, to: at + 1 + type.length },
      key: text.slice(keyFrom, keyTo),
      keyRange: { from: keyFrom, to: Math.max(keyFrom + 1, keyTo) },
      fields: parseFields(text, fieldsFrom, end),
      complete,
    },
    next: complete ? end + 1 : end,
  };
}

export function scanBibtexEntries(text: string): BibtexEntrySpan[] {
  const entries: BibtexEntrySpan[] = [];
  let suppressed = false;
  let lineStart = 0;
  while (lineStart < text.length) {
    const lineEnd = lineEndFrom(text, lineStart);
    const directive = novalidateDirective(text.slice(lineStart, lineEnd));
    if (directive === "file") return [];
    if (directive === "begin" || directive === "end") {
      suppressed = directive === "begin";
      lineStart = lineEnd + 1;
      continue;
    }
    const head = bibtexEntryHead(text, lineStart);
    if (!head) {
      lineStart = lineEnd + 1;
      continue;
    }
    const { entry, next } = parseEntry(text, head);
    if (!suppressed) entries.push(entry);
    if (entry.complete && bibtexEntryHead(text, next)) {
      lineStart = next;
    } else {
      lineStart = lineEndFrom(text, Math.max(next, lineStart)) + 1;
    }
  }
  return entries;
}

function diagnostic(
  range: BibtexRange,
  severity: Diagnostic["severity"],
  key: EditorMessageKey,
  params: Record<string, string>,
): Diagnostic {
  return {
    from: range.from,
    to: Math.max(range.from + 1, range.to),
    severity,
    message: editorMessage(key, params),
    source: editorMessage("bibtex.lint.source"),
  };
}

function checkRequiredFields(entry: BibtexEntrySpan): Diagnostic[] {
  if (!entry.complete || !entry.key) return [];
  const present = new Set(entry.fields.map((field) => field.name));
  return missingBibtexRequiredFields(entry.type, present).map((group) =>
    diagnostic(entry.keyRange, "error", "bibtex.lint.missingRequiredField", {
      entry: `@${entry.type}{${entry.key}}`,
      fields: group.join(" or "),
    }),
  );
}

function checkRepeatedFields(entry: BibtexEntrySpan): Diagnostic[] {
  const seen = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  for (const field of entry.fields) {
    if (seen.has(field.name)) {
      diagnostics.push(
        diagnostic(field, "warning", "bibtex.lint.fieldRepeated", {
          name: field.name,
          key: entry.key,
        }),
      );
    }
    seen.add(field.name);
  }
  return diagnostics;
}

function checkYear(entry: BibtexEntrySpan): Diagnostic[] {
  const year = entry.fields.find((field) => field.name === "year");
  if (!year?.value || YEAR_VALUE.test(year.value)) return [];
  return [
    diagnostic(
      { from: year.valueFrom, to: year.valueTo },
      "warning",
      "bibtex.lint.invalidYear",
      { year: year.value },
    ),
  ];
}

function entryDiagnostics(entry: BibtexEntrySpan): Diagnostic[] {
  if (isBibtexDirective(entry.type)) return [];
  if (!bibtexEntryType(entry.type)) {
    return [
      diagnostic(
        entry.typeRange,
        "warning",
        "bibtex.lint.unknownEntryType",
        { type: entry.type },
      ),
    ];
  }
  return [
    ...checkRequiredFields(entry),
    ...checkRepeatedFields(entry),
    ...checkYear(entry),
  ];
}

export function lintBibtexText(text: string): Diagnostic[] {
  return scanBibtexEntries(text)
    .flatMap(entryDiagnostics)
    .sort(
      (left, right) =>
        left.from - right.from ||
        left.to - right.to ||
        left.message.localeCompare(right.message),
    );
}

export function createBibtexLinter() {
  return linter((view): Diagnostic[] => lintBibtexText(view.state.doc.toString()), {
    delay: 500,
    tooltipFilter: () => [],
  });
}
