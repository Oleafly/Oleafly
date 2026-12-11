import {
  forwardRef,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Slash } from "lucide-react";
import { ComposerHighlight } from "@/components/ai/ComposerHighlight";
import { ComposerContextChips } from "@/components/ai/composer/ComposerContextChips";
import type { MentionAgent, MentionEntry, MentionSelection } from "@/components/ai/mention-entries";
import type { MentionMenuHandle } from "@/components/ai/MentionMenu";
import type { SlashCommandMenuHandle } from "@/components/ai/SlashCommandMenu";
import { takeAgentTabComposerFocus, useAgentTabFrame } from "@/components/ai/tabs/agent-tab-frame";
import {
  slashMenuId,
  slashOptionId,
  type ComposerCommand,
  type SlashMenuMode,
} from "@/components/ai/composer-command-registry";
import { useAutoSizeTextarea } from "@/components/ai/use-auto-size-textarea";
import { Input } from "@/components/ui/input";
import { useRootFontSize } from "@/components/ui/text-width";
import { Textarea } from "@/components/ui/textarea";
import { type ToolbarControl, ToolbarDivider, ToolbarOverflow } from "@/components/ui/toolbar-overflow";
import { ATTACHMENT_ACCEPT } from "@/lib/attachments";
import type { ComposerContextItem } from "@/lib/composer-context";
import { activeMentionQuery, mentionTokenEnd } from "@/lib/composer-tokens";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settings";
import { matchesShortcut, useShortcutKey, useShortcutStore } from "@/store/shortcuts";
import { promptHistory, rememberPrompt } from "@/store/composer-drafts";
import {
  caretLines,
  clampComposerHeight,
  COMPOSER_DEFAULT_HEIGHT,
  COMPOSER_MAX_PANEL_SHARE,
  COMPOSER_MIN_REM,
  composerGrowMax,
  composerIsEmpty,
  composerKeyAction,
  composerSurface,
  historyStep,
  pastedFiles,
  placeSkill,
  skillTokenAt,
  slashMenuQuery,
  straightTypedQuotes,
  type SkillToken,
} from "./composer-input";
import { ComposerAttachButton } from "./ComposerAttachButton";
import {
  LazyAttachmentChips,
  LazyMentionMenu,
  LazySlashCommandMenu,
  preloadComposerParts,
} from "./composer-lazy";
import { ComposerPrimaryButton } from "./ComposerPrimaryButton";
import { ComposerResizeHandle } from "./ComposerResizeHandle";
import {
  COMPOSER_SHELL_ATTRIBUTE,
  type ComposerHandleContract,
  type ComposerPrimaryActions,
  type ComposerSlots,
} from "./contract";
import { DictationBar, DictationNotice } from "./DictationBar";
import { dictationControl } from "./DictationButton";
import { spliceDictation } from "./dictation-text";
import { isImeEnter } from "./ime";
import type { ComposerAttachment, MentionItem, SlashItem } from "./types";
import { useComposerDrop } from "./use-composer-drop";
import { useDictation } from "./use-dictation";
import { useMentionResults } from "./use-mention-results";

export { isImeEnter } from "./ime";
export { COMPOSER_SHELL_SELECTOR } from "./contract";
export type { ComposerAttachment, MentionItem, SlashItem } from "./types";

export interface ChatComposerProps extends ComposerPrimaryActions, ComposerSlots {
  composerId: string;
  value: string;
  onChange(value: string): void;
  onSubmit(): void;
  disabled?: boolean;
  sendBlocked?: boolean;
  placeholder: string;
  attachments: readonly ComposerAttachment[];
  onAddFiles?(files: File[]): void;
  onRemoveAttachment?(id: string): void;
  context?: readonly ComposerContextItem[];
  onRemoveContext?(id: string): void;
  onDropProjectPaths?(paths: string[]): void;
  slashItems?: readonly SlashItem[];
  skillItems?: readonly SlashItem[];
  onSlashSelect?(item: SlashItem): void;
  mentionItems?: (query: string) => MentionItem[] | Promise<MentionItem[]>;
  onMentionSelect?(item: MentionItem): void;
  history?: readonly string[];
  dataTour?: string;
  highlight?: { skillIds?: readonly string[]; paths?: Iterable<string> };
  labels?: { send?: string; stop?: string; stopTitle?: string; textarea?: string };
  controlsTestId?: string;
}

export type ChatComposerHandle = ComposerHandleContract;

const EMPTY_SKILLS: readonly string[] = [];
const EMPTY_CONTEXT: readonly ComposerContextItem[] = [];
const EMPTY_PATHS: Iterable<string> = [];
const NO_ITEMS: readonly SlashItem[] = [];
const SHELL_MARKER = { [COMPOSER_SHELL_ATTRIBUTE]: "" };

function preloadParts() {
  preloadComposerParts().catch(() => undefined);
}
const EDITOR_TEXT = "text-sm leading-relaxed";

function menuCommand(item: SlashItem): ComposerCommand {
  return {
    id: item.id,
    label: item.label,
    description: [item.description, item.hint].filter(Boolean).join(" · "),
    icon: item.icon ?? Slash,
    kind: item.insertText !== undefined ? "insert" : "action",
    insertText: item.insertText,
    group: item.group,
    keywords: item.keywords,
    action: () => {},
  };
}

const NO_CONTROLS: readonly ToolbarControl[] = [];

const FittedControls = memo(function FittedControls({
  leading,
  pickers = NO_CONTROLS,
  extra,
  moreLabel,
}: Readonly<{
  leading?: ReactNode;
  pickers?: readonly ToolbarControl[];
  extra?: ToolbarControl;
  moreLabel?: string;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const controls = useMemo(() => (extra ? [...pickers, extra] : pickers), [extra, pickers]);
  return (
    <>
      {leading && <div className="flex min-w-0 items-center">{leading}</div>}
      {leading && pickers.length > 0 && <ToolbarDivider />}
      {controls.length > 0 && (
        <ToolbarOverflow
          controls={controls}
          label={moreLabel ?? t(($) => $.ai.composer.moreControls)}
          side="top"
          showAllUntilMeasured
        />
      )}
    </>
  );
});

function activeDescendantId(
  mention: { open: boolean; key: string | null },
  menu: { mode: SlashMenuMode | null; shown: boolean; id: string | null },
): string | undefined {
  if (mention.open && mention.key) return `ai-mention-${mention.key}`;
  if (menu.mode && menu.shown && menu.id) return slashOptionId(menu.mode, menu.id);
  return undefined;
}

function openMenuId(mentionOpen: boolean, menu: { mode: SlashMenuMode | null; shown: boolean }): string | undefined {
  if (mentionOpen) return "ai-mention-menu";
  return menu.mode && menu.shown ? slashMenuId(menu.mode) : undefined;
}

function composerMenuState(
  value: string,
  caret: number,
  items: { skills: readonly SlashItem[]; slash: readonly SlashItem[]; known: readonly SlashItem[] },
  dismissed: { skill: string | null; slash: string | null },
): { skillToken: SkillToken | null; slashQuery: string | null; mode: SlashMenuMode | null } {
  const skillToken = items.skills.length > 0 && value !== dismissed.skill ? skillTokenAt(value, caret) : null;
  const slashQuery =
    skillToken === null && items.slash.length > 0 ? slashMenuQuery(value, items.known, dismissed.slash) : null;
  if (skillToken) return { skillToken, slashQuery, mode: "skills" };
  return { skillToken, slashQuery, mode: slashQuery === null ? null : "commands" };
}

export const ChatComposer = forwardRef<ChatComposerHandle, ChatComposerProps>(function ChatComposer(
  {
    composerId,
    value,
    onChange,
    onSubmit,
    busy = false,
    onQueue,
    onSteer,
    onStop,
    stopDisabled = false,
    runKey,
    disabled = false,
    sendBlocked = false,
    placeholder,
    attachments,
    onAddFiles,
    onRemoveAttachment,
    context = EMPTY_CONTEXT,
    onRemoveContext,
    onDropProjectPaths,
    slashItems = NO_ITEMS,
    skillItems,
    onSlashSelect,
    mentionItems,
    onMentionSelect,
    history,
    leading,
    pickers,
    moreLabel,
    usage,
    showAttach = false,
    attachTour,
    cornerAction,
    contextStrip,
    cardWrapper,
    validation,
    onOpenModelPicker,
    dataTour,
    highlight,
    labels,
    controlsTestId = "ai-composer-controls",
  },
  ref,
) {
  const { t } = useTranslation(["common", "ai"]);
  const rootRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<SlashCommandMenuHandle>(null);
  const mentionMenuRef = useRef<MentionMenuHandle>(null);
  const pendingCaret = useRef<number | null>(null);
  const recall = useRef<number | null>(null);
  const typedKey = useRef<string | null>(null);

  const storedHeight = useSettingsStore((state) => state.aiComposerHeight);
  const setStoredHeight = useSettingsStore((state) => state.setAiComposerHeight);
  const [previewHeight, setPreviewHeight] = useState<number | null>(null);
  const [panelHeight, setPanelHeight] = useState(() =>
    typeof window === "undefined" ? 800 : window.innerHeight,
  );
  const fontPx = useRootFontSize();
  useEffect(() => {
    const panel = rootRef.current?.closest<HTMLElement>("[data-composer-panel]");
    const measure = () =>
      setPanelHeight(panel?.getBoundingClientRect().height || window.innerHeight);
    measure();
    if (panel && typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(panel);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const minHeight = Math.round(COMPOSER_MIN_REM * fontPx);
  const maxHeight = Math.max(minHeight, Math.round(panelHeight * COMPOSER_MAX_PANEL_SHARE));
  const resting = clampComposerHeight(previewHeight ?? storedHeight, panelHeight, fontPx);
  const growMax = composerGrowMax(resting, fontPx);
  useAutoSizeTextarea(textareaRef, shellRef, value, placeholder, growMax, resting);

  const [caretPosition, setCaretPosition] = useState(value.length);
  const syncCaret = useCallback((textarea: HTMLTextAreaElement) => {
    setCaretPosition(
      typeof textarea.selectionStart === "number" ? textarea.selectionStart : textarea.value.length,
    );
  }, []);
  useLayoutEffect(() => {
    const position = pendingCaret.current;
    const textarea = textareaRef.current;
    if (position === null || !textarea || textarea.value !== value) return;
    pendingCaret.current = null;
    textarea.setSelectionRange(position, position);
    setCaretPosition(position);
  }, [value]);

  const focus = useCallback(() => {
    textareaRef.current?.focus({ preventScroll: true });
  }, []);
  const tabFrame = useAgentTabFrame();
  const shownTab = tabFrame?.shown ? tabFrame.tabId : null;
  useEffect(() => {
    if (shownTab && takeAgentTabComposerFocus(shownTab)) focus();
  }, [focus, shownTab]);

  const replaceValue = useCallback(
    (next: string, caretAt: number) => {
      pendingCaret.current = caretAt;
      onChange(next);
      if (next === value) {
        pendingCaret.current = null;
        textareaRef.current?.setSelectionRange(caretAt, caretAt);
        setCaretPosition(caretAt);
      }
    },
    [onChange, value],
  );

  const skills = skillItems ?? NO_ITEMS;
  const menuSlashItems = useMemo(() => {
    if (skills.length === 0) return slashItems;
    const skillIds = new Set(skills.map((item) => item.id));
    return slashItems.filter((item) => !skillIds.has(item.id));
  }, [skills, slashItems]);
  const knownCommands = useMemo(() => [...menuSlashItems, ...skills], [menuSlashItems, skills]);
  const [slashDismissedFor, setSlashDismissedFor] = useState<string | null>(null);
  const [skillDismissedFor, setSkillDismissedFor] = useState<string | null>(null);
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const { skillToken, slashQuery, mode: menuMode } = composerMenuState(
    value,
    caretPosition,
    { skills, slash: menuSlashItems, known: knownCommands },
    { skill: skillDismissedFor, slash: slashDismissedFor },
  );
  const slashCommands = useMemo(() => menuSlashItems.map(menuCommand), [menuSlashItems]);
  const skillCommands = useMemo(() => skills.map(menuCommand), [skills]);
  const menuCommands = menuMode === "skills" ? skillCommands : slashCommands;
  const menuQuery = skillToken?.query ?? slashQuery ?? "";
  const [menuListed, setMenuListed] = useState(false);
  const menuShown = menuMode !== null && menuListed;

  const selectCommand = (command: ComposerCommand) => {
    setActiveMenuId(null);
    if (menuMode === "skills") {
      const item = skills.find((candidate) => candidate.id === command.id);
      if (!item || !skillToken) return;
      const leadingTokens = skills
        .map((candidate) => candidate.insertText?.trim() ?? "")
        .filter((token) => token.startsWith("/"));
      const next = placeSkill(value, skillToken, item.insertText ?? "", leadingTokens);
      replaceValue(next.value, next.caret);
      onSlashSelect?.(item);
      item.run?.();
      requestAnimationFrame(focus);
      return;
    }
    const item = menuSlashItems.find((candidate) => candidate.id === command.id);
    if (!item) return;
    if (item.insertText === undefined && item.run) {
      setSlashDismissedFor(value);
    } else {
      const inserted = item.insertText ?? "";
      replaceValue(inserted, inserted.length);
      setSlashDismissedFor(inserted || null);
      if (inserted) requestAnimationFrame(focus);
    }
    onSlashSelect?.(item);
    item.run?.();
  };
  const closeMenu = () => {
    setActiveMenuId(null);
    if (menuMode === "skills") setSkillDismissedFor(value);
    else setSlashDismissedFor(value);
  };

  const mentionToken = mentionItems ? activeMentionQuery(value, caretPosition) : null;
  const mentionQuery = mentionToken?.query ?? null;
  const [mentionDismissedFor, setMentionDismissedFor] = useState<string | null>(null);
  const [activeMentionKey, setActiveMentionKey] = useState<string | null>(null);
  const mentionResults = useMentionResults(mentionItems, mentionQuery);
  const mentionOpen =
    mentionToken !== null && mentionResults.length > 0 && mentionDismissedFor !== value;
  const mentionEntries = useMemo<MentionEntry[]>(
    () =>
      mentionResults
        .filter((item) => item.kind !== "agent")
        .map((item) => ({ path: item.path ?? item.label, isDir: item.kind === "folder" })),
    [mentionResults],
  );
  const mentionAgents = useMemo<MentionAgent[]>(
    () =>
      mentionResults
        .filter((item) => item.kind === "agent")
        .map((item) => ({ id: item.id, label: item.label, detail: item.detail ?? "" })),
    [mentionResults],
  );
  const selectMention = (selection: MentionSelection) => {
    if (!mentionToken) return;
    const item =
      selection.kind === "agent"
        ? mentionResults.find((entry) => entry.kind === "agent" && entry.id === selection.target.id)
        : mentionResults.find(
            (entry) => entry.kind !== "agent" && (entry.path ?? entry.label) === selection.path,
          );
    const end = mentionTokenEnd(value, mentionToken.start);
    const next = value.slice(0, mentionToken.start) + selection.text + value.slice(end);
    replaceValue(next, mentionToken.start + selection.text.length);
    setActiveMentionKey(null);
    if (item) onMentionSelect?.(item);
    requestAnimationFrame(focus);
  };

  const processing = attachments.some((item) => item.status === "processing");
  const ready = attachments.some((item) => item.status === "ready");
  const sendable = (value.trim() !== "" || ready || context.length > 0) && !processing && !sendBlocked;
  const canSubmit = !disabled && sendable;
  const canQueue = Boolean(onQueue) && sendable;

  const remember = () => {
    if (value.trim()) rememberPrompt(composerId, value);
    recall.current = null;
  };
  const submit = () => {
    if (!canSubmit) return;
    remember();
    onSubmit();
  };
  const queue = () => {
    if (!canQueue) return;
    remember();
    onQueue?.();
  };
  const steer = () => {
    if (!sendable) return;
    remember();
    onSteer?.();
  };

  const pendingSend = useRef<string | null>(null);
  const sendDictated = useRef(submit);
  sendDictated.current = busy ? queue : submit;
  useEffect(() => {
    const pending = pendingSend.current;
    pendingSend.current = null;
    if (pending !== null && pending === value) sendDictated.current();
  }, [value]);
  const shellElement = useCallback(() => shellRef.current, []);
  const dictation = useDictation({
    composerId,
    shell: shellElement,
    insert: (text, send) => {
      const box = textareaRef.current;
      const start = box?.selectionStart ?? value.length;
      const next = spliceDictation(value, start, box?.selectionEnd ?? start, text);
      pendingSend.current = send ? next.value : null;
      replaceValue(next.value, next.caret);
      requestAnimationFrame(focus);
    },
  });
  useEffect(() => {
    if (dictation.phase === "starting") focus();
  }, [dictation.phase, focus]);
  const dictateLabel = t(($) => $.ai.composer.dictation.dictate);
  const dictateKeys = useShortcutKey("startDictation");
  const dictate = useMemo(
    () =>
      dictation.available
        ? dictationControl({ label: dictateLabel, keys: dictateKeys, onStart: dictation.start })
        : undefined,
    [dictateKeys, dictateLabel, dictation.available, dictation.start],
  );

  const stepHistory = (direction: "prev" | "next"): boolean => {
    const list = history ?? promptHistory(composerId);
    const step = historyStep(list, recall.current, direction);
    if (!step) return false;
    recall.current = step.index;
    replaceValue(step.value, step.value.length);
    return true;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    typedKey.current = event.key;
    if (isImeEnter(event)) return;
    if (dictation.handleKey(event)) return;
    if (mentionOpen && mentionMenuRef.current?.handleKeyDown(event)) return;
    if (menuMode && menuRef.current?.handleKeyDown(event)) return;
    if (onOpenModelPicker && matchesShortcut(event.nativeEvent, useShortcutStore.getState().bindings.assistantModelPicker)) {
      event.preventDefault();
      onOpenModelPicker();
      return;
    }
    const control = pickers?.find(({ shortcut }) => shortcut && matchesShortcut(event.nativeEvent, useShortcutStore.getState().bindings[shortcut]));
    if (control?.run) {
      event.preventDefault();
      control.run();
      return;
    }
    const box = textareaRef.current;
    const lines = box
      ? caretLines(box.value, box.selectionStart ?? box.value.length, box.selectionEnd ?? box.value.length)
      : null;
    const action = composerKeyAction({
      key: event.key,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      busy,
      canQueue,
      canSubmit,
      empty: (textareaRef.current?.value ?? value) === "",
      recalling: recall.current !== null,
      caretOnFirstLine: lines?.onFirstLine,
      caretOnLastLine: lines?.onLastLine,
    });
    switch (action) {
      case "submit":
        event.preventDefault();
        submit();
        return;
      case "queue":
        event.preventDefault();
        queue();
        return;
      case "block":
        event.preventDefault();
        return;
      case "historyPrev":
      case "historyNext":
        if (stepHistory(action === "historyPrev" ? "prev" : "next")) event.preventDefault();
        return;
      default:
        return;
    }
  };

  const onTextChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    recall.current = null;
    setSlashDismissedFor(null);
    setSkillDismissedFor(null);
    setActiveMenuId(null);
    setMentionDismissedFor(null);
    setActiveMentionKey(null);
    const box = event.target;
    const text = straightTypedQuotes(value, box.value, typedKey.current);
    if (text !== box.value) {
      const caret = box.selectionStart;
      box.value = text;
      box.setSelectionRange(caret, caret);
    }
    onChange(text);
    syncCaret(box);
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!onAddFiles) return;
    const files = pastedFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    onAddFiles(files);
  };

  const drop = useComposerDrop({ onAddFiles, onDropProjectPaths });
  const openFilePicker = useCallback(() => fileInputRef.current?.click(), []);

  useImperativeHandle(
    ref,
    () => ({
      focus,
      setCaret(position: number) {
        const textarea = textareaRef.current;
        if (!textarea) return;
        const at = Math.max(0, Math.min(position, textarea.value.length));
        textarea.setSelectionRange(at, at);
        setCaretPosition(at);
      },
      insertText(text: string) {
        const textarea = textareaRef.current;
        const at =
          textarea && typeof textarea.selectionStart === "number"
            ? textarea.selectionStart
            : value.length;
        const before = value.slice(0, at);
        const lead = before && !/\s$/.test(before) ? " " : "";
        const inserted = `${lead}${text}`;
        replaceValue(before + inserted + value.slice(at), at + inserted.length);
        requestAnimationFrame(focus);
      },
      openFilePicker,
      isEmpty: () => composerIsEmpty(value, attachments, context),
      shellElement: () => shellRef.current,
    }),
    [attachments, context, focus, openFilePicker, replaceValue, value],
  );

  const activeDescendant = activeDescendantId(
    { open: mentionOpen, key: activeMentionKey },
    { mode: menuMode, shown: menuShown, id: activeMenuId },
  );
  const attach = showAttach && onAddFiles && (
    <ComposerAttachButton onClick={openFilePicker} tour={attachTour} />
  );
  const primary = (
    <ComposerPrimaryButton
      busy={busy}
      onQueue={onQueue ? queue : undefined}
      onSteer={onSteer ? steer : undefined}
      onStop={onStop}
      stopDisabled={stopDisabled}
      runKey={runKey}
      canSubmit={canSubmit}
      sendable={sendable}
      preparing={processing}
      onSubmit={submit}
      labels={labels}
    />
  );
  const row = (
    <div
      data-testid={controlsTestId}
      className="flex min-h-8 min-w-0 flex-nowrap items-center gap-2 pb-3.75 pl-2 pr-3.75"
    >
      <div data-testid="ai-composer-controls-left" className="flex min-w-0 flex-1 flex-nowrap items-center gap-0.5">
        <FittedControls leading={leading} pickers={pickers} extra={dictate} moreLabel={moreLabel} />
      </div>
      <div data-testid="ai-composer-controls-right" className="flex shrink-0 flex-nowrap items-center gap-2">
        {usage}
        {attach}
        {primary}
      </div>
    </div>
  );

  const card = (
    <div
      ref={shellRef}
      {...SHELL_MARKER}
      className={cn(
        "relative z-[1] rounded-composer border shadow-xs transition-colors dark:shadow-none",
        composerSurface("raised"),
      )}
    >
      <ComposerResizeHandle
        height={resting}
        min={minHeight}
        max={maxHeight}
        onPreview={setPreviewHeight}
        onCommit={(height) => {
          setPreviewHeight(null);
          setStoredHeight(clampComposerHeight(height, panelHeight, fontPx));
        }}
        onReset={() => {
          setPreviewHeight(null);
          setStoredHeight(COMPOSER_DEFAULT_HEIGHT);
        }}
      />
      {cornerAction && <div className="absolute right-2 top-2 z-10">{cornerAction}</div>}
      {onAddFiles && (
        <Input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT}
          className="hidden"
          data-testid="ai-composer-file-input"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length > 0) onAddFiles(files);
          }}
        />
      )}
      {(menuMode || mentionOpen) && (
        <Suspense fallback={null}>
          {menuMode && (
            <LazySlashCommandMenu
              key={menuMode}
              ref={menuRef}
              mode={menuMode}
              commands={menuCommands}
              query={menuQuery}
              onActiveCommandChange={setActiveMenuId}
              onListedChange={setMenuListed}
              onClose={closeMenu}
              onSelect={selectCommand}
            />
          )}
          {mentionOpen && (
            <LazyMentionMenu
              ref={mentionMenuRef}
              entries={mentionEntries}
              agents={mentionAgents}
              onActiveEntryChange={setActiveMentionKey}
              onClose={() => {
                setMentionDismissedFor(value);
                setActiveMentionKey(null);
              }}
              onSelect={selectMention}
            />
          )}
        </Suspense>
      )}
      <div className={cn("px-4 pb-2 pt-4", cornerAction && "pr-9")}>
        <ComposerContextChips items={context} onRemove={onRemoveContext} />
        {attachments.length > 0 && (
          <Suspense fallback={null}>
            <LazyAttachmentChips items={attachments} onRemove={onRemoveAttachment} />
          </Suspense>
        )}
        <div className="relative">
          {highlight && (
            <ComposerHighlight
              ref={highlightRef}
              text={value}
              skillIds={highlight.skillIds ?? EMPTY_SKILLS}
              paths={highlight.paths ?? EMPTY_PATHS}
              className={EDITOR_TEXT}
            />
          )}
          <Textarea
            ref={textareaRef}
            data-testid="ai-composer-input"
            data-tour={dataTour}
            role="combobox"
            aria-label={labels?.textarea}
            aria-autocomplete="list"
            aria-controls={openMenuId(mentionOpen, { mode: menuMode, shown: menuShown })}
            aria-expanded={mentionOpen || menuShown}
            aria-haspopup="listbox"
            aria-activedescendant={activeDescendant}
            value={value}
            onChange={onTextChange}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onFocus={preloadParts}
            onScroll={(event) => {
              const layer = highlightRef.current;
              if (layer) layer.scrollTop = event.currentTarget.scrollTop;
            }}
            onSelect={(event) => syncCaret(event.currentTarget)}
            onClick={(event) => syncCaret(event.currentTarget)}
            onKeyUp={(event) => {
              typedKey.current = null;
              syncCaret(event.currentTarget);
            }}
            placeholder={placeholder}
            spellCheck={false}
            rows={1}
            style={{ minHeight: resting, maxHeight: growMax }}
            className={cn(
              "relative block w-full resize-none overflow-y-auto rounded-none border-0 bg-transparent p-0 shadow-none focus-visible:bg-transparent placeholder:text-muted-foreground/70",
              EDITOR_TEXT,
              highlight && "text-transparent caret-foreground",
            )}
          />
        </div>
        {validation}
      </div>
      {dictation.problem && (
        <DictationNotice
          problem={dictation.problem}
          privacySettings={dictation.privacySettings}
          onDismiss={dictation.dismiss}
        />
      )}
      {dictation.phase === "idle" ? (
        row
      ) : (
        <DictationBar
          phase={dictation.phase}
          meter={dictation.meter}
          onCancel={dictation.cancel}
          onInsert={() => dictation.finish(false)}
          onKeyDown={dictation.handleKey}
        />
      )}
      {drop.dropKind && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-composer border-2 border-dashed border-primary/60 bg-primary/5 text-xs font-medium text-primary"
        >
          {drop.dropKind === "tree"
            ? t(($) => $.ai.attachments.dropProjectFile)
            : t(($) => $.ai.attachments.dropFiles)}
        </div>
      )}
    </div>
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the drop target wraps the composer; every control inside stays keyboard reachable
    <div
      ref={rootRef}
      data-chat-composer=""
      data-composer-id={composerId}
      className="relative"
      onDragEnter={drop.onDragEnter}
      onDragOver={drop.onDragOver}
      onDragLeave={drop.onDragLeave}
      onDrop={drop.onDrop}
    >
      {cardWrapper ? cardWrapper(card) : card}
      {contextStrip}
    </div>
  );
});
