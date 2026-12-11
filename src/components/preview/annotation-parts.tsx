import { useTranslation } from "react-i18next";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { annotationTone, type AnnotationTone, kindTone } from "@/features/pdf-annotations/model";
import { i18n } from "@/i18n";
import { formatRelativeTimeFrom } from "@/lib/intl";
import type { PdfAnnotation } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { ADDED_WORDS, WordChanges } from "./word-diff";

export type AnnotationState = "open" | "proposed" | "accepted" | "rejected" | "revising" | "addressed" | "resolved";

const STATE_TONES: Readonly<Record<Exclude<AnnotationState, "open">, BadgeVariant>> = {
  proposed: "info",
  accepted: "success",
  rejected: "muted",
  revising: "warning",
  addressed: "success",
  resolved: "muted",
};

export function annotationState(item: PdfAnnotation, revising = false): AnnotationState {
  if (revising) return "revising";
  if (item.decision) return item.decision;
  if (item.status === "addressed" || item.status === "resolved") return item.status;
  return item.origin === "aiReview" && item.kind !== "comment" ? "proposed" : "open";
}

export function proposes(item: PdfAnnotation): boolean {
  return item.kind === "delete" || item.kind === "replace" || item.kind === "insert";
}

export const TONE_CLASSES: Readonly<Record<AnnotationTone, { pin: string; tint: string; ink: string }>> = {
  note: { pin: "bg-annotation-pin", tint: "bg-annotation-tint", ink: "text-annotation-ink" },
  delete: { pin: "bg-annotation-delete-pin", tint: "bg-annotation-delete-tint", ink: "text-annotation-delete-ink" },
  replace: { pin: "bg-annotation-replace-pin", tint: "bg-annotation-replace-tint", ink: "text-annotation-replace-ink" },
  insert: { pin: "bg-annotation-insert-pin", tint: "bg-annotation-insert-tint", ink: "text-annotation-insert-ink" },
  finding: { pin: "bg-annotation-finding-pin", tint: "bg-annotation-finding-tint", ink: "text-annotation-finding-ink" },
  done: { pin: "bg-annotation-done-pin", tint: "bg-annotation-done-tint", ink: "text-annotation-done-ink" },
};

export function NumberPill({ item, className }: Readonly<{ item: PdfAnnotation; className?: string }>) {
  const tone = TONE_CLASSES[annotationTone(item)].pin;
  return (
    <span
      className={cn(
        "inline-flex h-[1.125rem] min-w-[1.125rem] shrink-0 items-center justify-center rounded-full px-1 text-[0.6875rem] font-medium tabular-nums text-annotation-pin-ink",
        tone,
        className,
      )}
    >
      {item.number}
    </span>
  );
}

export function KindTag({ item }: Readonly<{ item: PdfAnnotation }>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <Badge size="sm" variant="quiet" className={cn("border-transparent", TONE_CLASSES[kindTone(item.kind)].tint, TONE_CLASSES[kindTone(item.kind)].ink)}>
      {t(($) => $.annotations.kind[item.kind])}
    </Badge>
  );
}

export function StateBadge({ state }: Readonly<{ state: AnnotationState }>) {
  const { t } = useTranslation(["annotations"]);
  if (state === "open") return null;
  return (
    <Badge size="sm" variant={STATE_TONES[state]}>
      {t(($) => $.annotations.state[state])}
    </Badge>
  );
}

export function annotationAuthor(item: PdfAnnotation): string {
  if (item.origin !== "aiReview") return i18n.t(($) => $.annotations.bubble.you);
  return item.model
    ? i18n.t(($) => $.annotations.bubble.ai, { model: item.model })
    : i18n.t(($) => $.annotations.bubble.aiPlain);
}

export function annotationTip(item: PdfAnnotation): string {
  const kind = i18n.t(($) => $.annotations.kind[item.kind]);
  const body = proposes(item) ? item.comment || item.quote.text : item.comment || item.rationale || "";
  return [`${item.number} · ${annotationAuthor(item)} · ${kind}`, body.trim()].filter(Boolean).join("\n");
}

export function AnnotationChangeText({ item, className }: Readonly<{ item: PdfAnnotation; className?: string }>) {
  const quote = item.quote.text;
  if (item.kind === "delete") return <WordChanges before={quote} after="" className={className} />;
  if (item.kind === "insert") {
    return (
      <span className={cn("block whitespace-pre-wrap break-words", className)}>
        <span>{quote}</span>
        <span className={ADDED_WORDS}>{item.comment}</span>
      </span>
    );
  }
  return <WordChanges before={quote} after={item.comment} className={className} />;
}

export function AnnotationBubble({ item, now = Date.now() }: Readonly<{ item: PdfAnnotation; now?: number }>) {
  const { t } = useTranslation(["annotations"]);
  const note = item.comment.trim() || item.rationale?.trim() || (item.intent ? t(($) => $.annotations.composer.intent[item.intent ?? "rewrite"]) : "");
  return (
    <span className="flex flex-col gap-1 text-left">
      <span className="flex min-w-0 items-center gap-1.5">
        <NumberPill item={item} />
        <span className="min-w-0 truncate font-medium">{annotationAuthor(item)}</span>
        <span className="shrink-0 font-normal opacity-70">{formatRelativeTimeFrom(item.createdAt, now)}</span>
        <span className="ml-auto shrink-0 font-normal opacity-70">{t(($) => $.annotations.kind[item.kind])}</span>
      </span>
      {proposes(item) && item.quote.text.trim() ? (
        <AnnotationChangeText item={item} className="line-clamp-3 font-normal" />
      ) : note ? (
        <span className="line-clamp-3 font-normal">{note}</span>
      ) : null}
    </span>
  );
}
