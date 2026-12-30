import { getCurrentWindow } from "@tauri-apps/api/window";
import { startAiReview, stopAiReview } from "@/features/pdf-review/ai-review-run";
import { describeError } from "@/lib/app-error";
import { type CompileSuccessCheckpoint, isCompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { logError } from "@/lib/log";
import { replyToPreview } from "@/lib/preview-requests";
import type { PdfAnnotation, PdfAnnotationQuote, SynctexRect } from "@/lib/tauri";
import type { EditMode } from "./apply";
import {
  commentOnSelection,
  editInSource,
  locateAnnotation,
  mainAnnotationPort,
  sectionOutlines,
  sendAnnotations,
} from "./main-port";
import type { CommentSelection, LocateRequest } from "./port";

export interface AnnotationRequest {
  action: string;
  id?: string;
  checkpoint?: unknown;
  quote?: unknown;
  start?: unknown;
  end?: unknown;
  region?: unknown;
  path?: unknown;
  paths?: unknown;
  startLine?: unknown;
  endLine?: unknown;
  selection?: unknown;
  annotations?: unknown;
  annotation?: unknown;
  mode?: unknown;
}

type PagePoint = CommentSelection["start"];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isPoint = (value: unknown): value is PagePoint =>
  isRecord(value) && Number.isFinite(value.page) && Number.isFinite(value.x) && Number.isFinite(value.y);
const isQuote = (value: unknown): value is PdfAnnotationQuote =>
  isRecord(value) && typeof value.text === "string" && typeof value.before === "string" && typeof value.after === "string";
const isRect = (value: unknown): value is SynctexRect =>
  isPoint(value) && Number.isFinite((value as SynctexRect).width) && Number.isFinite((value as SynctexRect).height);

function checkpointOf(value: unknown): CompileSuccessCheckpoint | null {
  return isCompileSuccessCheckpoint(value) ? value : null;
}

function locateRequest({ quote, region, start, end, checkpoint }: AnnotationRequest): LocateRequest | null {
  if (!isQuote(quote)) return null;
  const base = { quote, checkpoint: checkpointOf(checkpoint) };
  if (isRect(region)) return { ...base, region };
  return isPoint(start) && isPoint(end) ? { ...base, start, end } : null;
}

function commentSelection(value: unknown): CommentSelection | null {
  if (!isQuote(value) || !isRecord(value) || !Number.isInteger(value.page) || !isPoint(value.start) || !isPoint(value.end)) {
    return null;
  }
  return { text: value.text, before: value.before, after: value.after, page: value.page as number, start: value.start, end: value.end };
}

function annotationsOf(value: unknown): PdfAnnotation[] | null {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.id === "string")
    ? (value as PdfAnnotation[])
    : null;
}

const EDIT_MODES = new Set<unknown>(["apply", "revise", "revert", "show", "follow"]);

function annotationOf(value: unknown): PdfAnnotation | null {
  return annotationsOf([value])?.[0] ?? null;
}

async function raiseMain() {
  await getCurrentWindow()
    .setFocus()
    .catch(() => {});
}

async function answer(projectId: string, payload: AnnotationRequest): Promise<unknown> {
  const checkpoint = checkpointOf(payload.checkpoint);
  switch (payload.action) {
    case "annotations:locate": {
      const request = locateRequest(payload);
      return request ? locateAnnotation(request) : null;
    }
    case "annotations:compiled-text":
      return typeof payload.path === "string" ? mainAnnotationPort.compiledText("", payload.path, checkpoint) : null;
    case "annotations:typeset-lines":
      return typeof payload.path === "string" && Number.isInteger(payload.startLine) && Number.isInteger(payload.endLine)
        ? mainAnnotationPort.typesetLines("", payload.path, payload.startLine as number, payload.endLine as number, checkpoint)
        : null;
    case "annotations:comment-selection": {
      const selection = commentSelection(payload.selection);
      if (!selection) return "noSource";
      const outcome = await commentOnSelection(selection, checkpoint);
      if (outcome !== "noSource") await raiseMain();
      return outcome;
    }
    case "annotations:outlines":
      return sectionOutlines(Array.isArray(payload.paths) ? payload.paths.filter((path) => typeof path === "string") : []);
    case "annotations:send": {
      const annotations = annotationsOf(payload.annotations);
      if (!annotations) return "sent";
      const outcome = await sendAnnotations(projectId, annotations);
      await raiseMain();
      return outcome;
    }
    case "annotations:apply": {
      const annotation = annotationOf(payload.annotation);
      if (!annotation || !EDIT_MODES.has(payload.mode)) return "noSource";
      const outcome = await editInSource(projectId, annotation, payload.mode as EditMode);
      if (outcome === "inline") await raiseMain();
      return outcome;
    }
    case "annotations:ai-review": {
      const outcome = await startAiReview(projectId);
      if (outcome === "noProvider") await raiseMain();
      return outcome;
    }
    case "annotations:ai-stop":
      stopAiReview();
      return null;
    default:
      return null;
  }
}

export async function answerAnnotations(projectId: string, payload: AnnotationRequest): Promise<void> {
  try {
    const value = await answer(projectId, payload);
    if (payload.id) await replyToPreview(projectId, { id: payload.id, ok: true, value });
  } catch (error) {
    void logError(`answer the PDF window: ${payload.action}`, error);
    if (payload.id) await replyToPreview(projectId, { id: payload.id, ok: false, error: describeError(error) });
  }
}
