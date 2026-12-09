import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ChatMessage } from "@/store/chats";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { CHAT_SCROLL_TO_INDEX_EVENT, prefersReducedMotion } from "@/components/ai/chat-scroll";
import { cn, isLinux } from "@/lib/utils";

const MIN_WIDTH_REM = 40;
const RAIL_INSET_PX = 236;
const MIN_RAIL_PX = 64;
const MIN_PITCH_PX = 5;
const MAX_PITCH_PX = 12;
const FISHEYE_REM = [1.5, 1, 0.625, 0.5];

interface Prompt {
  readonly index: number;
  readonly text: string;
}

interface Strip {
  readonly first: number;
  readonly last: number;
  readonly index: number;
  readonly text: string;
}

function firstLine(text: string): string {
  const trimmed = text.trim();
  const end = trimmed.indexOf("\n");
  return end === -1 ? trimmed : trimmed.slice(0, end);
}

function replyAfter(messages: readonly ChatMessage[], index: number): string {
  for (let next = index + 1; next < messages.length && messages[next].role !== "user"; next++) {
    if (messages[next].content.trim()) return messages[next].content.trim();
  }
  return "";
}

function stripsOf(prompts: readonly Prompt[], capacity: number): Strip[] {
  const size = Math.max(1, Math.ceil(prompts.length / Math.max(1, capacity)));
  const strips: Strip[] = [];
  for (let first = 0; first < prompts.length; first += size) {
    const last = Math.min(prompts.length, first + size) - 1;
    strips.push({ first, last, index: prompts[first].index, text: prompts[first].text });
  }
  return strips;
}

function remPixels(): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
}

function visibleIndexes(scroller: HTMLElement): readonly [number, number] | null {
  const box = scroller.getBoundingClientRect();
  let first = Number.POSITIVE_INFINITY;
  let last = -1;
  for (const row of scroller.querySelectorAll<HTMLElement>("[data-mm-index]")) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= box.top || rect.top >= box.bottom || rect.height === 0) continue;
    const index = Number(row.dataset.mmIndex);
    first = Math.min(first, index);
    last = Math.max(last, index);
  }
  if (last >= 0) return [first, last];
  const reported = Number(scroller.dataset.chatVisibleIndex);
  return Number.isInteger(reported) ? [reported, reported] : null;
}

function useScrollerBox(scrollRef: RefObject<HTMLDivElement | null>) {
  const [box, setBox] = useState({ wide: false, height: 0 });
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const measure = () => {
      const wide = element.clientWidth >= MIN_WIDTH_REM * remPixels();
      const height = element.clientHeight;
      setBox((current) => (current.wide === wide && current.height === height ? current : { wide, height }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRef]);
  return box;
}

export function ChatMinimap({
  scrollRef,
  messages,
}: Readonly<{
  scrollRef: RefObject<HTMLDivElement | null>;
  messages: ChatMessage[];
  visible?: boolean;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const prompts = useMemo(
    () =>
      messages.flatMap((message, index): Prompt[] => (message.role === "user" ? [{ index, text: message.content }] : [])),
    [messages],
  );
  const box = useScrollerBox(scrollRef);
  const [range, setRange] = useState<readonly [number, number] | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [roving, setRoving] = useState(0);
  const stripRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const frameRef = useRef(0);

  const railHeight = Math.max(MIN_RAIL_PX, box.height - RAIL_INSET_PX);
  const capacity = Math.floor(railHeight / MIN_PITCH_PX);
  const strips = useMemo(() => stripsOf(prompts, capacity), [prompts, capacity]);
  const shown = prompts.length >= 2 && box.wide;

  const measure = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const next = visibleIndexes(element);
    setRange((current) =>
      current?.[0] === next?.[0] && current?.[1] === next?.[1] ? current : next,
    );
  }, [scrollRef]);

  useLayoutEffect(() => {
    void messages;
    if (shown) measure();
  }, [measure, shown, messages]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !shown) return;
    const schedule = () => {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = requestAnimationFrame(measure);
    };
    element.addEventListener("scroll", schedule, { passive: true });
    element.addEventListener("oleafly:chat-visible-index", schedule);
    return () => {
      element.removeEventListener("scroll", schedule);
      element.removeEventListener("oleafly:chat-visible-index", schedule);
      cancelAnimationFrame(frameRef.current);
    };
  }, [measure, scrollRef, shown]);

  if (!shown) return null;

  const lit = (strip: Strip) => {
    if (!range) return false;
    const start = prompts[strip.first].index;
    const end = strip.last + 1 < prompts.length ? prompts[strip.last + 1].index : messages.length;
    return start <= range[1] && end > range[0];
  };
  const current = Math.max(0, strips.findIndex(lit));
  const active = Math.min(roving, strips.length - 1);
  const pitch = Math.min(MAX_PITCH_PX, Math.max(MIN_PITCH_PX, railHeight / strips.length));
  const lens = hovered ?? focused;
  const preview = lens === null ? null : strips[lens];
  const reply = preview ? replyAfter(messages, preview.index) : "";

  const jump = (index: number) => {
    scrollRef.current?.dispatchEvent(
      new CustomEvent(CHAT_SCROLL_TO_INDEX_EVENT, {
        detail: { index, behavior: prefersReducedMotion() ? "auto" : "smooth" },
      }),
    );
  };

  const moveTo = (position: number) => {
    const next = Math.max(0, Math.min(strips.length - 1, position));
    setRoving(next);
    stripRefs.current[next]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, position: number) => {
    if (event.key === "ArrowDown") moveTo(position + 1);
    else if (event.key === "ArrowUp") moveTo(position - 1);
    else if (event.key === "Home") moveTo(0);
    else if (event.key === "End") moveTo(strips.length - 1);
    else if (event.key === "Escape") {
      setFocused(null);
      event.currentTarget.blur();
    } else return;
    event.preventDefault();
  };

  return (
    <div className="pointer-events-none absolute inset-y-0 left-0 z-20 flex w-12 items-center justify-center">
      <div
        role="toolbar"
        aria-orientation="vertical"
        aria-label={t(($) => $.ai.minimap.ariaLabel)}
        className="pointer-events-auto relative flex flex-col items-center gap-1"
      >
        <TooltipIconButton
          label={t(($) => $.ai.minimap.previousTurn)}
          side="right"
          tone="muted"
          tabIndex={-1}
          disabled={current <= 0}
          onClick={() => jump(strips[current - 1].index)}
          className="size-5 [&_svg]:size-3"
        >
          <ChevronUp />
        </TooltipIconButton>
        <div className="flex flex-col">
          {strips.map((strip, position) => {
            const distance = lens === null ? 0 : Math.abs(position - lens);
            const width = FISHEYE_REM[Math.min(distance, FISHEYE_REM.length - 1)];
            const onScreen = lit(strip);
            let tone = "bg-muted-foreground/25";
            if (onScreen) tone = "bg-foreground/55";
            else if (position === lens) tone = "bg-muted-foreground/60";
            return (
              <button
                type="button"
                key={strip.index}
                ref={(element) => {
                  stripRefs.current[position] = element;
                }}
                data-minimap-strip={strip.index}
                data-lit={onScreen ? "true" : undefined}
                tabIndex={position === active ? 0 : -1}
                aria-label={t(($) => $.ai.minimap.jumpTo, { text: firstLine(strip.text) })}
                onClick={() => jump(strip.index)}
                onKeyDown={(event) => onKeyDown(event, position)}
                onFocus={() => {
                  setFocused(position);
                  setRoving(position);
                }}
                onBlur={() => setFocused((value) => (value === position ? null : value))}
                onMouseEnter={() => setHovered(position)}
                onMouseLeave={() => setHovered((value) => (value === position ? null : value))}
                className="flex w-8 items-center justify-start rounded-sm pl-1 focus-visible:bg-focus"
                style={{ height: pitch }}
              >
                <span
                  aria-hidden
                  className={cn(
                    "block h-0.5 rounded-full transition-[width,background-color] duration-150 motion-reduce:transition-none",
                    tone,
                  )}
                  style={{ width: `${width}rem` }}
                />
              </button>
            );
          })}
        </div>
        <TooltipIconButton
          label={t(($) => $.ai.minimap.nextTurn)}
          side="right"
          tone="muted"
          tabIndex={-1}
          disabled={current >= strips.length - 1}
          onClick={() => jump(strips[current + 1].index)}
          className="size-5 [&_svg]:size-3"
        >
          <ChevronDown />
        </TooltipIconButton>
        {preview && lens !== null && (preview.text.trim() || reply) && (
          <div
            data-testid="minimap-preview"
            style={{ top: `calc(1.5rem + ${lens * pitch + pitch / 2}px)` }}
            className={cn(
              "pointer-events-none absolute left-full z-30 ml-2 w-80 max-w-[70vw] -translate-y-1/2 rounded-xl border p-3 text-xs shadow-lg",
              isLinux
                ? "bg-surface-raised"
                : "bg-surface-raised/80 backdrop-blur-md supports-[not(backdrop-filter:blur(0))]:bg-surface-raised",
            )}
          >
            <p className="truncate font-medium text-foreground">{firstLine(preview.text)}</p>
            {reply && <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground">{reply}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
