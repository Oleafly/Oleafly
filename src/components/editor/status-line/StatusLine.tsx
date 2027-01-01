import { type ComponentProps, Fragment, memo, type MouseEvent, type ReactNode, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { Trans, useTranslation } from "react-i18next";
import {
  BookCheck,
  BookA,
  CircleArrowDown,
  CircleCheck,
  CircleX,
  Cpu,
  FileType,
  IndentIncrease,
  Info,
  type LucideIcon,
  SpellCheck,
  TextCursor,
  TriangleAlert,
  WholeWord,
} from "lucide-react";
import type { ProofreadingSurface } from "@oleafly/editor";
import { isProseSourcePath } from "@oleafly/editor/CodeMirrorEditor";
import { AnchoredPopover } from "@/components/ui/anchored-popover";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { textWidth } from "@/components/ui/text-width";
import {
  MENU_ACTIVE,
  ToolbarMenuItem,
  ToolbarMore,
  ToolbarSubMenu,
  type ToolbarControl,
  type ToolbarMetrics,
  useToolbarFit,
} from "@/components/ui/toolbar-overflow";
import { Tooltip } from "@/components/ui/tooltip";
import { getEditorView } from "@/components/editor/cm/controller";
import { getWysiwygEditor } from "@/components/editor/wysiwyg/controller";
import { editorSelectionRevision, subscribeEditorSelection } from "@/components/editor/cm/cursor-signal";
import { ProjectInfoPanel, useProjectInfoAttention } from "@/components/editor/ProjectInfo";
import { openLiveError, useLiveErrors } from "@/features/live-pages/errors";
import type { LiveProblem } from "@/features/live-pages/frame";
import { NO_PROBLEMS, type ProblemCounts } from "@/lib/compile-problems";
import { showCompileLog, showCompileOptions } from "@/lib/compile-preview";
import { focusIsFree } from "@/lib/focus-free";
import { formatList, formatNumber } from "@/lib/intl";
import { logError } from "@/lib/log";
import { cn } from "@/lib/utils";
import { compileLogCleared, useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { anchorGoToLine, toggleGoToLine, useGoToLineStore } from "@/store/go-to-line";
import {
  PROJECT_INFO_OPENER,
  takeProjectInfoOpener,
  useProjectInfoPanelStore,
} from "@/store/project-info-panel";
import { countProofreadingFindings, type ProofreadingSurfaceState, useProofreadingStore } from "@/store/proofreading";
import { useSettingsStore } from "@/store/settings";
import {
  caretPosition,
  type CaretPosition,
  engineName,
  type FindingKind,
  INDENT_SIZES,
  NO_CARET,
  NO_RESERVE,
  positionReserve,
  reservedCaret,
  findingIs,
  revealNextFinding,
  sameProblems,
  shownProblems,
} from "./status-line-data";
import { useWordTally } from "./use-word-tally";

type Column = "start" | "middle" | "end";
type EditorT = ReturnType<typeof useTranslation<["editor"]>>["t"];
type StatusControl = Omit<ToolbarControl, "id" | "foldOrder">;

const ITEM =
  "h-5 gap-1 rounded-sm px-1.5 py-0 text-xs font-normal text-muted-foreground hover:text-foreground data-[state=open]:bg-accent [&_svg]:size-3";
const NUMBERS = { n: <span className="tabular-nums text-foreground" /> };
const SPACER = "min-w-2 flex-1";
const ITEM_PADDING = 12;
const ICON_WITH_GAP = 16;
const PROBLEM_GAP = 8;
const ITEM_GAP = 2;
const SPACER_WIDTH = 8;
const LINE_PADDING = 8;
const MORE_WIDTH = 22;
const LINE_METRICS: ToolbarMetrics = {
  gap: ITEM_GAP,
  more: MORE_WIDTH,
  frame: 2 * (LINE_PADDING + SPACER_WIDTH + ITEM_GAP),
};
const SHOWN_PHASES: ReadonlySet<ProofreadingSurfaceState["phase"]> = new Set(["ready", "partial", "loading"]);

const KEPT = {
  dictionaries: 3,
  encoding: 1,
  spaces: 2,
  engine: 3,
  proofreading: 4,
  spelling: 5,
  words: 6,
  problems: 7,
  position: 8,
} as const;

const COLUMN_OF: Readonly<Record<keyof typeof KEPT, Column>> = {
  position: "start",
  problems: "start",
  words: "middle",
  dictionaries: "middle",
  spelling: "middle",
  proofreading: "middle",
  engine: "end",
  spaces: "end",
  encoding: "end",
};

const PROBLEM_TONES = [
  { key: "errors", icon: CircleX, tone: "text-red-500" },
  { key: "warnings", icon: TriangleAlert, tone: "text-amber-500" },
  { key: "info", icon: Info, tone: "text-sky-500" },
] as const;

function plainText(text: string): string {
  return text.replaceAll(/<\/?n>/gu, "");
}

function itemWidth(text: string): number {
  return ITEM_PADDING + textWidth(plainText(text));
}

function keepEditorFocus(event: { preventDefault: () => void }) {
  event.preventDefault();
}

function currentReserve(): string {
  const view = getEditorView();
  return view ? positionReserve(view.state) : NO_RESERVE;
}

function noReserve(): string {
  return NO_RESERVE;
}

function showGoToLine() {
  if (getEditorView()) useGoToLineStore.getState().show();
}

function openSpellingSettings() {
  useSettingsStore.getState().openSettingsAt("general");
}

function openDictionaries() {
  useSettingsStore.getState().openSettingsAt("dictionary");
}

async function revealVisualFinding(kind: FindingKind, spellcheck: boolean) {
  const editor = getWysiwygEditor();
  const { revealNextVisualIssue } = await import("@/components/editor/wysiwyg/proofreading");
  if (!editor || !revealNextVisualIssue(editor, (found) => findingIs(kind, found, spellcheck))) openSpellingSettings();
}

function revealFinding(kind: FindingKind, visual: boolean) {
  const spellcheck = useSettingsStore.getState().spellcheck;
  if (visual) {
    void revealVisualFinding(kind, spellcheck);
    return;
  }
  const view = getEditorView();
  if (view && revealNextFinding(view, kind, spellcheck)) return;
  openSpellingSettings();
}

function toggleProjectInfo(opener: HTMLElement | null) {
  const panel = useProjectInfoPanelStore.getState();
  if (panel.open) panel.close();
  else panel.show(opener);
}

function StatusItem({
  label,
  name,
  onClick,
  className,
  children,
  ...button
}: Readonly<
  { label: string; name?: string; onClick: (event: MouseEvent<HTMLButtonElement>) => void; children: ReactNode } & Omit<
    ComponentProps<typeof Button>,
    "onClick" | "children" | "variant"
  >
>) {
  return (
    <Tooltip label={label} side="top">
      <Button
        {...button}
        variant="ghost"
        aria-label={name}
        className={cn(ITEM, className)}
        onMouseDown={keepEditorFocus}
        onClick={onClick}
      >
        {children}
      </Button>
    </Tooltip>
  );
}

function positionValues(caret: CaretPosition): { line: string; column: string } {
  return { line: formatNumber(caret.line), column: formatNumber(caret.column) };
}

function positionName(caret: CaretPosition, t: EditorT): string {
  return t(($) => $.editor.statusLine.positionLabel, positionValues(caret));
}

const StatusPosition = memo(function StatusPosition({ width }: Readonly<{ width: number }>) {
  const { t } = useTranslation(["editor"]);
  const open = useGoToLineStore((state) => state.open);
  useSyncExternalStore(subscribeEditorSelection, editorSelectionRevision, editorSelectionRevision);
  const view = getEditorView();
  const caret = view ? caretPosition(view.state) : NO_CARET;
  return (
    <StatusItem
      ref={anchorGoToLine}
      label={t(($) => $.editor.statusLine.goToLine)}
      name={positionName(caret, t)}
      aria-expanded={open}
      aria-haspopup="dialog"
      className="justify-start"
      style={{ minWidth: `${width / 16}rem` }}
      onClick={toggleGoToLine}
    >
      <span>
        <Trans ns="editor" i18nKey={($) => $.editor.statusLine.position} values={positionValues(caret)} components={NUMBERS} />
      </span>
    </StatusItem>
  );
});

function ProblemIcons({ problems }: Readonly<{ problems: ProblemCounts }>) {
  return PROBLEM_TONES.map(({ key, icon: Icon, tone }) => {
    const count = problems[key];
    return (
      <span key={key} className="flex items-center gap-1">
        <Icon aria-hidden className={count > 0 ? tone : undefined} />
        <span className={cn("tabular-nums", count > 0 && "text-foreground")}>{formatNumber(count)}</span>
      </span>
    );
  });
}

function useShownProblems(): ProblemCounts {
  const status = useCompileStore((state) => state.status);
  const errors = useCompileStore((state) => state.errors);
  const diagnostics = useCompileStore((state) => state.diagnostics);
  const log = useCompileStore((state) => (state.status === "compiling" ? null : state.log));
  const cleared = useCompileStore(compileLogCleared);
  const mainDoc = useFilesStore((state) => state.mainDoc);
  const current = useMemo(
    () => (log === null ? null : shownProblems({ status, log, mainDoc, errors, diagnostics }, cleared)),
    [cleared, diagnostics, errors, log, mainDoc, status],
  );
  const [settled, setSettled] = useState(current);
  if (current && (!settled || !sameProblems(current, settled))) setSettled(current);
  return current ?? settled ?? NO_PROBLEMS;
}

function useFindings(path: string, surface: ProofreadingSurface) {
  const projectId = useFilesStore((state) => state.projectId);
  const state = useProofreadingStore((store) => store[surface]);
  const spellcheck = useSettingsStore((store) => store.spellcheck);
  const grammar = useSettingsStore((store) => store.harper);
  return useMemo(() => {
    const current = state.identity?.path === path && state.identity.projectId === projectId;
    const counts = current && SHOWN_PHASES.has(state.phase)
      ? countProofreadingFindings(state.diagnostics)
      : { spelling: 0, style: 0 };
    return {
      spelling: spellcheck ? counts.spelling : 0,
      style: grammar ? counts.style : 0,
      locale: current && spellcheck ? state.activeDictionaryLocale : null,
      missing: current && spellcheck ? state.missingDictionaryLocales : undefined,
    };
  }, [grammar, path, projectId, spellcheck, state]);
}

function StatusWords({ count, onButton }: Readonly<{ count: number; onButton: (button: HTMLButtonElement | null) => void }>) {
  const { t } = useTranslation(["editor"]);
  const expanded = useProjectInfoPanelStore((state) => state.open);
  const attention = useProjectInfoAttention();
  return (
    <StatusItem
      ref={onButton}
      label={t(($) => $.editor.statusLine.showProjectInfo)}
      data-project-info-opener=""
      aria-expanded={expanded}
      aria-haspopup="dialog"
      onClick={(event) => toggleProjectInfo(event.currentTarget)}
    >
      <span className="relative">
        <Trans ns="editor" i18nKey={($) => $.editor.statusLine.words} count={count} values={{ words: formatNumber(count) }} components={NUMBERS} />
        {attention ? (
          <span
            data-testid="project-info-setup-marker"
            aria-hidden="true"
            className="absolute -right-1.5 -top-0.5 size-1.5 rounded-full bg-primary"
          />
        ) : null}
      </span>
    </StatusItem>
  );
}

function closeStatusProjectInfo(open: boolean) {
  if (!open) useProjectInfoPanelStore.getState().close();
}

function keepOpenerPress(event: Event) {
  if (event.target instanceof Element && event.target.closest(PROJECT_INFO_OPENER)) event.preventDefault();
}

function focusOpener(event: Event) {
  const opener = takeProjectInfoOpener() ?? getEditorView()?.contentDOM ?? null;
  if (!opener) return;
  event.preventDefault();
  if (focusIsFree()) opener.focus();
}

function StatusProjectInfo({
  button,
  line,
  surface,
}: Readonly<{ button: HTMLButtonElement | null; line: HTMLDivElement | null; surface: ProofreadingSurface }>) {
  const { t } = useTranslation(["editor"]);
  const anchor = button?.isConnected ? button : line;
  if (!anchor) return null;
  return (
    <AnchoredPopover
      open
      onOpenChange={closeStatusProjectInfo}
      anchor={anchor}
      side="top"
      align="center"
      ariaLabel={t(($) => $.editor.projectInfo.trigger)}
      className="w-64 p-3"
      onInteractOutside={keepOpenerPress}
      onCloseAutoFocus={focusOpener}
    >
      <ProjectInfoPanel surface={surface} />
    </AnchoredPopover>
  );
}

function menuItem(id: string, icon: LucideIcon, label: string, onSelect: () => void) {
  return () => <ToolbarMenuItem key={id} icon={icon} label={plainText(label)} onSelect={onSelect} />;
}

function IndentChoices({ size }: Readonly<{ size: number }>) {
  const { t } = useTranslation(["editor"]);
  const setSize = useSettingsStore((state) => state.setEditorTabSize);
  return (
    <>
      <DropdownMenuLabel>{t(($) => $.editor.statusLine.indentSize)}</DropdownMenuLabel>
      {INDENT_SIZES.map((choice) => (
        <DropdownMenuCheckboxItem
          key={choice}
          indicator="end"
          checked={choice === size}
          className={cn("gap-2", choice === size && MENU_ACTIVE)}
          onSelect={() => setSize(choice)}
        >
          {t(($) => $.editor.statusLine.indentSpaces, { count: choice })}
        </DropdownMenuCheckboxItem>
      ))}
    </>
  );
}

function returnToEditor(event: Event) {
  const view = getEditorView();
  if (!view) return;
  event.preventDefault();
  if (focusIsFree()) view.focus();
}

function SpacesMenu({ size }: Readonly<{ size: number }>) {
  const { t } = useTranslation(["editor"]);
  return (
    <DropdownMenu modal={false}>
      <Tooltip label={t(($) => $.editor.statusLine.indentSize)} side="top">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className={ITEM}>
            <span>
              <Trans ns="editor" i18nKey={($) => $.editor.statusLine.spaces} values={{ size: formatNumber(size) }} components={NUMBERS} />
            </span>
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent side="top" align="end" onCloseAutoFocus={returnToEditor}>
        <IndentChoices size={size} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function positionItem(reserve: string, t: EditorT): StatusControl {
  const width = itemWidth(t(($) => $.editor.statusLine.position, positionValues(reservedCaret(reserve))));
  return {
    width,
    render: () => <StatusPosition width={width} />,
    renderMenu: () => {
      const view = getEditorView();
      const caret = view ? caretPosition(view.state) : NO_CARET;
      return menuItem("position", TextCursor, positionName(caret, t), showGoToLine)();
    },
  };
}

function problemsItem(problems: ProblemCounts, liveError: LiveProblem | undefined, t: EditorT): StatusControl {
  const clean = problems.errors === 0 && problems.warnings === 0 && problems.info === 0;
  const label = clean
    ? t(($) => $.editor.statusLine.zeroProblems)
    : formatList([
        t(($) => $.editor.statusLine.errors, { count: problems.errors }),
        t(($) => $.editor.statusLine.warnings, { count: problems.warnings }),
        t(($) => $.editor.statusLine.info, { count: problems.info }),
      ]);
  const show = liveError?.path
    ? () => void openLiveError(liveError).catch((error: unknown) => logError("open a live error", error))
    : showCompileLog;
  const hint = liveError?.path ? t(($) => $.editor.statusLine.goToError) : t(($) => $.editor.statusLine.showLog);
  return {
    width: clean
      ? ITEM_PADDING + ICON_WITH_GAP + textWidth(label)
      : ITEM_PADDING +
        2 * PROBLEM_GAP +
        PROBLEM_TONES.reduce((sum, { key }) => sum + ICON_WITH_GAP + textWidth(formatNumber(problems[key])), 0),
    render: () => (
      <StatusItem label={hint} name={label} onClick={show}>
        {clean ? (
          <>
            <CircleCheck aria-hidden className="text-success" />
            <span>{label}</span>
          </>
        ) : (
          <span className="flex items-center gap-2">
            <ProblemIcons problems={problems} />
          </span>
        )}
      </StatusItem>
    ),
    renderMenu: menuItem("problems", clean ? CircleCheck : CircleX, label, show),
  };
}

export function StatusLine({ visual = false }: Readonly<{ visual?: boolean }>) {
  const { t } = useTranslation(["editor"]);
  const path = useFilesStore((state) => state.activePath);
  const engine = useFilesStore((state) => (state.engineLoaded ? engineName(state.engine) : null));
  const tabSize = useSettingsStore((state) => state.editorTabSize);
  const compiled = useShownProblems();
  const live = useLiveErrors();
  const problems = live ? { ...compiled, errors: live.length } : compiled;
  const prose = isProseSourcePath(path);
  const surface: ProofreadingSurface = visual ? "visual" : "source";
  const words = useWordTally(prose ? path : null);
  const findings = useFindings(path ?? "", surface);
  const reserve = useSyncExternalStore(subscribeEditorSelection, visual ? noReserve : currentReserve, noReserve);
  const projectInfoHere = useProjectInfoPanelStore((state) => state.open);
  const [wordsButton, setWordsButton] = useState<HTMLButtonElement | null>(null);
  const [line, setLine] = useState<HTMLDivElement | null>(null);

  const controls: ToolbarControl[] = [];
  const add = (id: keyof typeof KEPT, control: StatusControl) => controls.push({ id, foldOrder: KEPT[id], ...control });

  if (!visual) add("position", positionItem(reserve, t));
  add("problems", problemsItem(problems, live?.[0], t));

  if (words !== null) {
    const text = t(($) => $.editor.statusLine.words, { count: words, words: formatNumber(words) });
    add("words", {
      width: itemWidth(text),
      render: () => <StatusWords count={words} onButton={setWordsButton} />,
      renderMenu: menuItem("words", WholeWord, text, () => toggleProjectInfo(null)),
    });
  }

  const dictionary = findings.missing?.[0] ?? findings.locale;
  if (prose && dictionary) {
    const Icon = findings.missing?.length ? CircleArrowDown : BookA;
    const label = findings.missing?.length
      ? t(($) => $.editor.projectInfo.spellLanguageNotDownloaded, { name: formatList(findings.missing) })
      : `${t(($) => $.editor.projectInfo.spellLanguage)} · ${dictionary}`;
    add("dictionaries", {
      width: itemWidth(dictionary) + ICON_WITH_GAP,
      render: () => (
        <StatusItem label={label} name={label} onClick={openDictionaries}>
          <Icon aria-hidden className={findings.missing?.length ? "text-amber-500" : undefined} />
          {dictionary}
        </StatusItem>
      ),
      renderMenu: menuItem("dictionaries", Icon, label, openDictionaries),
    });
  }

  if (prose && findings.spelling > 0) {
    const issues = formatNumber(findings.spelling);
    const text = t(($) => $.editor.statusLine.spelling, { issues });
    add("spelling", {
      width: itemWidth(text),
      render: () => (
        <StatusItem
          label={t(($) => $.editor.statusLine.nextSpelling)}
          name={t(($) => $.editor.statusLine.spellingIssues, { count: findings.spelling })}
          onClick={() => revealFinding("spelling", visual)}
        >
          <span>
            <Trans ns="editor" i18nKey={($) => $.editor.statusLine.spelling} values={{ issues }} components={NUMBERS} />
          </span>
        </StatusItem>
      ),
      renderMenu: menuItem("spelling", SpellCheck, text, () => revealFinding("spelling", visual)),
    });
  }

  if (prose && findings.style > 0) {
    const issues = formatNumber(findings.style);
    const text = t(($) => $.editor.statusLine.proofreading, { issues });
    add("proofreading", {
      width: itemWidth(text),
      render: () => (
        <StatusItem
          label={t(($) => $.editor.statusLine.nextProofreading)}
          name={t(($) => $.editor.statusLine.proofreadingIssues, { count: findings.style })}
          onClick={() => revealFinding("style", visual)}
        >
          <span>
            <Trans ns="editor" i18nKey={($) => $.editor.statusLine.proofreading} values={{ issues }} components={NUMBERS} />
          </span>
        </StatusItem>
      ),
      renderMenu: menuItem("proofreading", BookCheck, text, () => revealFinding("style", visual)),
    });
  }

  if (engine) {
    add("engine", {
      width: itemWidth(engine),
      render: () => (
        <StatusItem label={t(($) => $.editor.statusLine.compileOptions)} onClick={showCompileOptions}>
          {engine}
        </StatusItem>
      ),
      renderMenu: menuItem("engine", Cpu, engine, showCompileOptions),
    });
  }

  if (!visual) {
    const spaces = t(($) => $.editor.statusLine.spaces, { size: formatNumber(tabSize) });
    add("spaces", {
      width: itemWidth(spaces),
      render: () => <SpacesMenu size={tabSize} />,
      renderMenu: () => (
        <ToolbarSubMenu key="spaces" icon={IndentIncrease} label={plainText(spaces)}>
          <IndentChoices size={tabSize} />
        </ToolbarSubMenu>
      ),
    });
  }

  const encoding = t(($) => $.editor.statusLine.encoding);
  const encodingNote = t(($) => $.editor.statusLine.encodingNote);
  add("encoding", {
    width: itemWidth(encoding),
    render: () => (
      <Tooltip label={encodingNote} side="top">
        <span className="whitespace-nowrap px-1.5">{encoding}</span>
      </Tooltip>
    ),
    renderMenu: () => (
      <DropdownMenuLabel key="encoding" className="flex items-center gap-2 font-normal">
        <FileType aria-hidden className="size-4" />
        {encodingNote}
      </DropdownMenuLabel>
    ),
  });

  const { containerRef, shown, hidden } = useToolbarFit(controls, { metrics: LINE_METRICS, showAllUntilMeasured: true });
  const lineRef = useCallback(
    (element: HTMLDivElement | null) => {
      containerRef(element);
      setLine(element);
    },
    [containerRef],
  );
  const column = (side: Column) =>
    shown
      .filter((control) => COLUMN_OF[control.id as keyof typeof KEPT] === side)
      .map((control) => <Fragment key={control.id}>{control.render()}</Fragment>);

  return (
    <>
      <div
        ref={lineRef}
        role="toolbar"
        aria-label={t(($) => $.editor.statusLine.label)}
        data-testid="editor-status-line"
        className="flex h-6.5 shrink-0 items-center gap-0.5 overflow-hidden border-t bg-background px-2 text-xs text-muted-foreground contain-strict"
      >
        {column("start")}
        <span aria-hidden className={SPACER} />
        {column("middle")}
        <span aria-hidden className={SPACER} />
        {column("end")}
        {hidden.length > 0 ? (
          <ToolbarMore label={t(($) => $.editor.statusLine.more)} hidden={hidden} compact side="top" />
        ) : null}
      </div>
      {projectInfoHere ? <StatusProjectInfo button={wordsButton} line={line} surface={surface} /> : null}
    </>
  );
}
