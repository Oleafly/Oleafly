import { invoke } from "@tauri-apps/api/core";
import type { SynctexForwardHit } from "@/lib/tauri";

export type ReviewRef = { kind: "turn"; snapshotId: string } | { kind: "task"; taskId: string; generation: number };

export interface StoredPdf {
  side: "before" | "after";
  origin: "pinned" | "built";
  mainDocument: string;
  roots: string[];
  synctex: boolean;
  size: number;
}

export interface StoredBuild {
  ok: boolean;
  stored: StoredPdf | null;
  log: string;
}

export type ReviewDecisionKind = "accept" | "revert";

export interface ReviewDecisions {
  version: number;
  decisions: Record<string, { decision: ReviewDecisionKind; at: number }>;
}

export interface ReviewDecisionChange {
  id: string;
  decision: ReviewDecisionKind | null;
}

export const pdfReviewStored = (projectId: string, review: ReviewRef) =>
  invoke<StoredPdf | null>("pdf_review_stored", { projectId, review });

export const pdfReviewReadStored = (projectId: string, review: ReviewRef) =>
  invoke<ArrayBuffer>("pdf_review_read_stored", { projectId, review }).then((bytes) => new Uint8Array(bytes));

export const pdfReviewKeepBefore = (projectId: string, review: ReviewRef, bytes: Uint8Array) =>
  invoke<void>("pdf_review_keep_before", bytes, {
    headers: { "x-oleafly-project": projectId, "x-oleafly-review": JSON.stringify(review) },
  });

export const pdfReviewReadBefore = (projectId: string, review: ReviewRef) =>
  invoke<ArrayBuffer>("pdf_review_read_before", { projectId, review }).then((bytes) => new Uint8Array(bytes));

export const pdfReviewBuild = (projectId: string, review: ReviewRef, mainDocument: string) =>
  invoke<StoredBuild>("pdf_review_build", { projectId, review, mainDocument });

export const pdfReviewForward = (projectId: string, review: ReviewRef, file: string, lines: number[]) =>
  invoke<(SynctexForwardHit | null)[]>("pdf_review_forward", { projectId, review, file, lines });

export const synctexForwardLines = (projectId: string, mainDoc: string, file: string, lines: number[]) =>
  invoke<(SynctexForwardHit | null)[]>("synctex_forward_lines", { projectId, mainDoc, file, lines });

export const pdfReviewDecisions = (projectId: string, review: ReviewRef) =>
  invoke<ReviewDecisions>("pdf_review_decisions", { projectId, review });

export const pdfReviewDecide = (projectId: string, review: ReviewRef, changes: ReviewDecisionChange[]) =>
  invoke<ReviewDecisions>("pdf_review_decide", { projectId, review, changes });
