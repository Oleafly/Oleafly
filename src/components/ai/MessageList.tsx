import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import type { ChatMessage } from "@/store/chats";
import type { ResearchChatActions } from "@/lib/chat-activity";
import { MessageItem, type MessageAction } from "@/components/ai/chat-parts";
import { createChatPathResolver, type ChatPathResolverInput } from "@/components/ai/chat-path-resolver";
import {
  attachConversationFollow,
  CHAT_SCROLL_TO_INDEX_EVENT,
  contentOffset,
  isLaidOut,
  JUMP_GAP_PX,
  onHoldChatAnchor,
  rememberReadingPosition,
  restoredPosition,
  setScrollTop,
} from "@/components/ai/chat-scroll";
import type { RenderedMessage } from "@/components/ai/message-list-types";
import { AttachmentGalleryContext, galleryImages } from "@/components/ai/attachment-gallery";
import type { ConversationFollow, FollowControl } from "@/components/ai/use-conversation-follow";
import { liveMessageFor, type LiveMessageStore } from "@/components/ai/live-message";
import { PathResolverProvider, usePathResolver } from "@/components/ui/path-resolver";

export type { RenderedMessage } from "@/components/ai/message-list-types";

const MIN_ESTIMATED_HEIGHT = 64;
const MAX_ESTIMATED_HEIGHT = 6_000;
const INITIAL_ROWS = 10;
const MIN_INITIAL_ROWS = 2;
const INITIAL_HEIGHT_PX = 2_400;
const OVERSCAN_PX = 800;
const ROW_GAP = 12;
const TOOL_ROW_HEIGHT = 37;
const HOLD_MS = 1_000;
const JUMP_MS = 1_500;

const USER_SCROLL_INPUTS = ["wheel", "touchmove", "keydown", "pointerdown"] as const;

const estimates = new WeakMap<ChatMessage, number>();

interface ChatJump {
  index: number;
  behavior?: ScrollBehavior;
  target: number;
  until: number;
}

interface RowLayout {
  readonly offsets: readonly number[];
  readonly top: number;
  readonly reflowed: boolean;
  readonly keepsPlace: boolean;
}

function anchorShift(layout: RowLayout, index: number, previous: number, height: number): number {
  if (!layout.keepsPlace) return 0;
  const rowTop = layout.offsets[index] ?? 0;
  if ((layout.offsets[index + 1] ?? 0) <= layout.top) return height - previous;
  if (layout.reflowed && rowTop < layout.top && previous > 0) return ((height - previous) * (layout.top - rowTop)) / previous;
  return 0;
}

function resizedRows(
  entries: readonly ResizeObserverEntry[],
  messages: readonly RenderedMessage[],
  heights: Map<string, number>,
  layout: RowLayout,
): { changed: boolean; anchorDelta: number } {
  let changed = false;
  let anchorDelta = 0;
  for (const entry of entries) {
    const row = entry.target as HTMLElement;
    const key = row.dataset.messageKey;
    const index = Number(row.dataset.mmIndex);
    if (!key || !Number.isInteger(index)) continue;
    const height = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
    const message = messages[index];
    if (!message) continue;
    const previous = heights.get(key) ?? estimateMessageHeight(message.msg);
    if (Math.abs(previous - height) < 1) continue;
    heights.set(key, height);
    changed = true;
    anchorDelta += anchorShift(layout, index, previous, height);
  }
  return { changed, anchorDelta };
}

function settleScroll(
  element: HTMLElement,
  held: { readonly anchor: HTMLElement; readonly top: number } | null,
  jump: ChatJump | null,
  move: { readonly anchorDelta: number; readonly pinned: boolean; readonly jumpTo: (index: number) => number },
): void {
  if (held) {
    const drift = held.anchor.getBoundingClientRect().top - held.top;
    if (drift) element.scrollTop += drift;
    return;
  }
  if (jump) {
    const target = move.jumpTo(jump.index);
    if (Math.abs(target - jump.target) >= 1) {
      jump.target = target;
      setScrollTop(element, target, jump.behavior);
    }
    return;
  }
  if (move.anchorDelta) element.scrollTop += move.anchorDelta;
  if (move.pinned) setScrollTop(element, element.scrollHeight);
}

function jumpTarget(
  scroller: HTMLElement,
  list: HTMLElement | null,
  offsets: readonly number[],
  index: number,
): number {
  const listTop = list ? contentOffset(list, scroller) : 0;
  const top = Math.max(0, listTop + (offsets[index] ?? 0) - JUMP_GAP_PX);
  const max = scroller.scrollHeight - scroller.clientHeight;
  return max > 0 ? Math.min(top, max) : top;
}

export function estimateMessageHeight(msg: ChatMessage): number {
  const cached = estimates.get(msg);
  if (cached !== undefined) return cached;
  const estimate = computeMessageHeight(msg);
  estimates.set(msg, estimate);
  return estimate;
}

function computeMessageHeight(msg: ChatMessage): number {
  const reasoningChars = (msg.reasoningBlocks ?? []).reduce(
    (sum, block) => sum + block.text.length,
    msg.reasoning?.length ?? 0,
  );
  if (!msg.content && reasoningChars === 0 && msg.toolCalls?.length && !msg.notices?.length && !msg.turnChanges) {
    return TOOL_ROW_HEIGHT;
  }
  const contentLines = msg.content.split("\n").length + msg.content.length / 90;
  const reasoningLines = reasoningChars / 120;
  const tools = (msg.toolCalls?.length ?? 0) * 48;
  const estimate = 48 + (contentLines + reasoningLines) * 20 + tools;
  return Math.round(Math.min(MAX_ESTIMATED_HEIGHT, Math.max(MIN_ESTIMATED_HEIGHT, estimate)));
}

export function initialMountIndex(messages: readonly RenderedMessage[]): number {
  const floor = Math.max(0, messages.length - INITIAL_ROWS);
  let height = 0;
  for (let index = messages.length - 1; index > floor; index--) {
    height += estimateMessageHeight(messages[index].msg) + ROW_GAP;
    if (height >= INITIAL_HEIGHT_PX && messages.length - index >= MIN_INITIAL_ROWS) return index;
  }
  return floor;
}

export function nextMountIndex(messages: readonly RenderedMessage[], from: number): number {
  return Math.max(0, Math.min(from, messages.length) - INITIAL_ROWS);
}

export function messageOffsets(
  messages: readonly RenderedMessage[],
  measured: ReadonlyMap<string, number>,
): number[] {
  const offsets = new Array<number>(messages.length + 1);
  offsets[0] = 0;
  for (let index = 0; index < messages.length; index++) {
    const height = measured.get(messages[index].key) ?? estimateMessageHeight(messages[index].msg);
    offsets[index + 1] = offsets[index] + height + (index + 1 < messages.length ? ROW_GAP : 0);
  }
  return offsets;
}

function indexAtOffset(offsets: readonly number[], value: number): number {
  let low = 0;
  let high = Math.max(0, offsets.length - 2);
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle + 1] <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function visibleRange(
  offsets: readonly number[],
  scrollTop: number,
  viewportHeight: number,
  overscan = OVERSCAN_PX,
): { start: number; end: number; visible: number } {
  const count = Math.max(0, offsets.length - 1);
  if (count === 0) return { start: 0, end: 0, visible: 0 };
  const visible = indexAtOffset(offsets, Math.max(0, scrollTop));
  const start = indexAtOffset(offsets, Math.max(0, scrollTop - overscan));
  const last = indexAtOffset(offsets, Math.max(0, scrollTop + viewportHeight + overscan));
  return { start, end: Math.min(count, last + 1), visible };
}

function restoredIndex(
  messages: readonly RenderedMessage[],
  control: FollowControl | null,
  chatId: string | null,
): { index: number; offset: number } | null {
  const position = control ? restoredPosition(chatId) : null;
  if (!position) return null;
  const index = messages.findIndex((entry) => entry.key === position.key);
  return index < 0 ? null : { index, offset: position.offset };
}

function firstWindow(
  messages: readonly RenderedMessage[],
  control: FollowControl | null,
  chatId: string | null,
): { start: number; end: number } {
  const restored = restoredIndex(messages, control, chatId);
  if (!restored) return { start: initialMountIndex(messages), end: messages.length };
  const offsets = messageOffsets(messages, new Map());
  const range = visibleRange(offsets, offsets[restored.index] + restored.offset, INITIAL_HEIGHT_PX);
  return { start: range.start, end: range.end };
}

const noSubscription = () => () => {};

const MessageRow = memo(function MessageRow({
  entry,
  isLast,
  chatId,
  actions,
  renderExtras,
  live,
  onMessageAction,
  assistantName,
}: Readonly<{
  entry: RenderedMessage;
  isLast: boolean;
  chatId: string | null;
  actions?: ResearchChatActions;
  renderExtras?: (entry: RenderedMessage) => ReactNode;
  live?: LiveMessageStore;
  onMessageAction?: (action: MessageAction, messageId: string) => void;
  assistantName?: string;
}>) {
  const current = () => liveMessageFor(entry.msg, live?.get() ?? null);
  const msg = useSyncExternalStore(live?.subscribe ?? noSubscription, current, current);
  const shown = msg === entry.msg ? entry : { ...entry, msg };
  return (
    <div
      data-chat-message-row
      data-message-key={entry.key}
      data-message-role={msg.role}
      data-mm-index={entry.index}
      className="min-w-0"
      style={{ marginBottom: isLast ? 0 : ROW_GAP }}
    >
      <MessageItem
        msg={msg}
        live={entry.live}
        activity={entry.activity}
        approvalWaiting={entry.approvalWaiting}
        approvalWaitingId={entry.approvalWaitingId}
        turn={entry.turn}
        todos={entry.todos}
        latest={entry.isLatestAssistant}
        assistantName={assistantName}
        actions={actions}
        expansionScope={`${chatId ?? "chat"}:${entry.key}`}
        regenerateKind={entry.actions?.regenerate}
        editable={entry.actions?.editable}
        onMessageAction={onMessageAction}
      />
      {renderExtras?.(shown)}
    </div>
  );
});

export function MessageList({
  messages,
  chatId,
  scrollRef,
  nearBottomRef,
  follow,
  assistantName,
  paths,
  renderExtras,
  actions,
  live,
  onMessageAction,
}: Readonly<{
  messages: readonly RenderedMessage[];
  chatId: string | null;
  scrollRef: RefObject<HTMLDivElement | null>;
  nearBottomRef?: MutableRefObject<boolean>;
  follow?: ConversationFollow;
  assistantName?: string;
  paths?: ChatPathResolverInput;
  renderExtras?: (entry: RenderedMessage) => ReactNode;
  actions?: ResearchChatActions;
  live?: LiveMessageStore;
  onMessageAction?: (action: MessageAction, messageId: string) => void;
}>) {
  const control = follow?.control ?? null;
  const controlRef = useRef(control);
  controlRef.current = control;
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const listRef = useRef<HTMLDivElement>(null);
  const heldRef = useRef<{ anchor: HTMLElement; top: number; at: number } | null>(null);
  const jumpRef = useRef<ChatJump | null>(null);
  const widthRef = useRef(0);
  const heightsRef = useRef(new Map<string, number>());
  const heightsVersionRef = useRef(0);
  const [windowState, setWindowState] = useState(() => ({
    chatId,
    count: messages.length,
    ...firstWindow(messages, control, chatId),
  }));
  let windowRange = windowState;
  if (windowState.chatId !== chatId) {
    windowRange = { chatId, count: messages.length, ...firstWindow(messages, control, chatId) };
    setWindowState(windowRange);
  } else if (windowState.count !== messages.length) {
    const atEnd = windowState.end >= windowState.count && messages.length > windowState.count;
    windowRange = { ...windowState, count: messages.length, end: atEnd ? messages.length : windowState.end };
    setWindowState(windowRange);
  }
  const windowRef = useRef(windowRange);
  windowRef.current = windowRange;
  const setWindowRange = useCallback((next: { start: number; end: number }) => {
    if (windowRef.current.start === next.start && windowRef.current.end === next.end) return;
    windowRef.current = { ...windowRef.current, ...next };
    setWindowState((current) =>
      current.start === next.start && current.end === next.end ? current : { ...current, ...next },
    );
  }, []);
  const previousChatRef = useRef<string | null | undefined>(undefined);
  const previousCountRef = useRef(messages.length);
  const visibleIndexRef = useRef<number | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const offsetsCacheRef = useRef<{
    messages: readonly RenderedMessage[];
    version: number;
    offsets: number[];
  } | null>(null);
  const currentOffsets = useCallback(() => {
    const cached = offsetsCacheRef.current;
    const version = heightsVersionRef.current;
    if (cached && cached.messages === messagesRef.current && cached.version === version) {
      return cached.offsets;
    }
    const offsets = messageOffsets(messagesRef.current, heightsRef.current);
    offsetsCacheRef.current = { messages: messagesRef.current, version, offsets };
    return offsets;
  }, []);
  const offsets = currentOffsets();
  const tree = paths?.tree;
  const projectRoot = paths?.projectRoot ?? null;
  const openFile = paths?.openFile;
  const revealFolder = paths?.revealFolder;
  const outerResolver = usePathResolver();
  const images = useMemo(() => galleryImages(messages.map((entry) => entry.msg.attachments)), [messages]);
  const ownResolver = useMemo(
    () => (tree ? createChatPathResolver({ tree, projectRoot, openFile, revealFolder }) : null),
    [tree, projectRoot, openFile, revealFolder],
  );

  const updateWindow = useCallback((urgent = false) => {
    const element = scrollRef.current;
    if (!element || !isLaidOut(element)) return;
    const offsetsNow = currentOffsets();
    const next = visibleRange(offsetsNow, element.scrollTop, element.clientHeight);
    element.dataset.chatVisibleIndex = String(next.visible);
    const reading = messagesRef.current[next.visible];
    if (reading && controlRef.current) {
      rememberReadingPosition(chatIdRef.current, reading.key, element.scrollTop - (offsetsNow[next.visible] ?? 0));
    }
    if (visibleIndexRef.current !== next.visible) {
      visibleIndexRef.current = next.visible;
      element.dispatchEvent(new CustomEvent("oleafly:chat-visible-index", { detail: next.visible }));
    }
    const apply = () => setWindowRange({ start: next.start, end: next.end });
    if (!urgent) {
      apply();
      return;
    }
    const shown = visibleRange(offsetsNow, element.scrollTop, element.clientHeight, 0);
    const mounted = windowRef.current;
    if (mounted.start <= shown.start && mounted.end >= shown.end) apply();
    else flushSync(apply);
  }, [currentOffsets, scrollRef, setWindowRange]);

  const count = messages.length;
  useEffect(() => {
    if (control) return;
    const element = scrollRef.current;
    if (!element) return;
    const pinned = () => nearBottomRef?.current ?? false;
    const switched = previousChatRef.current !== chatId;
    const appended = previousCountRef.current < count;
    previousChatRef.current = chatId;
    previousCountRef.current = count;
    if (switched) {
      heightsRef.current = new Map();
      heightsVersionRef.current += 1;
      visibleIndexRef.current = null;
      requestAnimationFrame(() => {
        if (pinned() && element.scrollHeight <= 0) {
          element.dataset.chatVisibleIndex = String(Math.max(0, count - 1));
          return;
        }
        if (pinned()) setScrollTop(element, element.scrollHeight);
        updateWindow();
      });
      return;
    }
    if (appended && pinned()) {
      requestAnimationFrame(() => {
        setScrollTop(element, element.scrollHeight);
        updateWindow();
      });
      return;
    }
    updateWindow();
  }, [chatId, control, count, nearBottomRef, scrollRef, updateWindow]);

  const placeFollowedThread = useCallback(() => {
    void count;
    const element = scrollRef.current;
    if (!control || !element) return;
    const switched = previousChatRef.current !== chatId;
    const grew = previousCountRef.current < messagesRef.current.length;
    previousChatRef.current = chatId;
    previousCountRef.current = messagesRef.current.length;
    if (!switched) {
      if (grew && control.mode === "following" && windowRef.current.end < messagesRef.current.length) {
        setScrollTop(element, element.scrollHeight);
      }
      updateWindow();
      return;
    }
    heightsRef.current = new Map();
    heightsVersionRef.current += 1;
    visibleIndexRef.current = null;
    const restored = restoredIndex(messagesRef.current, control, chatId);
    if (restored) setScrollTop(element, (currentOffsets()[restored.index] ?? 0) + restored.offset);
    else setScrollTop(element, element.scrollHeight);
    control.update(restored ? "released" : "following", !restored);
    updateWindow();
  }, [chatId, control, count, currentOffsets, scrollRef, updateWindow]);
  useLayoutEffect(placeFollowedThread, [placeFollowedThread]);
  useEffect(placeFollowedThread, [placeFollowedThread]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!control || !element) return;
    return attachConversationFollow(element, control, () => chatIdRef.current);
  }, [control, scrollRef]);

  useEffect(
    () =>
      onHoldChatAnchor((anchor) => {
        const element = scrollRef.current;
        if (!element?.contains(anchor)) return;
        const engine = controlRef.current?.engine;
        if (engine && !engine.holdAnchor(anchor)) return;
        heldRef.current = { anchor, top: anchor.getBoundingClientRect().top, at: performance.now() };
      }),
    [scrollRef],
  );

  const observedWindow = `${windowRange.start}:${windowRange.end}:${count}`;
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    element.style.overflowAnchor = "none";
    const onScroll = () => {
      const jump = jumpRef.current;
      if (jump && Math.abs(element.scrollTop - jump.target) < 1) jumpRef.current = null;
      updateWindow(true);
    };
    const scrollToIndex = (event: Event) => {
      const detail = (event as CustomEvent<{ index?: number; behavior?: ScrollBehavior }>).detail;
      const index = Math.max(0, Math.min(messagesRef.current.length - 1, detail?.index ?? 0));
      const offsetsNow = currentOffsets();
      const next = visibleRange(offsetsNow, offsetsNow[index] ?? 0, element.clientHeight);
      setWindowRange({ start: next.start, end: next.end });
      const target = jumpTarget(element, listRef.current, offsetsNow, index);
      jumpRef.current = { index, behavior: detail?.behavior, target, until: performance.now() + JUMP_MS };
      setScrollTop(element, target, detail?.behavior);
      element.dataset.chatVisibleIndex = String(index);
    };
    const cancelJump = () => {
      jumpRef.current = null;
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    element.addEventListener(CHAT_SCROLL_TO_INDEX_EVENT, scrollToIndex);
    for (const input of USER_SCROLL_INPUTS) element.addEventListener(input, cancelJump, { passive: true });
    return () => {
      element.removeEventListener("scroll", onScroll);
      element.removeEventListener(CHAT_SCROLL_TO_INDEX_EVENT, scrollToIndex);
      for (const input of USER_SCROLL_INPUTS) element.removeEventListener(input, cancelJump);
    };
  }, [currentOffsets, scrollRef, setWindowRange, updateWindow]);

  useEffect(() => {
    void observedWindow;
    if (typeof ResizeObserver === "undefined") return;
    const element = scrollRef.current;
    if (!element) return;
    let frame = 0;
    if (isLaidOut(element)) widthRef.current = element.clientWidth;
    const takeHeld = () => {
      const held = heldRef.current;
      heldRef.current = null;
      return held?.anchor.isConnected && performance.now() - held.at < HOLD_MS ? held : null;
    };
    const activeJump = () => {
      const jump = jumpRef.current;
      const mode = controlRef.current?.mode;
      if (jump && performance.now() < jump.until && (mode === undefined || mode === "released")) return jump;
      jumpRef.current = null;
      return null;
    };
    const observer = new ResizeObserver((entries) => {
      if (!isLaidOut(element)) return;
      const offsets = currentOffsets();
      const top = element.scrollTop;
      const width = element.clientWidth;
      const reflowed = widthRef.current > 0 && width !== widthRef.current;
      widthRef.current = width;
      const followControl = controlRef.current;
      const pinned = !followControl && (nearBottomRef?.current ?? false);
      const jump = activeJump();
      const keepsPlace = !jump && (followControl ? followControl.mode === "released" : !pinned);
      const { changed, anchorDelta } = resizedRows(entries, messagesRef.current, heightsRef.current, {
        offsets,
        top,
        reflowed,
        keepsPlace,
      });
      if (!changed) return;
      heightsVersionRef.current += 1;
      settleScroll(element, takeHeld(), jump, {
        anchorDelta,
        pinned,
        jumpTo: (index) => jumpTarget(element, listRef.current, currentOffsets(), index),
      });
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => updateWindow());
    });
    const rows = element.querySelectorAll<HTMLElement>("[data-chat-message-row]");
    rows.forEach((row) => {
      observer.observe(row);
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [currentOffsets, scrollRef, nearBottomRef, observedWindow, updateWindow]);

  const start = Math.max(0, Math.min(windowRange.start, count));
  const end = Math.max(start, Math.min(windowRange.end, count));
  const top = offsets[start] ?? 0;
  const total = offsets[count] ?? 0;
  const bottom = Math.max(0, total - (offsets[end] ?? total));

  return (
    <PathResolverProvider resolver={ownResolver ?? outerResolver}>
      <AttachmentGalleryContext.Provider value={images}>
      <div ref={listRef} data-testid="message-window" className="min-w-0">
        {top > 0 && <div data-message-spacer="top" aria-hidden style={{ height: top }} />}
        {messages.slice(start, end).map((entry) => (
          <MessageRow
            key={entry.key}
            entry={entry}
            isLast={entry.index === count - 1}
            chatId={chatId}
            actions={actions}
            renderExtras={renderExtras}
            live={live}
            onMessageAction={onMessageAction}
            assistantName={assistantName}
          />
        ))}
        {bottom > 0 && <div data-message-spacer="bottom" aria-hidden style={{ height: bottom }} />}
      </div>
      </AttachmentGalleryContext.Provider>
    </PathResolverProvider>
  );
}
