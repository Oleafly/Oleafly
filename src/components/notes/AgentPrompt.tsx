import { ChevronDown, Sparkles, Square } from "lucide-react";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { COMPOSER_SHELL_SELECTOR, type ComposerHandleContract } from "@/components/ai/composer/contract";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { watchVisibility } from "@/hooks/use-near-viewport";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";
import { matchesShortcut, useShortcutKey, useShortcutStore } from "@/store/shortcuts";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { useNotesPrefsStore } from "@/store/notes-prefs";

export interface PromptDockHandle {
  expand: (focus: boolean) => void;
  collapse: () => void;
}

interface PromptDockProps {
  handle?: Ref<PromptDockHandle>;
  shortcutScope?: RefObject<HTMLElement | null>;
  detail: string;
  logo?: ReactNode;
  working: boolean;
  onStop?: () => void;
  composer: RefObject<ComposerHandleContract | null>;
  keepMounted?: boolean;
  children: ReactNode;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const FADE_OUT_MS = 90;
const SHELL_DELAY_MS = 50;
const SHELL_MS = 260;
const FADE_IN_DELAY_MS = 230;
const FADE_IN_MS = 140;
const ON_SCREEN = "0px";

function boxOf(element: Element, origin: DOMRect): Box {
  const rect = element.getBoundingClientRect();
  const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
  return {
    x: rect.left - origin.left,
    y: rect.top - origin.top,
    width: rect.width,
    height: rect.height,
    radius: Math.min(radius, rect.width / 2, rect.height / 2),
  };
}

function focusOutOfPanel(panel: HTMLElement, back: HTMLElement | null, fallback: HTMLElement | null) {
  if (!panel.contains(document.activeElement)) return;
  (back?.isConnected ? back : fallback)?.focus({ preventScroll: true });
}

function shellFrame(box: Box): Keyframe {
  return {
    opacity: 1,
    transform: `translate(${box.x}px, ${box.y}px)`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    borderRadius: `${box.radius}px`,
  };
}

function shellOf(panel: HTMLElement, composer: ComposerHandleContract | null): HTMLElement | null {
  return composer?.shellElement() ?? panel.querySelector<HTMLElement>(COMPOSER_SHELL_SELECTOR);
}

function fieldOf(panel: HTMLElement): HTMLTextAreaElement | null {
  const field = shellOf(panel, null)?.querySelector("textarea");
  return field instanceof HTMLTextAreaElement ? field : null;
}

function composerEmpty(panel: HTMLElement, composer: ComposerHandleContract | null): boolean {
  if (composer) return composer.isEmpty();
  return (fieldOf(panel)?.value.trim() ?? "") === "";
}

function focusComposer(panel: HTMLElement | null, composer: ComposerHandleContract | null): void {
  if (composer) composer.focus();
  else if (panel) fieldOf(panel)?.focus();
}

export function GlowFrame({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="note-prompt-glow relative isolate rounded-composer">
      <span aria-hidden data-glow-ring className="note-prompt-glow-ring" />
      {children}
    </div>
  );
}

export function CollapsePromptButton({ onCollapse }: Readonly<{ onCollapse: () => void }>) {
  const { t } = useTranslation(["notes"]);
  const askKey = useShortcutKey("notesAskAgent");
  return (
    <Tooltip label={t(($) => $.notes.prompt.collapse)} keys={askKey} side="top">
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={t(($) => $.notes.prompt.collapse)}
        aria-keyshortcuts={ariaKeyShortcuts(askKey)}
        aria-expanded
        onClick={onCollapse}
        className="size-6 shrink-0 rounded-full p-0 text-muted-foreground"
      >
        <ChevronDown aria-hidden />
      </Button>
    </Tooltip>
  );
}

export function PromptDock({
  handle,
  shortcutScope,
  detail,
  logo,
  working,
  onStop,
  composer,
  keepMounted = false,
  children,
}: Readonly<PromptDockProps>) {
  const { t } = useTranslation(["notes", "ai"]);
  const askKey = useShortcutKey("notesAskAgent");
  const [collapsed, setCollapsed] = useState(() => useNotesPrefsStore.getState().promptCollapsed);
  const [opened, setOpened] = useState(() => !collapsed);
  const [offscreen, setOffscreen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const morphRef = useRef<HTMLDivElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);
  const motion = useRef<Animation[]>([]);
  const pending = useRef<{ focus: boolean } | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const awaited = useRef<MutationObserver | null>(null);
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const focusNow = useCallback(() => focusComposer(panelRef.current, composer.current), [composer]);

  const stopAwaiting = useCallback(() => {
    awaited.current?.disconnect();
    awaited.current = null;
  }, []);

  const focusWhenMounted = useCallback(() => {
    const root = rootRef.current;
    const panel = panelRef.current;
    stopAwaiting();
    focusNow();
    if (!root || !panel || panel.contains(document.activeElement)) return;
    const from = document.activeElement;
    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      const movedOn = active !== from && active !== document.body && !root.contains(active);
      if (!movedOn) focusNow();
      if (movedOn || panel.contains(document.activeElement)) stopAwaiting();
    });
    observer.observe(panel, { childList: true, subtree: true });
    awaited.current = observer;
  }, [focusNow, stopAwaiting]);

  const change = useCallback(
    (next: boolean, focus: boolean) => {
      if (next === collapsedRef.current) {
        if (focus) focusWhenMounted();
        return;
      }
      const active = document.activeElement;
      if (!next && active instanceof HTMLElement && !rootRef.current?.contains(active)) returnFocus.current = active;
      pending.current = { focus };
      if (!next) setOpened(true);
      setCollapsed(next);
      useNotesPrefsStore.getState().set("promptCollapsed", next);
    },
    [focusWhenMounted],
  );

  useImperativeHandle(
    handle,
    () => ({
      expand: (focus) => change(false, focus),
      collapse: () => change(true, false),
    }),
    [change],
  );

  useLayoutEffect(() => {
    const request = pending.current;
    const root = rootRef.current;
    const panel = panelRef.current;
    const pill = pillRef.current;
    const morph = morphRef.current;
    if (!request || !root || !panel || !pill || !morph) return;
    pending.current = null;
    const shell = shellOf(panel, composer.current) ?? panel;
    const origin = root.getBoundingClientRect();
    const running = motion.current.length > 0;
    const resting = collapsed ? shell : pill;
    const from = boxOf(running ? morph : resting, origin);
    const to = boxOf(collapsed ? pill : shell, origin);
    for (const animation of motion.current) animation.cancel();
    motion.current = [];
    if (collapsed) {
      stopAwaiting();
      focusOutOfPanel(panel, returnFocus.current, expandRef.current);
      returnFocus.current = null;
    } else if (request.focus) {
      focusWhenMounted();
    }
    if (prefersReducedMotion() || typeof morph.animate !== "function") return;
    const leaving = collapsed ? panel : pill;
    const arriving = collapsed ? pill : panel;
    const started = [
      leaving.animate(
        [
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0, transform: "scale(0.98)" },
        ],
        { duration: FADE_OUT_MS, easing: "ease-out" },
      ),
      morph.animate([shellFrame(from), shellFrame(to)], {
        duration: SHELL_MS,
        delay: SHELL_DELAY_MS,
        easing: EASE,
        fill: "both",
      }),
      arriving.animate(
        [
          { opacity: 0, transform: "scale(0.98)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        { duration: FADE_IN_MS, delay: FADE_IN_DELAY_MS, easing: "ease-out", fill: "backwards" },
      ),
    ];
    motion.current = started;
    void Promise.all(started.map((animation) => animation.finished)).then(
      () => {
        if (motion.current !== started) return;
        for (const animation of started) animation.cancel();
        motion.current = [];
      },
      () => undefined,
    );
  }, [collapsed, composer, focusWhenMounted, stopAwaiting]);

  useEffect(
    () => () => {
      stopAwaiting();
      for (const animation of motion.current) animation.cancel();
    },
    [stopAwaiting],
  );

  useEffect(() => {
    const targets = [shortcutScope?.current, rootRef.current].filter((node): node is HTMLElement => node != null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matchesShortcut(event, useShortcutStore.getState().bindings.notesAskAgent)) return;
      event.preventDefault();
      const panel = panelRef.current;
      if (collapsedRef.current) change(false, true);
      else if (panel && composerEmpty(panel, composer.current)) change(true, false);
      else focusNow();
    };
    for (const target of targets) target.addEventListener("keydown", onKeyDown);
    return () => {
      for (const target of targets) target.removeEventListener("keydown", onKeyDown);
    };
  }, [change, composer, focusNow, shortcutScope]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !working) return;
    return watchVisibility(root, (visible) => setOffscreen(!visible), ON_SCREEN);
  }, [working]);

  return (
    <div
      ref={rootRef}
      data-prompt-state={collapsed ? "collapsed" : "expanded"}
      data-working={working || undefined}
      data-offscreen={(working && offscreen) || undefined}
      className="relative flex min-h-0 flex-col"
    >
      <div
        ref={morphRef}
        aria-hidden
        className="pointer-events-none absolute left-0 top-0 size-0 border bg-card opacity-0 shadow-sm"
      />
      <div
        ref={panelRef}
        inert={collapsed}
        aria-hidden={collapsed || undefined}
        className={cn(
          "mx-auto flex w-full max-w-2xl flex-col space-y-2",
          collapsed ? "pointer-events-none absolute inset-x-0 bottom-0 opacity-0" : "relative min-h-0",
        )}
      >
        {(opened || keepMounted) && children}
      </div>
      <div
        ref={pillRef}
        inert={!collapsed}
        aria-hidden={!collapsed || undefined}
        className={cn(
          "flex h-9 max-w-full items-center gap-0.5 rounded-full border bg-card p-1 shadow-sm",
          collapsed ? "relative ml-auto w-fit" : "pointer-events-none absolute bottom-0 right-0 opacity-0",
        )}
      >
        <Tooltip label={t(($) => $.notes.prompt.expand)} keys={askKey} side="top" className="min-w-0">
          <Button
            ref={expandRef}
            type="button"
            variant="ghost"
            aria-label={`${t(($) => $.notes.assistant.label)} ${detail}`}
            aria-keyshortcuts={ariaKeyShortcuts(askKey)}
            aria-expanded={false}
            onClick={() => change(false, true)}
            className="h-7 min-w-0 gap-1.5 rounded-full px-2.5 font-normal [&>svg]:size-3.5"
          >
            {working && <Spinner size="sm" />}
            {!working && logo && <span className="flex shrink-0">{logo}</span>}
            {!working && !logo && <Sparkles aria-hidden className="text-primary" />}
            <span className="shrink-0 font-medium">{t(($) => $.notes.assistant.label)}</span>
            {detail && <span className="min-w-0 truncate text-muted-foreground">{detail}</span>}
          </Button>
        </Tooltip>
        {working && onStop && (
          <Button
            type="button"
            variant="ghost"
            onClick={onStop}
            className="h-7 gap-1 rounded-full px-2.5 font-normal text-muted-foreground [&_svg]:size-3"
          >
            <Square aria-hidden className="fill-current" />
            {t(($) => $.ai.composer.stop)}
          </Button>
        )}
      </div>
    </div>
  );
}
