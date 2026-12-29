import { EmptyState } from "@/components/ui/empty";
import { EmptyArt } from "@/components/ui/empty-art";
import { pressedKey } from "@oleafly/editor/pressed-key";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FileTextSparkles, PencilSparkles } from "@/components/ui/extra-icons";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { AlertTriangle, CheckCheck, CircleFadingPlus, Crosshair, FileDown, PencilLine, RotateCcw, Send, Sparkles, Trash2, Undo2, User } from "lucide-react";
import { LiveActivityRow } from "@/components/ai/work/LiveActivityRow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SidebarSection } from "@/components/layout/SidebarSection";
import { CommentBody } from "@/components/ui/comments/comment-body";
import { CommentComposer } from "@/components/ui/comments/comment-composer";
import { FloatingSidePanel } from "@/components/ui/floating-side-panel";
import { InlineAlert } from "@/components/ui/inline-alert";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Spinner } from "@/components/ui/spinner";
import { ICON_BUTTON_WIDTH, type ToolbarControl, ToolbarMenuItem, ToolbarOverflow } from "@/components/ui/toolbar-overflow";
import { TONES } from "@/components/ui/tones";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import type { EditMode } from "@/features/pdf-annotations/apply";
import { annotationTone, isDone, lineSpan } from "@/features/pdf-annotations/model";
import type { SectionOutlines } from "@/features/pdf-annotations/port";
import type { AiReviewDone, AiReviewStatus } from "@/features/pdf-review/ai-review-run";
import { typingIn } from "@/features/pdf-review/review-keys";
import { ancestorsAtLine, type SectionHeading } from "@/lib/index/outline";
import { readJson, writeJson } from "@/lib/local-storage";
import { toast } from "@/lib/toast";
import type { PdfAnnotation, PdfAnnotationUpdate } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { confirmAction } from "@/store/confirm-dialog";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import {
  annotationState,
  AnnotationChangeText,
  KindTag,
  kindButtonTone,
  kindTagTone,
  PANEL_LIGHT_TONES,
  proposes,
  SELECTED_CARD_INK,
  StateBadge,
  TONE_CLASSES,
} from "./annotation-parts";
import { AnnotationCommentKit } from "./annotation-comment-kit";
import { ReviewDecisions } from "./PdfReviewBar";
import { REMOVED_WORDS } from "./word-diff";

type Group = "ai" | "mine" | "placing" | "done";
type Filter = "open" | "done" | "all";
type Folded = Readonly<Record<string, Readonly<Partial<Record<Group, boolean>>>>>;

const GROUPS: readonly Group[] = ["ai", "mine", "placing", "done"];
const FOLDED_KEY = "oleafly.pdfAnnotations.folded";
const NO_MEMBERS: never[] = [];
const NO_OUTLINES: SectionOutlines = {};
const LONG_NOTE = 160;

interface Taken {
  id: string;
  undo: () => Promise<unknown>;
}

interface Section {
  key: string;
  file: string | null;
  title: string | null;
  members: PdfAnnotation[];
}

export interface PanelActions {
  onShow: (annotation: PdfAnnotation) => void;
  onEdit: (annotation: PdfAnnotation, mode: EditMode) => Promise<void>;
}

function groupOf(item: PdfAnnotation): Group {
  if (isDone(item)) return "done";
  if (item.placement === "needsPlacing") return "placing";
  return item.origin === "aiReview" ? "ai" : "mine";
}

function shownIn(filter: Filter, group: Group): boolean {
  if (filter === "all") return true;
  return filter === "done" ? group === "done" : group !== "done";
}

function readFolded(value: unknown): Folded {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Folded) : {};
}

function storedFolded(): Folded {
  return readJson<Folded>(FOLDED_KEY, {}, readFolded);
}

function useGroupsOpen(projectId: string | null) {
  const [folded, setFolded] = useState(storedFolded);
  const key = projectId ?? "";
  const mine = folded[key] ?? {};
  const isOpen = (group: Group) => !(mine[group] ?? group === "done");
  const setOpen = (group: Group, open: boolean) => {
    const next = { ...storedFolded(), [key]: { ...mine, [group]: !open } };
    setFolded(next);
    writeJson(FOLDED_KEY, next);
  };
  return { isOpen, setOpen };
}

function fileOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function byPlace(a: PdfAnnotation, b: PdfAnnotation): number {
  if (a.source && b.source) {
    return a.source.path.localeCompare(b.source.path) || a.source.startLine - b.source.startLine || a.number - b.number;
  }
  if (a.source || b.source) return a.source ? -1 : 1;
  return a.page - b.page || a.number - b.number;
}

function placeIn(ordered: readonly PdfAnnotation[], active: PdfAnnotation | undefined, direction: 1 | -1): number {
  const at = active ? ordered.indexOf(active) : -1;
  if (at >= 0 || !active) return at;
  const after = ordered.findIndex((item) => byPlace(item, active) > 0);
  return direction === 1 && after >= 0 ? after - 1 : after;
}

function trailOf({ source }: PdfAnnotation, outlines: SectionOutlines): SectionHeading[] {
  return source ? ancestorsAtLine(outlines[source.path] ?? [], source.startLine) : [];
}

function sectionKey({ source }: PdfAnnotation, heading: SectionHeading | undefined): string {
  return source ? `${source.path}:${heading?.line ?? 0}` : "";
}

function sectionFor(item: PdfAnnotation, heading: SectionHeading | undefined): Section {
  return {
    key: sectionKey(item, heading),
    file: item.source ? fileOf(item.source.path) : null,
    title: heading?.title || null,
    members: [],
  };
}

export function sectionsOf(members: readonly PdfAnnotation[], outlines: SectionOutlines): Section[] {
  const placed = [...members].sort(byPlace).map((item) => ({ item, trail: trailOf(item, outlines) }));
  const parts = new Map<string, Set<number>>();
  for (const { item, trail } of placed) {
    for (const [index, heading] of trail.slice(0, -1).entries()) {
      const key = sectionKey(item, heading);
      parts.set(key, (parts.get(key) ?? new Set()).add(trail[index + 1].line));
    }
  }
  const sections = new Map<string, Section>();
  for (const { item, trail } of placed) {
    const parents = trail.slice(0, -1).filter((heading) => (parts.get(sectionKey(item, heading))?.size ?? 0) > 1);
    for (const heading of [...parents, trail.at(-1)]) {
      const section = sectionFor(item, heading);
      if (!sections.has(section.key)) sections.set(section.key, section);
    }
    sections.get(sectionKey(item, trail.at(-1)))?.members.push(item);
  }
  return [...sections.values()];
}

export function openBySection(items: readonly PdfAnnotation[], outlines: SectionOutlines): Map<string, PdfAnnotation[]> {
  const open = new Map<string, PdfAnnotation[]>();
  for (const item of items) {
    if (!item.source || isDone(item)) continue;
    for (const heading of [undefined, ...trailOf(item, outlines)]) {
      const key = sectionKey(item, heading);
      open.set(key, [...(open.get(key) ?? []), item]);
    }
  }
  return open;
}

function pageOf(item: PdfAnnotation): string {
  return `p. ${item.page}`;
}

function where(item: PdfAnnotation): string {
  return item.source ? `${pageOf(item)} · ${fileOf(item.source.path)}:${lineSpan(item.source)}` : pageOf(item);
}

function Note({ item }: Readonly<{ item: PdfAnnotation }>) {
  const { t } = useTranslation(["annotations", "common"]);
  const [expanded, setExpanded] = useState(false);
  const text = (proposes(item) ? item.rationale : item.comment || item.rationale)?.trim() ?? "";
  const intent = item.intent ? t(($) => $.annotations.composer.intent[item.intent ?? "rewrite"]) : null;
  if (!text) {
    return intent ? <p className="text-xs text-muted-foreground">{intent}</p> : null;
  }
  const long = text.length > LONG_NOTE;
  const body = <CommentBody body={text} members={NO_MEMBERS} className={cn("mt-0 text-[0.8125rem]", !expanded && "line-clamp-3")} />;
  return (
    <div className="space-y-0.5">
      {intent ? <p className="text-xs text-muted-foreground">{intent}</p> : null}
      {long ? (
        <button
          type="button"
          aria-expanded={expanded}
          className="-mx-1 block w-[calc(100%+0.5rem)] rounded-sm px-1 text-left hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground"
          onClick={() => setExpanded((open) => !open)}
        >
          {body}
          <span className="sr-only">{expanded ? t(($) => $.common.actions.showLess) : t(($) => $.common.actions.showMore)}</span>
        </button>
      ) : (
        body
      )}
    </div>
  );
}

function Passage({ item }: Readonly<{ item: PdfAnnotation }>) {
  const { t } = useTranslation(["annotations"]);
  const quote = item.quote.text;
  if (!quote.trim()) return null;
  if (item.kind === "delete") return <p className="line-clamp-3 break-words"><span className={REMOVED_WORDS}>{quote}</span></p>;
  if (item.kind === "replace" || item.kind === "insert") {
    return <AnnotationChangeText item={item} className="line-clamp-4 text-[0.8125rem]" />;
  }
  return <p className="line-clamp-2 break-words text-muted-foreground">{t(($) => $.annotations.panel.quoted, { quote })}</p>;
}

function EditNote({ item, onDone }: Readonly<{ item: PdfAnnotation; onDone: () => void }>) {
  const { t } = useTranslation(["annotations"]);
  const store = usePdfAnnotationsStore.getState;
  const literal = item.kind === "replace" || item.kind === "insert";
  return (
    <AnnotationCommentKit>
      <CommentComposer
        label={t(($) => $.annotations.panel.editComment, { number: item.number })}
        submitLabel={t(($) => $.annotations.composer.save)}
        initial={item.comment}
        autoFocus
        compact
        look="message"
        literal={literal}
        onSubmit={async (comment) => {
          if (!(await store().update([{ id: item.id, comment }]))) throw new Error(store().error ?? "");
          onDone();
        }}
        onCancel={onDone}
      />
    </AnnotationCommentKit>
  );
}

const TRAY_BUTTON = "h-5 min-w-5 gap-1 rounded-full px-1 hover:brightness-95 @[26rem]/card:px-2 [&_svg]:size-3";
const TRAY_LABEL = "hidden @[26rem]/card:inline";

function GroupIcon({ group }: Readonly<{ group: Group }>) {
  if (group === "placing") return <AlertTriangle aria-hidden className={cn("size-3.5", TONES.amber.icon)} />;
  const Icon = { ai: Sparkles, mine: User, done: CheckCheck }[group];
  return <Icon aria-hidden className="size-3.5" />;
}

function ActionTray({ number, tone, children }: Readonly<{ number: number; tone: string; children: ReactNode }>) {
  const { t } = useTranslation(["annotations"]);
  const [open, setOpen] = useState(false);
  return (
    <div
      data-tray=""
      data-open={open || undefined}
      onPointerLeave={() => setOpen(false)}
      className="group/tray relative flex shrink-0 items-center"
    >
      <button
        type="button"
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-full opacity-0 transition-[opacity,filter] duration-150 hover:brightness-95 focus-visible:brightness-90 group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-data-[open]/tray:opacity-100 [&_svg]:size-3",
          tone,
        )}
        aria-label={t(($) => $.annotations.panel.actionsFor, { number })}
        aria-expanded={open}
        onClick={() => setOpen((shown) => !shown)}
      >
        <CircleFadingPlus
          aria-hidden
          className="transition-transform duration-200 ease-in-out group-hover/tray:rotate-45 group-focus-within/tray:rotate-45 group-data-[open]/tray:rotate-45 motion-reduce:transition-none"
        />
      </button>
      <div
        className="absolute left-full top-1/2 z-10 w-max max-w-0 -translate-y-1/2 overflow-hidden transition-[max-width] duration-200 ease-in-out group-hover/tray:max-w-[24rem] group-focus-within/tray:max-w-[24rem] group-data-[open]/tray:max-w-[24rem] motion-reduce:transition-none"
      >
        <div className="invisible flex -translate-x-1 items-center gap-0.5 pl-1 opacity-0 transition-[opacity,translate,visibility] duration-200 ease-in-out group-hover/tray:visible group-hover/tray:translate-x-0 group-hover/tray:opacity-100 group-focus-within/tray:visible group-focus-within/tray:translate-x-0 group-focus-within/tray:opacity-100 group-data-[open]/tray:visible group-data-[open]/tray:translate-x-0 group-data-[open]/tray:opacity-100 motion-reduce:transition-none">
          {children}
        </div>
      </div>
    </div>
  );
}

function CardActions({
  tone,
  item,
  busy,
  onEdit,
  onDecide,
  onStartEdit,
  onDelete,
}: Readonly<{
  tone: string;
  item: PdfAnnotation;
  busy: boolean;
  onEdit: (mode: EditMode) => void;
  onDecide: (update: PdfAnnotationUpdate, undo: PdfAnnotationUpdate) => void;
  onStartEdit: () => void;
  onDelete: () => void;
}>) {
  const { t } = useTranslation(["annotations", "common"]);
  const at = { number: item.number };
  if (busy) {
    return (
      <span role="status" className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
        <Spinner size="xs" />
        {t(($) => $.annotations.panel.revising)}
      </span>
    );
  }
  const finding = item.origin === "aiReview";
  const decided = Boolean(item.decision);
  const reopen = { id: item.id, decision: null, status: "draft" as const };
  if (finding && !decided && item.status !== "resolved") {
    const proposal = proposes(item);
    return (
      <>
        {proposal ? null : (
          <Button type="button" size="xs" variant="ghost" className={cn(TRAY_BUTTON, tone)} onClick={() => onEdit("revise")} aria-label={t(($) => $.annotations.panel.reviseOne, at)}>
            <FileTextSparkles aria-hidden />
            <span className={TRAY_LABEL}>{t(($) => $.annotations.panel.revise)}</span>
          </Button>
        )}
        <ReviewDecisions
          change={{ number: item.number, state: "applied" }}
          subject="annotation"
          decision={null}
          busy={false}
          pressing={null}
          onAccept={() => (proposal ? onEdit("apply") : onEdit("revise"))}
          onRevert={() => onDecide({ id: item.id, decision: "rejected" }, reopen)}
          onComment={onStartEdit}
        />
      </>
    );
  }
  const applied = Boolean(item.applied);
  const resolved = item.status === "resolved" || item.status === "addressed" || decided;
  return (
    <>
      {!resolved ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className={cn(TRAY_BUTTON, tone)}
          onClick={() => onEdit(proposes(item) ? "apply" : "revise")}
          aria-label={proposes(item) ? t(($) => $.annotations.panel.applyOne, at) : t(($) => $.annotations.panel.reviseOne, at)}
        >
          <FileTextSparkles aria-hidden />
          <span className={TRAY_LABEL}>{proposes(item) ? t(($) => $.annotations.panel.apply) : t(($) => $.annotations.panel.revise)}</span>
        </Button>
      ) : null}
      {applied ? (
        <Button type="button" size="xs" variant="ghost" className={cn(TRAY_BUTTON, tone)} onClick={() => onEdit("revert")} aria-label={t(($) => $.annotations.panel.revertOne, at)}>
          <Undo2 aria-hidden />
          <span className={TRAY_LABEL}>{t(($) => $.annotations.panel.revert)}</span>
        </Button>
      ) : null}
      {!applied ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className={cn(TRAY_BUTTON, tone)}
          onClick={() =>
            resolved ? onDecide(reopen, { id: item.id, status: item.status, decision: item.decision ?? null }) : onDecide({ id: item.id, status: "resolved" }, reopen)
          }
          aria-label={resolved ? t(($) => $.annotations.panel.reopen, at) : t(($) => $.annotations.panel.resolve, at)}
        >
          {resolved ? <RotateCcw aria-hidden /> : <CheckCheck aria-hidden />}
          <span className={TRAY_LABEL}>
            {resolved ? t(($) => $.annotations.panel.reopenButton) : t(($) => $.annotations.panel.resolveButton)}
          </span>
        </Button>
      ) : null}
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className={cn(TRAY_BUTTON, tone)}
        onClick={onStartEdit}
        aria-label={t(($) => $.annotations.panel.edit, at)}
      >
        <PencilSparkles aria-hidden />
        <span className={TRAY_LABEL}>{t(($) => $.common.actions.edit)}</span>
      </Button>
      <Button
        danger
        type="button"
        size="xs"
        variant="ghost"
        className={cn(TRAY_BUTTON, tone)}
        onClick={onDelete}
        aria-label={t(($) => $.annotations.panel.delete, at)}
      >
        <Trash2 aria-hidden />
        <span className={TRAY_LABEL}>{t(($) => $.common.actions.delete)}</span>
      </Button>
    </>
  );
}

function PlaceAgain({ placing, onPlaceAgain }: Readonly<{ placing: boolean; onPlaceAgain: () => void }>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <div className="space-y-1.5 pt-0.5">
      <p className="text-xs text-muted-foreground">
        {placing ? t(($) => $.annotations.panel.placing) : t(($) => $.annotations.panel.notFound)}
      </p>
      <Button variant="outline" size="xs" className="gap-1" onClick={onPlaceAgain}>
        <Crosshair className="size-3" />
        {placing ? t(($) => $.annotations.composer.cancel) : t(($) => $.annotations.panel.placeAgain)}
      </Button>
    </div>
  );
}

function pillTone(item: PdfAnnotation, picked: boolean): string {
  const tone = TONE_CLASSES[annotationTone(item)];
  return picked ? cn(tone.pin, "text-annotation-pin-ink") : cn(tone.tint, tone.ink);
}

function AnnotationCard({
  item,
  active,
  activeRef,
  picked,
  placing,
  editing,
  busy,
  onPick,
  onShow,
  onPlaceAgain,
  onEdit,
  onDecide,
  onStartEdit,
  onDone,
  onDelete,
}: Readonly<{
  item: PdfAnnotation;
  active: boolean;
  activeRef: RefObject<HTMLLIElement | null>;
  picked: boolean;
  placing: boolean;
  editing: boolean;
  busy: boolean;
  onPick: () => void;
  onShow: () => void;
  onPlaceAgain: () => void;
  onEdit: (mode: EditMode) => void;
  onDecide: (update: PdfAnnotationUpdate, undo: PdfAnnotationUpdate) => void;
  onStartEdit: () => void;
  onDone: () => void;
  onDelete: () => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const include = t(($) => $.annotations.panel.include, { number: item.number });
  const state = annotationState(item, busy);
  const done = isDone(item);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the page button in the card is the keyboard path to the same action
    <li // NOSONAR - the page button in the card is the keyboard path; a tab stop on the card would duplicate it
      ref={active ? activeRef : undefined}
      data-annotation-id={item.id}
      aria-current={active || undefined}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button, a, input, textarea, [contenteditable='true']")) return;
        if (window.getSelection()?.toString()) return;
        onShow();
      }}
      className={cn(
        "group/row @container/card mx-1 flex cursor-pointer gap-2 rounded-md py-1.5 pl-1.5 pr-2 text-[0.8125rem] transition-colors",
        active ? cn(TONE_CLASSES[annotationTone(item)].selected, SELECTED_CARD_INK) : "hover:bg-accent/50",
        done && "text-muted-foreground",
      )}
    >
      <Tooltip label={include} side="left" className="h-fit shrink-0">
        <button
          type="button"
          aria-pressed={picked}
          aria-label={include}
          onClick={onPick}
          className={cn(
            "mt-0.5 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full px-1 text-[0.6875rem] font-medium tabular-nums transition-colors focus-visible:bg-focus focus-visible:text-focus-foreground",
            pillTone(item, picked),
          )}
        >
          {item.number}
        </button>
      </Tooltip>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-1">
          <KindTag item={item} selected={active} />
          {item.category ? (
            <Badge size="sm" variant="primaryGhost">
              {t(($) => $.annotations.category[item.category ?? "clarity"])}
            </Badge>
          ) : null}
          <StateBadge state={state} />
          {editing ? null : (
            <ActionTray number={item.number} tone={kindTagTone(item, active)}>
              <CardActions
                tone={kindButtonTone(item, active)}
                item={item}
                busy={busy}
                onEdit={onEdit}
                onDecide={onDecide}
                onStartEdit={onStartEdit}
                onDelete={onDelete}
              />
            </ActionTray>
          )}
          <Tooltip label={where(item)} side="top" className="ml-auto h-fit shrink-0">
            <button
              type="button"
              onClick={onShow}
              className="rounded-sm px-1 text-[0.6875rem] tabular-nums text-muted-foreground transition-opacity duration-200 hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground group-has-[[data-tray]:hover]/row:opacity-0 group-has-[[data-tray]:focus-within]/row:opacity-0 group-has-[[data-tray][data-open]]/row:opacity-0"
              aria-label={t(($) => $.annotations.panel.showWhere, { number: item.number, where: where(item) })}
            >
              {pageOf(item)}
            </button>
          </Tooltip>
        </div>
        <button
          type="button"
          tabIndex={-1}
          onClick={onShow}
          className="-mx-1 block w-[calc(100%+0.5rem)] cursor-pointer rounded-sm px-1 text-left"
        >
          <Passage item={item} />
        </button>
        {editing ? <EditNote item={item} onDone={onDone} /> : <Note item={item} />}
        {item.placement === "needsPlacing" && !done ? <PlaceAgain placing={placing} onPlaceAgain={onPlaceAgain} /> : null}
      </div>
    </li>
  );
}

function SectionRow({
  section,
  open,
  isPicked,
  onPick,
  onSend,
}: Readonly<{
  section: Section;
  open: PdfAnnotation[];
  isPicked: (item: PdfAnnotation) => boolean;
  onPick: (picked: boolean) => void;
  onSend: () => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  if (section.file === null) return null;
  const label = [section.file, section.title].filter(Boolean).join(" · ");
  const heading = <p className="min-w-0 flex-1 truncate text-[0.6875rem] font-medium text-muted-foreground">{label}</p>;
  if (open.length === 0) return <div className="flex px-2.5 pb-0.5 pt-1.5">{heading}</div>;
  const name = section.title ?? section.file;
  const picked = open.filter(isPicked).length;
  const include = t(($) => $.annotations.panel.includeSection, { section: name });
  const send = t(($) => $.annotations.panel.sendSection, { section: name, n: open.length });
  return (
    <div data-section-actions="" className="flex items-center gap-2 pb-0.5 pl-2.5 pr-2 pt-1">
      <Tooltip label={include} side="left" className="h-fit shrink-0">
        <Checkbox
          className="size-[1.125rem]"
          aria-label={include}
          checked={picked === open.length || (picked > 0 && "indeterminate")}
          onCheckedChange={(checked) => onPick(checked === true)}
        />
      </Tooltip>
      {heading}
      <Tooltip label={send} side="top" className="h-fit shrink-0">
        <Button type="button" size="xs" variant="ghost" className="gap-1 tabular-nums" aria-label={send} onClick={onSend}>
          <Send aria-hidden />
          {open.length}
        </Button>
      </Tooltip>
    </div>
  );
}

type PanelT = TFunction<["annotations", "common"]>;

function counted(t: PanelT, files: number, findings: number) {
  return {
    files: t(($) => $.annotations.panel.ai.files, { count: files }),
    findings: t(($) => $.annotations.panel.ai.findings, { count: findings }),
  };
}

function reviewLabel(t: PanelT, status: AiReviewStatus): string {
  if (status.files === 0) return t(($) => $.annotations.panel.aiReviewingPlain);
  const counts = counted(t, status.files, status.findings);
  return status.model
    ? t(($) => $.annotations.panel.ai.running, { ...counts, model: status.model })
    : t(($) => $.annotations.panel.ai.runningPlain, counts);
}

function doneLines(t: PanelT, done: AiReviewDone): string[] {
  const counts = counted(t, done.files, done.added);
  if (done.added === 0 && done.dropped === 0) return [t(($) => $.annotations.panel.ai.none, counts)];
  const lines = [t(($) => $.annotations.panel.ai.found, counts)];
  if (done.dropped > 0) lines.push(t(($) => $.annotations.panel.ai.dropped, { count: done.dropped }));
  if (done.files < done.total) lines.push(t(($) => $.annotations.panel.ai.cut, { done: done.files, total: done.total }));
  return lines;
}

function AiRun({
  status,
  done,
  findings,
  onStop,
  onRetry,
  onAcceptAll,
  onRevertAll,
  onRejectAll,
}: Readonly<{
  status: AiReviewStatus | null;
  done: AiReviewDone | null;
  findings: readonly PdfAnnotation[];
  onStop?: () => void;
  onRetry?: () => void;
  onAcceptAll: () => void;
  onRevertAll: () => void;
  onRejectAll: () => void;
}>) {
  const { t } = useTranslation(["annotations", "common"]);
  if (status?.running) {
    return (
      <div className="flex items-center gap-1 px-2.5 py-1 text-xs" data-testid="ai-review-status">
        <output aria-live="polite" className="block min-w-0 flex-1">
          <LiveActivityRow label={reviewLabel(t, status)} icon={<PencilSparkles aria-hidden className="size-4 opacity-70" />} />
        </output>
        {onStop ? (
          <Button variant="ghost" size="xs" onClick={onStop}>
            {t(($) => $.annotations.panel.ai.stop)}
          </Button>
        ) : null}
      </div>
    );
  }
  if (status?.failure) {
    return (
      <div className="flex items-start gap-1.5 px-2.5 py-1.5" data-testid="ai-review-status">
        <InlineAlert className="min-w-0 flex-1">{status.failure}</InlineAlert>
        {onRetry ? (
          <Button variant="ghost" size="xs" className="shrink-0" onClick={onRetry}>
            {t(($) => $.annotations.panel.ai.retry)}
          </Button>
        ) : null}
      </div>
    );
  }
  if (!done) return null;
  const proposed = findings.filter((item) => proposes(item) && !item.decision && !isDone(item)).length;
  const undecided = findings.filter((item) => !item.decision && !isDone(item)).length;
  const accepted = findings.filter((item) => item.decision === "accepted" && item.applied).length;
  return (
    <div className="space-y-1 px-2.5 py-1.5 text-xs" data-testid="ai-review-status">
      <output aria-live="polite" className="block text-muted-foreground">
        {doneLines(t, done).join(" ")}
      </output>
      {proposed + accepted + undecided > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          {proposed > 0 ? (
            <Button size="xs" variant="secondary" onClick={onAcceptAll}>
              {t(($) => $.annotations.panel.ai.acceptAll, { n: proposed })}
            </Button>
          ) : null}
          {accepted > 0 ? (
            <Button size="xs" variant="ghost" onClick={onRevertAll}>
              {t(($) => $.annotations.panel.ai.revertAll)}
            </Button>
          ) : null}
          {undecided > 0 ? (
            <Button size="xs" variant="ghost" onClick={onRejectAll}>
              {t(($) => $.annotations.panel.ai.rejectAll)}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function keyAction(event: KeyboardEvent): string | null {
  if (event.key === "Enter" && event.shiftKey && (event.metaKey || event.ctrlKey)) return "send";
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (event.key === "Enter") return "show";
  if (event.key === "Backspace" || event.key === "Delete") return "delete";
  const key = pressedKey(event);
  return ["j", "k", "n", "a", "r", "c", "u", "e"].includes(key) ? key : null;
}

export function PdfAnnotationsPanel({
  id,
  open,
  placingId,
  revising = [],
  outlines = NO_OUTLINES,
  onClose,
  onShow,
  onPlaceAgain,
  onSend,
  onEdit,
  onAiReview,
  aiReview = null,
  aiDone = null,
  onAiReviewStop,
  onExport,
}: Readonly<{
  id: string;
  open: boolean;
  placingId: string | null;
  revising?: readonly string[];
  outlines?: SectionOutlines;
  onClose: () => void;
  onPlaceAgain: (annotation: PdfAnnotation | null) => void;
  onSend: (annotations: PdfAnnotation[]) => void;
  onAiReview?: () => void;
  aiReview?: AiReviewStatus | null;
  aiDone?: AiReviewDone | null;
  onAiReviewStop?: () => void;
  onExport?: () => void;
}> &
  PanelActions) {
  const { t } = useTranslation(["annotations", "common"]);
  const aiReviewing = aiReview?.running === true;
  const projectId = usePdfAnnotationsStore((state) => state.projectId);
  const items = usePdfAnnotationsStore((state) => state.items);
  const activeId = usePdfAnnotationsStore((state) => state.activeId);
  const error = usePdfAnnotationsStore((state) => state.error);
  const loaded = usePdfAnnotationsStore((state) => state.loaded);
  const readOnly = usePdfAnnotationsStore((state) => state.readOnly);
  const setAside = usePdfAnnotationsStore((state) => state.setAside);
  const [filter, setFilter] = useState<Filter>("all");
  const [followedId, setFollowedId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Readonly<Record<string, boolean>>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [taken, setTaken] = useState<readonly Taken[]>([]);
  const groups = useGroupsOpen(projectId);
  const activeRef = useRef<HTMLLIElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef<EventTarget | null>(null);
  const store = usePdfAnnotationsStore.getState;
  const isPicked = (item: PdfAnnotation) => picked[item.id] ?? item.status === "draft";
  const included = items.filter(isPicked);
  const activeItem = items.find((item) => item.id === activeId);
  const activeGroup = activeItem ? groupOf(activeItem) : null;
  const activeFolded = activeGroup !== null && !groups.isOpen(activeGroup);
  if (activeItem && activeItem.id !== followedId) {
    setFollowedId(activeItem.id);
    if (!shownIn(filter, groupOf(activeItem))) setFilter("all");
  }
  const openCount = items.filter((item) => !isDone(item)).length;
  const openIn = useMemo(() => openBySection(items, outlines), [items, outlines]);
  const findings = items.filter((item) => item.origin === "aiReview");
  const sections = GROUPS.filter((group) => shownIn(filter, group))
    .map((group) => ({ group, members: items.filter((item) => groupOf(item) === group) }))
    .filter(({ group, members }) => members.length > 0 || (group === "ai" && (aiReview !== null || aiDone !== null)));
  const ordered = sections.flatMap(({ group, members }) => (groups.isOpen(group) ? sectionsOf(members, outlines).flatMap((section) => section.members) : []));

  const revealedFor = useRef<string | null>(null);
  useEffect(() => {
    if (revealedFor.current === activeId) return;
    revealedFor.current = activeId;
    if (activeFolded && activeGroup) groups.setOpen(activeGroup, true);
  }, [activeId, activeFolded, activeGroup, groups]);

  useEffect(() => {
    const item = activeRef.current;
    const body = item?.closest<HTMLElement>("[data-side-panel-body]");
    if (!open || !activeId || activeFolded || !item || !body) return;
    const shown = body.getBoundingClientRect();
    const box = item.getBoundingClientRect();
    if (box.top < shown.top) body.scrollTop -= shown.top - box.top;
    else if (box.bottom > shown.bottom) body.scrollTop += box.bottom - shown.bottom;
  }, [open, activeId, activeFolded]);

  const remove = async (targets: readonly PdfAnnotation[]) => {
    if (targets.length === 0 || !(await store().remove(targets.map((item) => item.id)))) return;
    const message =
      targets.length === 1
        ? t(($) => $.annotations.panel.deleted, { number: targets[0].number })
        : t(($) => $.annotations.panel.deletedAll, { count: targets.length });
    toast.info(message, {
      label: t(($) => $.annotations.composer.restore),
      onClick: () => void store().restore(targets),
    });
  };

  const pickSection = (section: Section, next: boolean) => {
    const members = openIn.get(section.key) ?? NO_MEMBERS;
    setPicked((current) => ({ ...current, ...Object.fromEntries(members.map((item) => [item.id, next])) }));
  };

  const clearAll = async () => {
    const confirmed = await confirmAction({
      message: t(($) => $.annotations.panel.clearConfirm),
      confirmLabel: t(($) => $.annotations.panel.clear),
      destructive: true,
    });
    if (confirmed) await remove(items);
  };

  const decide = (update: PdfAnnotationUpdate, undo: PdfAnnotationUpdate) => {
    setTaken((stack) => [...stack, { id: update.id, undo: () => store().update([undo]) }]);
    void store().update([update]);
  };

  const editWith = (item: PdfAnnotation, mode: EditMode) => {
    if (mode === "apply" || mode === "revise") {
      setTaken((stack) => [...stack, { id: item.id, undo: () => onEdit({ ...item, ...store().items.find((entry) => entry.id === item.id) }, "revert") }]);
    }
    void onEdit(item, mode);
  };

  const takeBack = () => {
    const last = taken.at(-1);
    if (!last) return;
    setTaken((stack) => stack.slice(0, -1));
    void last.undo();
  };

  const acceptAll = async () => {
    for (const item of findings.filter((entry) => proposes(entry) && !entry.decision && !isDone(entry))) {
      await onEdit(item, "apply");
    }
  };

  const revertAll = async () => {
    for (const item of findings.filter((entry) => entry.decision === "accepted" && entry.applied)) await onEdit(item, "revert");
  };

  const rejectAll = () => {
    const updates = findings
      .filter((item) => !item.decision && !isDone(item))
      .map((item) => ({ id: item.id, decision: "rejected" as const }));
    void store().update(updates);
  };

  const step = (direction: 1 | -1, openOnly = false) => {
    if (ordered.length === 0) return;
    const at = placeIn(ordered, activeItem, direction);
    for (let offset = 1; offset <= ordered.length; offset += 1) {
      const next = ordered[(((at + direction * offset) % ordered.length) + ordered.length) % ordered.length];
      if (openOnly && isDone(next)) continue;
      onShow(next);
      return;
    }
  };

  const runKey = (action: string, item: PdfAnnotation | undefined): boolean => {
    if (action === "send") {
      onSend(included);
      return true;
    }
    if (action === "j" || action === "k" || action === "n") {
      step(action === "k" ? -1 : 1, action === "n");
      return true;
    }
    if (action === "u") {
      takeBack();
      return true;
    }
    if (!item) return false;
    if (action === "show") void onEdit(item, "show");
    else if (action === "delete") void remove([item]);
    else if (action === "e" || action === "c") setEditingId(item.id);
    else if (action === "a" && !isDone(item)) editWith(item, proposes(item) ? "apply" : "revise");
    else if (action === "r" && item.origin === "aiReview" && !item.decision) {
      decide({ id: item.id, decision: "rejected" }, { id: item.id, decision: null });
    } else return false;
    return true;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (typingIn(event.target) || event.defaultPrevented) return;
    const action = keyAction(event);
    if (!action) return;
    if (action === "show" && event.target instanceof Element && event.target.closest("[data-section-actions]")) return;
    if (runKey(action, activeItem)) event.preventDefault();
  };

  const keysRef = useRef(onKeyDown);
  keysRef.current = onKeyDown;
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const listen = (event: KeyboardEvent) => keysRef.current(event);
    const onFocus = (event: FocusEvent) => {
      focusedRef.current = event.target;
    };
    list.addEventListener("keydown", listen);
    list.addEventListener("focusin", onFocus);
    return () => {
      list.removeEventListener("keydown", listen);
      list.removeEventListener("focusin", onFocus);
    };
  }, []);

  useLayoutEffect(() => {
    const last = focusedRef.current;
    if (!(last instanceof Node) || last.isConnected) return;
    focusedRef.current = null;
    if (document.activeElement === document.body) listRef.current?.focus({ preventScroll: true });
  });

  const groupTitle = (group: Group) => t(($) => $.annotations.panel.groups[group]);

  let content: ReactNode;
  if (!loaded && !error) {
    content = (
      <output aria-live="polite" className="block px-2.5 py-2 text-xs">
        <LiveActivityRow label={t(($) => $.annotations.panel.loading)} icon={<PencilLine aria-hidden className="size-4 opacity-70" />} />
      </output>
    );
  } else if (items.length === 0 && !aiReview && !aiDone) {
    content = (
      <EmptyState
        size="compact"
        className="px-3 pb-6 pt-[6.25rem]"
        icon={<EmptyArt name="annotations" className="max-w-[13rem]" />}
        title={t(($) => $.annotations.panel.emptyTitle)}
        description={t(($) => $.annotations.panel.empty)}
      />
    );
  } else if (sections.length === 0) {
    content = (
      <EmptyState
        size="compact"
        className="px-3 pb-6 pt-[6.25rem]"
        icon={<EmptyArt name="annotations" className="max-w-[13rem]" />}
        description={filter === "done" ? t(($) => $.annotations.panel.noneDone) : t(($) => $.annotations.panel.noneOpen)}
      />
    );
  } else {
    content = (
      <div>
        {sections.map(({ group, members }) => (
          <SidebarSection
            key={group}
            id={`${id}-${group}`}
            headingLevel="h3"
            open={groups.isOpen(group)}
            onOpenChange={(next) => groups.setOpen(group, next)}
            icon={<GroupIcon group={group} />}
            title={groupTitle(group)}
            count={members.length}
          >
            {group === "ai" ? (
              <AiRun
                status={aiReview}
                done={aiDone}
                findings={findings}
                onStop={onAiReviewStop}
                onRetry={onAiReview}
                onAcceptAll={() => void acceptAll()}
                onRevertAll={() => void revertAll()}
                onRejectAll={rejectAll}
              />
            ) : null}
            {sectionsOf(members, outlines).map((section) => (
              <div key={section.key || "none"}>
                <SectionRow
                  section={section}
                  open={group === "done" ? NO_MEMBERS : (openIn.get(section.key) ?? NO_MEMBERS)}
                  isPicked={isPicked}
                  onPick={(next) => pickSection(section, next)}
                  onSend={() => onSend(openIn.get(section.key) ?? NO_MEMBERS)}
                />
                <ul className="pb-1 empty:hidden">
                  {section.members.map((item) => (
                    <AnnotationCard
                      key={item.id}
                      item={item}
                      active={item.id === activeId}
                      activeRef={activeRef}
                      picked={isPicked(item)}
                      placing={placingId === item.id}
                      editing={editingId === item.id}
                      busy={revising.includes(item.id)}
                      onPick={() => setPicked((current) => ({ ...current, [item.id]: !isPicked(item) }))}
                      onShow={() => {
                        onShow(item);
                        void onEdit(item, "follow");
                      }}
                      onPlaceAgain={() => onPlaceAgain(placingId === item.id ? null : item)}
                      onEdit={(mode) => editWith(item, mode)}
                      onDecide={decide}
                      onStartEdit={() => setEditingId(item.id)}
                      onDone={() => setEditingId(null)}
                      onDelete={() => void remove([item])}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </SidebarSection>
        ))}
      </div>
    );
  }

  const doneCount = items.length - openCount;
  const aiLabel = t(($) => $.annotations.panel.aiReview);
  const toolbarControls: ToolbarControl[] = [];
  if (onAiReview) {
    toolbarControls.push({
      id: "ai-review",
      width: ICON_BUTTON_WIDTH,
      foldOrder: 2,
      render: () => (
        <TooltipIconButton
          label={aiLabel}
          tooltip={t(($) => $.annotations.panel.aiReviewHint)}
          className="size-7 shrink-0"
          aria-busy={aiReviewing || undefined}
          disabled={aiReviewing || readOnly}
          onClick={onAiReview}
        >
          {aiReviewing ? <Spinner size="xs" /> : <PencilSparkles aria-hidden />}
        </TooltipIconButton>
      ),
      renderMenu: () => <ToolbarMenuItem icon={PencilSparkles} label={aiLabel} disabled={aiReviewing || readOnly} onSelect={onAiReview} />,
    });
  }
  if (onExport && items.length > 0) {
    toolbarControls.push({
      id: "export",
      width: ICON_BUTTON_WIDTH,
      foldOrder: 1,
      render: () => (
        <TooltipIconButton label={t(($) => $.annotations.panel.export)} className="size-7 shrink-0" onClick={onExport}>
          <FileDown aria-hidden />
        </TooltipIconButton>
      ),
      renderMenu: () => <ToolbarMenuItem icon={FileDown} label={t(($) => $.annotations.panel.export)} onSelect={onExport} />,
    });
  }
  if (items.length > 0) {
    toolbarControls.push({
      id: "clear",
      width: ICON_BUTTON_WIDTH,
      foldOrder: 0,
      render: () => (
        <TooltipIconButton danger label={t(($) => $.annotations.panel.clear)} className="size-7 shrink-0" onClick={() => void clearAll()}>
          <Trash2 aria-hidden />
        </TooltipIconButton>
      ),
      renderMenu: () => (
        <DropdownMenuItem onSelect={() => void clearAll()} className="text-destructive focus:text-destructive">
          <Trash2 aria-hidden className="size-4" />
          {t(($) => $.annotations.panel.clear)}
        </DropdownMenuItem>
      ),
    });
  }
  return (
    <FloatingSidePanel
      id={id}
      open={open}
      side="right"
      docked
      className={PANEL_LIGHT_TONES}
      title={t(($) => $.annotations.panel.title)}
      closeLabel={t(($) => $.annotations.panel.close)}
      onClose={onClose}
      toolbar={
        <div className="flex items-center gap-1 px-2 py-1">
          <SegmentedControl
            size="sm"
            value={filter}
            onValueChange={setFilter}
            ariaLabel={t(($) => $.annotations.panel.filter.label)}
            options={[
              { value: "all", label: t(($) => $.annotations.panel.filter.all), count: items.length },
              { value: "open", label: t(($) => $.annotations.panel.filter.open), count: openCount },
              { value: "done", label: t(($) => $.annotations.panel.filter.done), count: doneCount },
            ]}
          />
          <ToolbarOverflow
            label={t(($) => $.annotations.panel.more)}
            controls={toolbarControls}
            showAllUntilMeasured
            className="justify-end"
          />
        </div>
      }
      bodyClassName="px-0 pb-2 pt-0"
      footer={
        items.length > 0 ? (
          <Button
            size="sm"
            className="ml-auto"
            disabled={included.length === 0}
            aria-label={t(($) => $.annotations.panel.send, { n: included.length })}
            onClick={() => onSend(included)}
          >
            <Send />
            {t(($) => $.annotations.panel.sendLabel)}
            <Badge variant="onPrimary" size="sm" className="tabular-nums">
              {included.length}
            </Badge>
          </Button>
        ) : null
      }
    >
      <div ref={listRef} tabIndex={-1} data-annotation-list="">
        {error ? (
          <div className="mb-2">
            <InlineAlert>{t(($) => $.annotations.panel.failed, { error })}</InlineAlert>
          </div>
        ) : null}
        {readOnly ? (
          <div className="mb-2">
            <InlineAlert>{t(($) => $.annotations.panel.readOnly)}</InlineAlert>
          </div>
        ) : null}
        {setAside ? (
          <div className="mb-2">
            <InlineAlert>{t(($) => $.annotations.panel.setAside)}</InlineAlert>
          </div>
        ) : null}
        {content}
      </div>
    </FloatingSidePanel>
  );
}
