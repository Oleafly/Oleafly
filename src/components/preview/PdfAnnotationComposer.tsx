import { type KeyboardEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Crosshair, Eraser, MessageSquarePlus, MessagesSquare, Replace, TextCursorInput } from "lucide-react";
import { AnchoredPopover, type PopoverAnchor, type PopoverSide } from "@/components/ui/anchored-popover";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { CommentComposer } from "@/components/ui/comments/comment-composer";
import { InlineAlert } from "@/components/ui/inline-alert";
import { KbdShortcut } from "@/components/ui/kbd";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Spinner } from "@/components/ui/spinner";
import { INTENTS } from "@/features/pdf-annotations/model";
import { describeError } from "@/lib/app-error";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import type { PdfAnnotationIntent, PdfAnnotationKind } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { AnnotationCommentKit } from "./annotation-comment-kit";
import { WordChanges } from "./word-diff";

export type TextAnnotationKind = Exclude<PdfAnnotationKind, "region">;

export type ComposerSave = "save" | "act";

export type ComposerLocation =
  | { state: "finding" }
  | { state: "found"; file: string; line: string }
  | { state: "missing" };

export interface ComposerDraft {
  kind: PdfAnnotationKind | null;
  quote: string;
  page: number;
  text: string;
  intent: PdfAnnotationIntent | null;
}

const BESIDE_THE_PASSAGE: readonly PopoverSide[] = ["bottom", "top", "right", "left"];
const KINDS: readonly { kind: TextAnnotationKind; icon: typeof Eraser }[] = [
  { kind: "comment", icon: MessageSquarePlus },
  { kind: "delete", icon: Eraser },
  { kind: "replace", icon: Replace },
  { kind: "insert", icon: TextCursorInput },
];
const SAVE_KEYS = "Mod-Enter";
const ACT_KEYS = "Shift-Mod-Enter";
const QUOTE_TAIL_WORDS = 6;

function hold(event: { preventDefault: () => void }) {
  event.preventDefault();
}

function tailOf(quote: string): string {
  const words = quote.trim().split(/\s+/u);
  return words.length > QUOTE_TAIL_WORDS ? `…${words.slice(-QUOTE_TAIL_WORDS).join(" ")}` : quote.trim();
}

export function savable(kind: PdfAnnotationKind, text: string, intent: PdfAnnotationIntent | null, quote = ""): boolean {
  if (kind === "delete") return true;
  if (kind === "replace") return text.trim() !== "" && text.trim() !== quote.trim();
  if (kind === "insert") return text.trim() !== "";
  return text.trim() !== "" || intent !== null;
}

function Location({ page, location }: Readonly<{ page: number; location: ComposerLocation }>) {
  const { t } = useTranslation(["annotations"]);
  if (location.state === "found") {
    return <>{t(($) => $.annotations.composer.location, { page, file: location.file, line: location.line })}</>;
  }
  if (location.state === "missing") return <>{t(($) => $.annotations.composer.notLocated, { page })}</>;
  return (
    <>
      <span aria-hidden>{t(($) => $.annotations.composer.locating, { page })}</span>
      <span className="sr-only">{t(($) => $.annotations.composer.locatingSpoken)}</span>
    </>
  );
}

function Header({ draft, location }: Readonly<{ draft: ComposerDraft; location: ComposerLocation }>) {
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-md bg-annotation-tint px-2 py-1.5 text-xs">
      {draft.quote.trim() ? (
        <q
          className={cn(
            "line-clamp-2 min-w-0 flex-1 break-words font-serif italic",
            draft.kind === "delete" && "line-through decoration-diff-delete-text/70",
          )}
        >
          {draft.kind === "insert" ? tailOf(draft.quote) : draft.quote}
        </q>
      ) : (
        <span aria-hidden className="flex-1" />
      )}
      <output
        aria-live="polite"
        className={cn(
          "block max-w-[55%] shrink-0 truncate text-[0.6875rem] tabular-nums",
          location.state === "missing" ? "text-muted-foreground" : "text-foreground/70",
        )}
      >
        <Location page={draft.page} location={location} />
      </output>
    </div>
  );
}

function IntentChips({
  intent,
  onIntent,
}: Readonly<{ intent: PdfAnnotationIntent | null; onIntent: (intent: PdfAnnotationIntent | null) => void }>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <fieldset aria-label={t(($) => $.annotations.composer.intentLabel)} className="mx-0 min-w-0 border-0 p-0">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {INTENTS.map((option) => (
          <Chip
            key={option}
            pressed={intent === option}
            onMouseDown={hold}
            onClick={() => onIntent(intent === option ? null : option)}
          >
            {t(($) => $.annotations.composer.intent[option])}
          </Chip>
        ))}
      </div>
    </fieldset>
  );
}

function Actions({
  applies,
  busy,
  ready,
  onSave,
  onDiscard,
}: Readonly<{
  applies: boolean;
  busy: ComposerSave | null;
  ready: boolean;
  onSave: (mode: ComposerSave) => void;
  onDiscard: () => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const disabled = busy !== null || !ready;
  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      <Button type="button" size="xs" variant="ghost" disabled={busy !== null} onClick={onDiscard}>
        {t(($) => $.annotations.composer.discard)}
      </Button>
      {applies ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="gap-1.5"
          disabled={disabled}
          aria-keyshortcuts={ariaKeyShortcuts(ACT_KEYS)}
          onClick={() => onSave("act")}
        >
          {busy === "act" ? <Spinner size="xs" /> : null}
          {t(($) => $.annotations.composer.saveApply)}
          <KbdShortcut aria-hidden keys={ACT_KEYS} size="xs" className="gap-0.5" />
        </Button>
      ) : null}
      <Button
        type="button"
        size="xs"
        className="gap-1.5"
        disabled={disabled}
        aria-keyshortcuts={ariaKeyShortcuts(SAVE_KEYS)}
        onClick={() => onSave("save")}
      >
        {busy === "save" ? <Spinner size="xs" /> : null}
        {t(($) => $.annotations.composer.save)}
        <KbdShortcut aria-hidden keys={SAVE_KEYS} size="xs" className="gap-0.5" />
      </Button>
    </div>
  );
}

function Editor({
  draft,
  location,
  onKind,
  onText,
  onIntent,
  onSave,
  onDiscard,
}: Readonly<{
  draft: ComposerDraft & { kind: PdfAnnotationKind };
  location: ComposerLocation;
  onKind: (kind: TextAnnotationKind) => void;
  onText: (text: string) => void;
  onIntent: (intent: PdfAnnotationIntent | null) => void;
  onSave: (mode: ComposerSave, text: string) => Promise<void>;
  onDiscard: () => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const { kind } = draft;
  const [text, setText] = useState(draft.text);
  const [generation, setGeneration] = useState(0);
  const [busy, setBusy] = useState<ComposerSave | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const ready = savable(kind, text, draft.intent, draft.quote);
  const literal = kind === "replace" || kind === "insert";
  const notes = kind === "comment" || kind === "region";

  const change = (next: string) => {
    setText(next);
    onText(next);
  };
  const pick = (next: TextAnnotationKind) => {
    if (next === "replace" && !text.trim()) {
      change(draft.quote);
      setGeneration((count) => count + 1);
    }
    onKind(next);
  };
  const save = async (mode: ComposerSave) => {
    if (busy || !ready) return;
    setBusy(mode);
    setFailure(null);
    try {
      await onSave(mode, text.trim() === "" ? "" : text);
    } catch (error) {
      setFailure(describeError(error));
      setBusy(null);
    }
  };
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    void save(event.shiftKey && !notes ? "act" : "save");
  };

  return (
    <AnnotationCommentKit>
      <div className="space-y-2" onKeyDownCapture={onKeyDownCapture}>
        <Header draft={draft} location={location} />
        {kind === "region" ? null : (
          <SegmentedControl
            size="sm"
            value={kind}
            onValueChange={pick}
            ariaLabel={t(($) => $.annotations.composer.kindLabel)}
            options={KINDS.map((option) => ({ value: option.kind, label: t(($) => $.annotations.composer.action[option.kind]) }))}
            className="w-full [&>*]:flex-1"
          />
        )}
        <CommentComposer
          key={generation}
          label={t(($) => $.annotations.composer.label[kind])}
          placeholder={t(($) => $.annotations.composer.placeholder[kind])}
          submitLabel={t(($) => $.annotations.composer.save)}
          initial={text}
          autoFocus
          look="message"
          literal={literal}
          actions={null}
          onChange={change}
          onSubmit={() => save("save")}
        />
        {kind === "replace" && text.trim() && text !== draft.quote ? (
          <WordChanges
            before={draft.quote}
            after={text}
            className="max-h-24 overflow-y-auto rounded-sm bg-muted/40 px-2 py-1 text-xs"
          />
        ) : null}
        {notes ? <IntentChips intent={draft.intent} onIntent={onIntent} /> : null}
        {failure ? (
          <InlineAlert className="flex flex-wrap gap-x-1 px-2 py-1">
            <span className="font-medium">{t(($) => $.annotations.composer.notSaved)}</span>
            <span>{failure}</span>
          </InlineAlert>
        ) : null}
        <Actions applies={!notes} busy={busy} ready={ready} onSave={(mode) => void save(mode)} onDiscard={onDiscard} />
      </div>
    </AnnotationCommentKit>
  );
}

function SelectionActions({
  annotate,
  commenting,
  onComment,
  onPick,
}: Readonly<{
  annotate: boolean;
  commenting: boolean;
  onComment?: () => void;
  onPick: (kind: TextAnnotationKind) => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <div className="flex items-center gap-0.5">
      {onComment ? (
        <Button type="button" size="xs" variant="ghost" className="gap-1" disabled={commenting} onMouseDown={hold} onClick={onComment}>
          <MessagesSquare className="size-3.5" />
          {t(($) => $.annotations.composer.coauthors)}
        </Button>
      ) : null}
      {annotate
        ? KINDS.map(({ kind, icon: Icon }) => (
            <Button key={kind} type="button" size="xs" variant="ghost" className="gap-1" onMouseDown={hold} onClick={() => onPick(kind)}>
              <Icon className="size-3.5" />
              {t(($) => $.annotations.composer.action[kind])}
            </Button>
          ))
        : null}
    </div>
  );
}

export function PdfAnnotationComposer({
  anchor,
  contextElement,
  collisionBoundary,
  annotate,
  draft,
  location,
  placing,
  commenting = false,
  onText,
  onComment,
  onPick,
  onIntent,
  onSave,
  onPlace,
  onClose,
  onInteractOutside,
}: Readonly<{
  anchor: PopoverAnchor;
  contextElement: Element | null;
  collisionBoundary?: Element | null;
  annotate: boolean;
  draft: ComposerDraft;
  location: ComposerLocation;
  placing: boolean;
  commenting?: boolean;
  onText: (text: string) => void;
  onComment?: () => void;
  onPick: (kind: TextAnnotationKind) => void;
  onIntent: (intent: PdfAnnotationIntent | null) => void;
  onSave: (mode: ComposerSave, text: string) => Promise<void>;
  onPlace: () => void;
  onClose: () => void;
  onInteractOutside?: (event: Event) => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const composing = useRef(false);
  const editing = !placing && draft.kind !== null;
  return (
    <AnchoredPopover
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onInteractOutside={onInteractOutside}
      onEscapeKeyDown={(event) => {
        if (event.isComposing || composing.current) event.preventDefault();
      }}
      anchor={anchor}
      contextElement={contextElement}
      collisionBoundary={collisionBoundary}
      sides={BESIDE_THE_PASSAGE}
      align="start"
      sideOffset={6}
      ariaLabel={t(($) => $.annotations.composer.title)}
      className={editing ? "w-100 rounded-composer p-2" : "w-auto p-1"}
      onOpenAutoFocus={(event) => {
        if (!editing) event.preventDefault();
      }}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      {editing && draft.kind ? (
        <div
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
        >
          <Editor
            draft={{ ...draft, kind: draft.kind }}
            location={location}
            onKind={onPick}
            onText={onText}
            onIntent={onIntent}
            onSave={onSave}
            onDiscard={onClose}
          />
        </div>
      ) : placing ? (
        <Button type="button" size="xs" variant="ghost" className="gap-1" onMouseDown={hold} onClick={onPlace}>
          <Crosshair className="size-3.5" />
          {t(($) => $.annotations.composer.placeHere)}
        </Button>
      ) : (
        <SelectionActions annotate={annotate} commenting={commenting} onComment={onComment} onPick={onPick} />
      )}
    </AnchoredPopover>
  );
}
