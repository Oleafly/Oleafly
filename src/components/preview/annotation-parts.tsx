import { useTranslation } from "react-i18next";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { annotationTone, type AnnotationTone, kindTone } from "@/features/pdf-annotations/model";
import { i18n } from "@/i18n";
import { formatRelativeTimeFrom } from "@/lib/intl";
import type { PdfAnnotation } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { ADDED_WORDS, WordChanges } from "./word-diff";

export type AnnotationState = "open" | "proposed" | "accepted" | "rejected" | "revising" | "addressed" | "resolved";

const STATE_TONES: Readonly<Partial<Record<AnnotationState, BadgeVariant>>> = {
  proposed: "info",
  accepted: "success",
  rejected: "muted",
  revising: "warning",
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

export const TONE_CLASSES: Readonly<Record<AnnotationTone, { pin: string; tint: string; ink: string; selected: string }>> = {
  note: { pin: "bg-annotation-pin", tint: "bg-annotation-tint", ink: "text-annotation-ink", selected: "bg-annotation-tint" },
  delete: {
    pin: "bg-annotation-delete-pin",
    tint: "bg-annotation-delete-tint",
    ink: "text-annotation-delete-ink",
    selected: "bg-annotation-delete-tint",
  },
  replace: {
    pin: "bg-annotation-replace-pin",
    tint: "bg-annotation-replace-tint",
    ink: "text-annotation-replace-ink",
    selected: "bg-annotation-replace-tint",
  },
  insert: {
    pin: "bg-annotation-insert-pin",
    tint: "bg-annotation-insert-tint",
    ink: "text-annotation-insert-ink",
    selected: "bg-annotation-insert-tint",
  },
  finding: {
    pin: "bg-annotation-finding-pin",
    tint: "bg-annotation-finding-tint",
    ink: "text-annotation-finding-ink",
    selected: "bg-annotation-finding-tint",
  },
  done: {
    pin: "bg-annotation-done-pin",
    tint: "bg-annotation-done-tint",
    ink: "text-annotation-done-ink",
    selected: "bg-annotation-done-tint",
  },
};

export const PANEL_LIGHT_TONES = [
  "dark:[--annotation-tint:color-mix(in_srgb,#a9def9_60%,white)]",
  "dark:[--annotation-delete-tint:color-mix(in_srgb,#ffadad_60%,white)]",
  "dark:[--annotation-replace-tint:color-mix(in_srgb,#ffd6a5_60%,white)]",
  "dark:[--annotation-insert-tint:color-mix(in_srgb,#fcf6bd_60%,white)]",
  "dark:[--annotation-finding-tint:color-mix(in_srgb,#e4c1f9_60%,white)]",
  "dark:[--annotation-done-tint:color-mix(in_srgb,#d0f4de_60%,white)]",
  "dark:[--annotation-ink:#0c4a6e]",
  "dark:[--annotation-delete-ink:#9f1239]",
  "dark:[--annotation-replace-ink:#9a3412]",
  "dark:[--annotation-insert-ink:#713f12]",
  "dark:[--annotation-finding-ink:#581c87]",
  "dark:[--annotation-done-ink:#14532d]",
].join(" ");

export const SELECTED_CARD_INK = [
  "dark:text-foreground",
  "dark:[--foreground:var(--annotation-pin-ink)]",
  "dark:[--muted-foreground:color-mix(in_srgb,var(--annotation-pin-ink)_68%,transparent)]",
  "dark:[--accent:rgb(0_0_0/0.08)]",
  "dark:[--border:rgb(0_0_0/0.14)]",
  "dark:[--diff-insert:#b6efc8]",
  "dark:[--diff-delete:#ffc2ca]",
  "dark:[--diff-insert-text:oklch(0.508_0.118_165.612)]",
  "dark:[--diff-delete-text:oklch(0.505_0.213_27.518)]",
].join(" ");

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

const BUTTON_TONES: Readonly<Record<AnnotationTone, { rest: string; picked: string }>> = {
  note: {
    rest: "bg-annotation-tint text-annotation-ink hover:bg-annotation-tint hover:text-annotation-ink",
    picked: "bg-annotation-pin text-annotation-pin-ink hover:bg-annotation-pin hover:text-annotation-pin-ink",
  },
  delete: {
    rest: "bg-annotation-delete-tint text-annotation-delete-ink hover:bg-annotation-delete-tint hover:text-annotation-delete-ink",
    picked: "bg-annotation-delete-pin text-annotation-pin-ink hover:bg-annotation-delete-pin hover:text-annotation-pin-ink",
  },
  replace: {
    rest: "bg-annotation-replace-tint text-annotation-replace-ink hover:bg-annotation-replace-tint hover:text-annotation-replace-ink",
    picked: "bg-annotation-replace-pin text-annotation-pin-ink hover:bg-annotation-replace-pin hover:text-annotation-pin-ink",
  },
  insert: {
    rest: "bg-annotation-insert-tint text-annotation-insert-ink hover:bg-annotation-insert-tint hover:text-annotation-insert-ink",
    picked: "bg-annotation-insert-pin text-annotation-pin-ink hover:bg-annotation-insert-pin hover:text-annotation-pin-ink",
  },
  finding: {
    rest: "bg-annotation-finding-tint text-annotation-finding-ink hover:bg-annotation-finding-tint hover:text-annotation-finding-ink",
    picked: "bg-annotation-finding-pin text-annotation-pin-ink hover:bg-annotation-finding-pin hover:text-annotation-pin-ink",
  },
  done: {
    rest: "bg-annotation-done-tint text-annotation-done-ink hover:bg-annotation-done-tint hover:text-annotation-done-ink",
    picked: "bg-annotation-done-pin text-annotation-pin-ink hover:bg-annotation-done-pin hover:text-annotation-pin-ink",
  },
};

export function kindButtonTone(item: PdfAnnotation, selected: boolean): string {
  const tone = BUTTON_TONES[kindTone(item.kind)];
  return selected ? tone.picked : tone.rest;
}

export function kindTagTone(item: PdfAnnotation, selected: boolean): string {
  const tone = TONE_CLASSES[kindTone(item.kind)];
  return selected ? cn(tone.pin, "text-annotation-pin-ink") : cn(tone.tint, tone.ink);
}

export function KindTag({ item, selected = false }: Readonly<{ item: PdfAnnotation; selected?: boolean }>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <Badge size="sm" variant="quiet" className={cn("border-transparent", kindTagTone(item, selected))}>
      {t(($) => $.annotations.kind[item.kind])}
    </Badge>
  );
}

export function StateBadge({ state }: Readonly<{ state: AnnotationState }>) {
  const { t } = useTranslation(["annotations"]);
  const variant = STATE_TONES[state];
  if (state === "open" || !variant) return null;
  return (
    <Badge size="sm" variant={variant}>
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
