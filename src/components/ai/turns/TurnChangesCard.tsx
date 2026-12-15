import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { TFunction } from "i18next";
import {
  ChevronRight,
  FileDiff,
  GitCommitHorizontal,
  GitCompareArrows,
  type LucideIcon,
  RotateCcw,
  RotateCw,
  ScanSearch,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAgentTabFrame } from "@/components/ai/tabs/agent-tab-frame";
import { openTurnChanges } from "@/components/editor/diff/turn-diff";
import { fileActionFor, fileActionText, RevertButton } from "@/components/editor/diff/turn-file-action";
import { GitStatusBadge, gitStatusMeta } from "@/components/files/gitStatus";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useDelegatedTooltips } from "@/components/ui/delegated-tooltip";
import { DiffStat } from "@/components/ui/diff-stat";
import { FileChangeRow } from "@/components/ui/file-change-row";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Textarea } from "@/components/ui/textarea";
import { CONTROL_GAP, ToolbarMenuItem, ToolbarOverflow, type ToolbarControl } from "@/components/ui/toolbar-overflow";
import { type ReviewConversation, typesetSource } from "@/features/pdf-review/model";
import { openPdfReview } from "@/features/pdf-review/open";
import type { TurnChange, TurnChangeKind, TurnFileState, TurnUnavailable } from "@/lib/agent-turns";
import { describeError } from "@/lib/app-error";
import { cn } from "@/lib/utils";
import type { ChatTurnChanges } from "@/store/chats";
import { useSettingsStore } from "@/store/settings";
import { TurnFileTag, type TurnFileTagKind, turnFileTagKind } from "./turn-file-tag";
import { TurnOutcomeMessages } from "./turn-outcome";
import { type TurnAction, type TurnReview, turnReviewFor, useTurnReviewStore } from "./turn-review-store";
import { useProjectAgentBusy } from "./use-project-agent-busy";

type Translate = TFunction<["annotations", "ai"]>;

const OPEN_BY_DEFAULT = 5;
const WIDE_CHARACTER = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u;
const BUTTON_CHROME = 18;
const ICON_ROOM = 20;
const ICON_BUTTON = 24;
const GIT_STATUS: Readonly<Record<TurnChangeKind, string>> = { added: "A", modified: "M", deleted: "D" };
const CHEVRON = "size-3 shrink-0 transition-transform duration-150 motion-reduce:transition-none";
const ROW_ACTION = "text-muted-foreground group-hover:text-foreground group-focus-within:text-foreground";
const STAT = "text-[0.6875rem]";

function textWidth(text: string): number {
  let width = 0;
  for (const character of text) width += WIDE_CHARACTER.test(character) ? 12 : 6.5;
  return Math.ceil(width);
}

function unavailableText(t: Translate, reason: TurnUnavailable): string {
  switch (reason) {
    case "too_large":
      return t(($) => $.annotations.turn.unavailable.tooLarge);
    case "too_many_files":
      return t(($) => $.annotations.turn.unavailable.tooManyFiles);
    case "timeout":
      return t(($) => $.annotations.turn.unavailable.timeout);
    default:
      return t(($) => $.annotations.turn.unavailable.error);
  }
}

function lineTotal(files: readonly TurnChange[], side: "added" | "removed"): number | null {
  let total: number | null = null;
  for (const file of files) {
    const lines = file[side];
    if (lines !== null) total = (total ?? 0) + lines;
  }
  return total;
}

interface HeaderAction {
  action: TurnAction;
  indices: number[] | null;
}

function stateOf(states: Readonly<Record<number, TurnFileState>>, file: TurnChange): TurnFileState {
  return states[file.index] ?? "applied";
}

function eligibleFiles(changes: ChatTurnChanges, source: readonly TurnChange[], states: TurnReview["states"]) {
  const committed = changes.committed ?? {};
  return source.filter(
    (file) => !file.alsoEditedHere && !committed[file.path] && stateOf(states, file) !== "edited",
  );
}

function headerActionFor(
  changes: ChatTurnChanges,
  source: readonly TurnChange[],
  states: TurnReview["states"],
  undoable: boolean,
): HeaderAction | null {
  if (!undoable || changes.overlapped) return null;
  const committed = changes.committed ?? {};
  const eligible = eligibleFiles(changes, source, states);
  const toUndo = eligible.filter((file) => ["applied", "partial"].includes(stateOf(states, file)));
  const toRedo = eligible.filter((file) => stateOf(states, file) === "undone");
  const anyCommitted = Object.keys(committed).length > 0;
  if (changes.moreFiles > 0 && !anyCommitted) {
    const listed = new Set(changes.files.map((file) => file.index));
    const unlistedUndone = Object.entries(states).some(
      ([index, state]) => state === "undone" && !listed.has(Number(index)),
    );
    if (toUndo.length === 0 && (toRedo.length > 0 || unlistedUndone)) {
      return { action: "redo", indices: null };
    }
    return { action: "undo", indices: null };
  }
  const anyUndone = source.some((file) => stateOf(states, file) === "undone");
  if (toUndo.length > 0) {
    return {
      action: "undo",
      indices: anyUndone || anyCommitted ? toUndo.map((file) => file.index) : null,
    };
  }
  if (toRedo.length > 0) return { action: "redo", indices: toRedo.map((file) => file.index) };
  return null;
}

function aggregateTag(
  changes: ChatTurnChanges,
  source: readonly TurnChange[],
  review: TurnReview,
): TurnFileTagKind | null {
  const eligible = eligibleFiles(changes, source, review.states);
  const reverted = eligible.filter((file) => stateOf(review.states, file) === "undone");
  if (eligible.length > 0 && reverted.length === eligible.length) return "reverted";
  if (eligible.some((file) => ["undone", "partial"].includes(stateOf(review.states, file)))) return "partlyReverted";
  const accepted = source.every(
    (file) => review.accepted[file.index] === true && stateOf(review.states, file) === "applied",
  );
  return source.length > 0 && accepted ? "accepted" : null;
}

interface RevertControl {
  action: TurnAction;
  label: string;
  name?: string;
  pendingKey: "all" | number;
  run: () => void;
}

function revertToolbarControl(control: RevertControl, review: TurnReview, waitId: string | null): ToolbarControl {
  const pendingHere = review.pending === control.pendingKey;
  const held = review.pending !== null && !pendingHere;
  const run = () => {
    if (!pendingHere) control.run();
  };
  const Icon = control.action === "undo" ? RotateCcw : RotateCw;
  return {
    id: "revert",
    width: textWidth(control.label) + BUTTON_CHROME + ICON_ROOM,
    render: () => (
      <RevertButton
        label={control.label}
        name={control.name}
        variant="secondary"
        icon={Icon}
        waitId={waitId}
        held={held}
        pendingHere={pendingHere}
        onRun={run}
      />
    ),
    collapsed: {
      width: ICON_BUTTON,
      render: () => (
        <RevertButton
          label={control.label}
          name={control.name}
          variant="secondary"
          icon={Icon}
          waitId={waitId}
          held={held}
          pendingHere={pendingHere}
          iconOnly
          onRun={run}
        />
      ),
    },
    renderMenu: () => (
      <ToolbarMenuItem
        icon={Icon}
        label={control.label}
        disabled={held || pendingHere}
        waiting={waitId !== null}
        describedBy={waitId ?? undefined}
        onSelect={run}
      />
    ),
  };
}

function plainToolbarControl(
  id: string,
  label: string,
  icon: LucideIcon,
  disabled: boolean,
  onSelect: () => void,
  testId: string,
): ToolbarControl {
  const Icon = icon;
  return {
    id,
    width: textWidth(label) + BUTTON_CHROME + ICON_ROOM,
    render: () => (
      <Button type="button" variant="secondary" size="xs" data-testid={testId} disabled={disabled} onClick={onSelect}>
        <Icon aria-hidden />
        {label}
      </Button>
    ),
    collapsed: {
      width: ICON_BUTTON,
      render: () => (
        <Button
          type="button"
          variant="secondary"
          size="xs"
          data-testid={testId}
          aria-label={label}
          data-tooltip={label}
          disabled={disabled}
          onClick={onSelect}
          className="w-6 px-0"
        >
          <Icon aria-hidden />
        </Button>
      ),
    },
    renderMenu: () => <ToolbarMenuItem icon={icon} label={label} disabled={disabled} onSelect={onSelect} />,
  };
}

function HeaderActions({ controls }: Readonly<{ controls: readonly ToolbarControl[] }>) {
  const { t } = useTranslation(["shell"]);
  if (controls.length === 0) return null;
  const preferred = controls.reduce((sum, control, index) => sum + control.width + (index > 0 ? CONTROL_GAP : 0), 0);
  return (
    <ToolbarOverflow
      controls={controls}
      label={t(($) => $.shell.toolbar.moreActions)}
      showAllUntilMeasured
      moreFirst
      data-testid="turn-changes-actions"
      className="justify-end"
      style={{ flex: `0 1 ${preferred / 16}rem` }}
    />
  );
}

function CommitTurnForm({
  files,
  defaultMessage,
  onCommit,
  onClose,
}: Readonly<{
  files: readonly string[];
  defaultMessage: string;
  onCommit(paths: string[], message: string): Promise<void>;
  onClose(): void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const [message, setMessage] = useState(defaultMessage);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(files));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fieldId = useId();
  const trimmed = message.trim();
  const valid = trimmed.length > 0 && trimmed.length <= 2000 && chosen.size > 0;
  return (
    <form
      data-testid="turn-changes-commit-form"
      aria-label={t(($) => $.ai.acp.commit.title)}
      className="space-y-2 border-t px-2 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || saving) return;
        setSaving(true);
        setError(null);
        void onCommit(files.filter((path) => chosen.has(path)), trimmed)
          .then(onClose)
          .catch((cause: unknown) => setError(describeError(cause)))
          .finally(() => setSaving(false));
      }}
    >
      <label htmlFor={`${fieldId}-message`} className="block space-y-1">
        <span className="font-medium text-foreground">{t(($) => $.ai.acp.commit.message)}</span>
        <Textarea
          id={`${fieldId}-message`}
          value={message}
          maxLength={2000}
          rows={2}
          className="min-h-0 text-xs"
          onChange={(event) => setMessage(event.target.value)}
        />
      </label>
      <fieldset className="space-y-1">
        <legend className="font-medium text-foreground">{t(($) => $.ai.acp.commit.files)}</legend>
        {files.map((path, index) => (
          <label key={path} htmlFor={`${fieldId}-file-${index}`} className="flex items-center gap-2">
            <Checkbox
              id={`${fieldId}-file-${index}`}
              checked={chosen.has(path)}
              onCheckedChange={(checked) => setChosen((current) => {
                const next = new Set(current);
                if (checked === true) next.add(path);
                else next.delete(path);
                return next;
              })}
            />
            <span className="min-w-0 truncate font-mono">{path}</span>
          </label>
        ))}
      </fieldset>
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" size="xs" disabled={!valid || saving}>{t(($) => $.ai.acp.commit.submit)}</Button>
        <Button type="button" size="xs" variant="ghost" onClick={onClose}>{t(($) => $.ai.acp.commit.cancel)}</Button>
      </div>
    </form>
  );
}

function BuildFiles({
  id,
  files,
  expanded,
  onToggle,
}: Readonly<{ id: string; files: readonly TurnChange[]; expanded: boolean; onToggle: () => void }>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={onToggle}
        className="flex h-7 w-full items-center gap-1.5 px-1.5 text-left text-[0.6875rem] transition-colors hover:bg-accent/60 focus-visible:bg-focus focus-visible:text-focus-foreground"
      >
        <ChevronRight aria-hidden className={cn(CHEVRON, expanded && "rotate-90")} />
        {t(($) => $.annotations.turn.buildFiles)}
      </button>
      {expanded ? <BuildPaths id={id} files={files} /> : null}
    </div>
  );
}

function BuildPaths({ id, files }: Readonly<{ id?: string; files: readonly TurnChange[] }>) {
  return (
    <ul id={id} className="pb-1.5 pl-6 pr-2">
      {files.map((file) => (
        <li key={file.index} className="truncate font-mono text-[0.6875rem]">
          {file.path}
        </li>
      ))}
    </ul>
  );
}

function TurnNotes({
  changes,
  showUnavailable,
  expired,
  undoable,
}: Readonly<{
  changes: ChatTurnChanges;
  showUnavailable: boolean;
  expired: boolean;
  undoable: boolean;
}>) {
  const { t } = useTranslation(["annotations", "ai"]);
  const notes: string[] = [];
  if (changes.skipped.length > 0) notes.push(t(($) => $.annotations.turn.skipped, { count: changes.skipped.length }));
  if (showUnavailable && changes.unavailable) notes.push(unavailableText(t, changes.unavailable));
  if (changes.snapshotId && expired) notes.push(t(($) => $.annotations.turn.expired));
  if (undoable && changes.overlapped) notes.push(t(($) => $.annotations.turn.overlapped));
  if (notes.length === 0) return null;
  return (
    <div className="space-y-0.5 px-2 pb-1.5 text-[0.6875rem]">
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  );
}

interface CardContext {
  projectId: string;
  changes: ChatTurnChanges;
  conversation: ReviewConversation | null;
  review: TurnReview;
  undoable: boolean;
  waitId: string | null;
}

function useFileRunner({ projectId, changes, review }: CardContext) {
  const run = useTurnReviewStore((store) => store.run);
  const snapshotId = changes.snapshotId;
  return (file: TurnChange, action: TurnAction) => {
    if (!snapshotId || review.pending === file.index) return;
    void run({ projectId, snapshotId, action, origin: "card" }, [file.index], file.index);
  };
}

function openDiffFor(context: CardContext, path?: string): (() => void) | undefined {
  const { projectId, changes, conversation } = context;
  const snapshotId = changes.snapshotId;
  if (!snapshotId || !conversation) return undefined;
  return () => openTurnChanges({ projectId, conversation, turn: { ...changes, snapshotId }, path });
}

function FileRow({ context, file }: Readonly<{ context: CardContext; file: TurnChange }>) {
  const { t } = useTranslation(["annotations", "ai"]);
  const { review, undoable, waitId, changes } = context;
  const runFile = useFileRunner(context);
  const commit = changes.committed?.[file.path];
  const state = stateOf(review.states, file);
  const action = fileActionFor(undoable, commit, state);
  const pendingHere = review.pending === file.index;
  return (
    <li>
      <FileChangeRow
        path={file.path}
        openLabel={t(($) => $.ai.chat.timeline.openDiff)}
        onOpen={openDiffFor(context, file.path)}
        tag={<TurnFileTag kind={turnFileTagKind(state, commit, review.accepted[file.index] === true)} commit={commit} />}
        stat={<DiffStat added={file.added} removed={file.removed} layout="aligned" className={STAT} />}
        action={
          action ? (
            <RevertButton
              {...fileActionText(action, file.path)}
              variant="ghost"
              waitId={waitId}
              held={review.pending !== null && !pendingHere}
              pendingHere={pendingHere}
              className={ROW_ACTION}
              onRun={() => runFile(file, action)}
            />
          ) : null
        }
        status={<GitStatusBadge meta={gitStatusMeta(GIT_STATUS[file.change])} />}
      />
      {file.alsoEditedHere ? (
        <InlineAlert tone="warning" live={false} className="mb-1 ml-7 mr-1.5 px-2 py-1">
          {t(($) => $.annotations.turn.alsoEdited)}
        </InlineAlert>
      ) : null}
    </li>
  );
}

function ListHeader({
  context,
  source,
  open,
  listId,
  controls,
  onToggle,
}: Readonly<{
  context: CardContext;
  source: readonly TurnChange[];
  open: boolean;
  listId: string;
  controls: readonly ToolbarControl[];
  onToggle: () => void;
}>) {
  const { t } = useTranslation(["annotations", "ai"]);
  const { changes, review } = context;
  const openDiff = openDiffFor(context);
  const total = source.length + changes.moreFiles;
  return (
    <div className="flex h-8 min-w-0 items-center gap-1.5 pl-1.5 pr-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={onToggle}
        className="flex h-7 min-w-50 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left transition-colors hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground"
      >
        <ChevronRight aria-hidden className={cn(CHEVRON, open && "rotate-90")} />
        <FileDiff aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate font-medium text-foreground">
          {total > 0
            ? t(($) => $.annotations.turn.changed, { count: total })
            : t(($) => $.annotations.turn.buildFiles)}
        </span>
        <DiffStat added={lineTotal(source, "added")} removed={lineTotal(source, "removed")} className={STAT} />
        {open ? null : <TurnFileTag kind={aggregateTag(changes, source, review)} />}
      </button>
      <HeaderActions controls={controls} />
      {openDiff ? (
        <Button type="button" variant="secondary" size="xs" data-testid="turn-changes-open-diff" onClick={openDiff}>
          <GitCompareArrows aria-hidden />
          {t(($) => $.ai.chat.timeline.openDiff)}
        </Button>
      ) : null}
    </div>
  );
}

function headerControls(
  t: Translate,
  context: CardContext,
  source: readonly TurnChange[],
  single: boolean,
  runAll: (action: HeaderAction) => void,
  extra: readonly ToolbarControl[],
): ToolbarControl[] {
  const { changes, review, undoable, waitId } = context;
  let revert: RevertControl | null = null;
  if (!single) {
    const header = headerActionFor(changes, source, review.states, undoable);
    if (header) {
      revert = {
        action: header.action,
        label:
          header.action === "undo"
            ? t(($) => $.annotations.turn.revertAll)
            : t(($) => $.annotations.turn.reapplyAll),
        pendingKey: "all",
        run: () => runAll(header),
      };
    }
  }
  return [...(revert ? [revertToolbarControl(revert, review, waitId)] : []), ...extra];
}

function unavailableNote(
  t: Translate,
  changes: ChatTurnChanges,
  show: boolean,
  className: string | undefined,
): ReactNode {
  if (!show || !changes.unavailable) return null;
  return (
    <p data-testid="turn-changes-unavailable" className={cn("px-1 text-[0.6875rem] text-muted-foreground", className)}>
      {unavailableText(t, changes.unavailable)}
    </p>
  );
}

function ChangeList({
  id,
  context,
  source,
  build,
  buildOnly,
  buildId,
  buildExpanded,
  onToggleBuild,
}: Readonly<{
  id: string;
  context: CardContext;
  source: readonly TurnChange[];
  build: readonly TurnChange[];
  buildOnly: boolean;
  buildId: string;
  buildExpanded: boolean;
  onToggleBuild: () => void;
}>) {
  const { t } = useTranslation(["annotations", "ai"]);
  const moreFiles = context.changes.moreFiles;
  return (
    <div id={id} className="animate-in fade-in border-t py-0.5 duration-150 motion-reduce:animate-none">
      {buildOnly ? (
        <BuildPaths files={build} />
      ) : (
        <>
          <ul>
            {source.map((file) => (
              <FileRow key={file.index} context={context} file={file} />
            ))}
          </ul>
          {build.length > 0 ? (
            <BuildFiles id={buildId} files={build} expanded={buildExpanded} onToggle={onToggleBuild} />
          ) : null}
          {moreFiles > 0 ? (
            <p className="px-2 py-1 text-[0.6875rem]">{t(($) => $.annotations.turn.moreFiles, { count: moreFiles })}</p>
          ) : null}
        </>
      )}
    </div>
  );
}

export function TurnChangesCard({
  projectId,
  changes,
  showUnavailable = false,
  className,
  onCommit,
  commitDefaultMessage = "",
  conversation = null,
}: Readonly<{
  projectId: string;
  changes: ChatTurnChanges;
  showUnavailable?: boolean;
  className?: string;
  onCommit?: (paths: string[], message: string) => Promise<void>;
  commitDefaultMessage?: string;
  conversation?: ReviewConversation | null;
}>) {
  const { t } = useTranslation(["annotations", "ai"]);
  const tourShown = useAgentTabFrame()?.shown !== false;
  const snapshotId = changes.snapshotId;
  const localKey = useId();
  const reviewKey = snapshotId ?? `local${localKey}`;
  const review = useTurnReviewStore((store) => turnReviewFor(store.reviews, reviewKey));
  const loadStatus = useTurnReviewStore((store) => store.loadStatus);
  const setListOpen = useTurnReviewStore((store) => store.setListOpen);
  const toggleBuild = useTurnReviewStore((store) => store.toggleBuild);
  const run = useTurnReviewStore((store) => store.run);
  const reviewing = useSettingsStore((state) => state.pdfReview);
  const busy = useProjectAgentBusy(projectId);
  const [committing, setCommitting] = useState(false);
  const cardRef = useRef<HTMLFieldSetElement>(null);
  const tooltips = useDelegatedTooltips(cardRef);
  const listId = useId();
  const buildId = useId();
  const waitId = useId();
  const hasFiles = changes.files.length + changes.moreFiles > 0;
  const undoable = !!snapshotId && !changes.unavailable && !review.expired;
  const context: CardContext = { projectId, changes, conversation, review, undoable, waitId: busy ? waitId : null };
  const source = changes.files.filter((file) => !file.build);
  const single = source.length === 1 && changes.moreFiles === 0;
  const buildOnly = source.length === 0 && changes.moreFiles === 0;
  const open = review.listOpen ?? (!buildOnly && source.length + changes.moreFiles <= OPEN_BY_DEFAULT);
  const showsFilesOnMount = useRef(open);

  useEffect(() => {
    if (!hasFiles || !snapshotId || changes.unavailable) return;
    void loadStatus(projectId, snapshotId, showsFilesOnMount.current);
  }, [changes.unavailable, hasFiles, loadStatus, projectId, snapshotId]);

  if (!hasFiles) return unavailableNote(t, changes, showUnavailable, className);

  const build = changes.files.filter((file) => file.build);
  const committable = onCommit
    ? source
        .filter((file) => !changes.committed?.[file.path] && ["applied", "partial"].includes(stateOf(review.states, file)))
        .map((file) => file.path)
    : [];
  const reviewable =
    reviewing && undoable && !!snapshotId && changes.files.some((file) => !file.build && typesetSource(file.path));
  const held = busy || review.pending !== null;
  const extra: ToolbarControl[] = [];
  if (reviewable && snapshotId) {
    extra.push(
      plainToolbarControl(
        "review",
        t(($) => $.annotations.turn.reviewOnPdf),
        ScanSearch,
        held,
        () => void openPdfReview({ kind: "turn", projectId, snapshotId, files: changes.files, conversation }),
        "turn-changes-review-pdf",
      ),
    );
  }
  if (committable.length > 0 && !committing) {
    extra.push(
      plainToolbarControl(
        "commit",
        t(($) => $.ai.acp.commit.button),
        GitCommitHorizontal,
        held,
        () => setCommitting(true),
        "turn-changes-commit",
      ),
    );
  }
  const controls = headerControls(
    t,
    context,
    source,
    single,
    (header) => {
      if (!snapshotId || review.pending === "all") return;
      void run({ projectId, snapshotId, action: header.action, origin: "card" }, header.indices, "all");
    },
    extra,
  );
  const toggleList = () => {
    if (!open && undoable && snapshotId) void loadStatus(projectId, snapshotId, true);
    setListOpen(reviewKey, !open);
  };

  return (
    <fieldset
      ref={cardRef}
      data-testid="turn-changes"
      data-tour={tourShown ? "ai-turn-changes" : undefined}
      aria-label={t(($) => $.annotations.turn.label)}
      className={cn("min-w-0 rounded-md border bg-muted/40 text-xs text-muted-foreground", className)}
    >
      <ListHeader
        context={context}
        source={source}
        open={open}
        listId={listId}
        controls={controls}
        onToggle={toggleList}
      />
      {committing && onCommit && committable.length > 0 && (
        <CommitTurnForm
          files={committable}
          defaultMessage={commitDefaultMessage}
          onCommit={onCommit}
          onClose={() => setCommitting(false)}
        />
      )}
      {open ? (
        <ChangeList
          id={listId}
          context={context}
          source={source}
          build={build}
          buildOnly={buildOnly}
          buildId={buildId}
          buildExpanded={review.buildExpanded}
          onToggleBuild={() => toggleBuild(reviewKey)}
        />
      ) : null}
      <TurnNotes changes={changes} showUnavailable={showUnavailable} expired={review.expired} undoable={undoable} />
      <TurnOutcomeMessages outcome={review.outcome} origin="card" className="mx-2 mb-1.5" />
      {busy ? (
        <span id={waitId} hidden>
          {t(($) => $.annotations.turn.waitForRun)}
        </span>
      ) : null}
      {tooltips}
    </fieldset>
  );
}
