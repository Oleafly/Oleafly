import type { PdfRegionSelectionInfo, PdfTextSelectionInfo } from "@oleafly/preview";
import { readJson, removeKey, writeJson } from "@/lib/local-storage";
import type { PdfAnnotationIntent, PdfAnnotationKind } from "@/lib/tauri";

export interface Fractions {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type KeptDraft = { build: string; text: string; intent?: PdfAnnotationIntent | null } & (
  | { from: "text"; selection: PdfTextSelectionInfo; kind: Exclude<PdfAnnotationKind, "region"> }
  | { from: "region"; region: PdfRegionSelectionInfo; fractions: Fractions | null; kind: "region" }
);

const KINDS = new Set<unknown>(["comment", "delete", "replace", "insert"]);
const INTENTS = new Set<unknown>(["rewrite", "shorten", "clarify", "cite", "correct"]);

const keyOf = (projectId: string) => `oleafly.pdf.annotationDraft.${projectId}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function onPage(value: unknown): boolean {
  return isRecord(value) && Number.isInteger(value.page) && isRecord(value.clientRect);
}

function withIntent(draft: KeptDraft): KeptDraft {
  return INTENTS.has(draft.intent) ? draft : { ...draft, intent: null };
}

function parse(value: unknown): KeptDraft | null {
  const draft = parseKept(value);
  return draft ? withIntent(draft) : null;
}

function parseKept(value: unknown): KeptDraft | null {
  if (!isRecord(value) || typeof value.build !== "string" || typeof value.text !== "string") return null;
  if (value.from === "text" && KINDS.has(value.kind) && onPage(value.selection)) {
    const selection = value.selection as Record<string, unknown>;
    return Array.isArray(selection.rects) && typeof selection.text === "string" ? (value as KeptDraft) : null;
  }
  if (value.from === "region" && value.kind === "region" && onPage(value.region) && isRecord((value.region as Record<string, unknown>).rect)) {
    return value as KeptDraft;
  }
  return null;
}

export function keepDraft(projectId: string, draft: KeptDraft): void {
  writeJson(keyOf(projectId), draft);
}

export function keptDraft(projectId: string, build: string): KeptDraft | null {
  const draft = readJson<KeptDraft | null>(keyOf(projectId), null, parse);
  return draft?.build === build ? draft : null;
}

export function dropDraft(projectId: string): void {
  removeKey(keyOf(projectId));
}
