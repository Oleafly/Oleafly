import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ChatMessage } from "@/store/chats";
import { MarkRail } from "@/components/ui/mark-rail";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { CHAT_SCROLL_TO_INDEX_EVENT, prefersReducedMotion } from "@/components/ai/chat-scroll";

const MIN_WIDTH_REM = 40;
const RAIL_INSET_PX = 236;
const MIN_RAIL_PX = 64;
const MIN_PITCH_PX = 5;
const MAX_PITCH_PX = 10;
const END_PX = 4;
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

function atEnd(scroller: HTMLElement): boolean {
  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= END_PX;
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
  if (last >= 0) return atEnd(scroller) ? [last, last] : [first, last];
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
  const pitch = Math.min(MAX_PITCH_PX, Math.max(MIN_PITCH_PX, railHeight / strips.length));

  const jump = (index: number) => {
    scrollRef.current?.dispatchEvent(
      new CustomEvent(CHAT_SCROLL_TO_INDEX_EVENT, {
        detail: { index, behavior: prefersReducedMotion() ? "auto" : "smooth" },
      }),
    );
  };

  return (
    <div className="pointer-events-none absolute inset-y-0 left-0 z-20 flex w-12 items-center justify-center">
      <MarkRail
        label={t(($) => $.ai.minimap.ariaLabel)}
        edge="left"
        marks={strips.map((strip) => ({
          key: strip.index,
          label: t(($) => $.ai.minimap.jumpTo, { text: firstLine(strip.text) }),
        }))}
        current={current}
        rowHeight={pitch}
        width={(mark, lens) => FISHEYE_REM[Math.min(Math.abs(mark - (lens ?? current)), FISHEYE_REM.length - 1)]}
        preview={(mark) => {
          const title = firstLine(strips[mark].text);
          const body = replyAfter(messages, strips[mark].index);
          return title || body ? { title, body } : null;
        }}
        onSelect={(mark) => jump(strips[mark].index)}
        markClassName="w-8 pl-1"
        before={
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
        }
        after={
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
        }
      />
    </div>
  );
}
