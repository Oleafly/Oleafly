import type { LiveFrame, LiveView } from "../frame";
import type { LiveEngine } from "./backend";
import type { LiveSources } from "./sources";

export const TAIL_IDLE_MS = 200;
const TAIL_IDLE_LIMIT_MS = 1500;
export const PASS_IDLE_MS = 1200;
const PASS_IDLE_LIMIT_MS = 60_000;
/** Typing waits for a pass, so a slow one needs a pause that is long next to it. */
const PASS_COST_MARGIN = 5;
const MAX_PASSES = 4;
/** Reading the text holds the engine up, so it waits until typing has stopped. */
export const TEXT_IDLE_MS = 500;
/** A run this long is probably stuck, so the next edit ends it. */
export const STUCK_MS = 15_000;

export interface LiveSink {
  frame: (frame: LiveFrame, view: LiveView) => void;
  /** The engine answers no more. */
  lost: (error: unknown) => void;
  busy: (busy: boolean) => void;
}

/** The words on the pages, which take a run of their own. */
export interface TextReader {
  wanted: () => boolean;
  read: () => Promise<void>;
}

type Work = "compile" | "tail" | "text" | "pass";

/**
 * Keeps one request in flight. An edit is typeset at once for the pages in
 * view; the pages past them, and the full pass that settles numbers and
 * references, wait for a pause in typing. An edit interrupts the first of
 * these, which costs nothing. A pass runs to its end, because the engine
 * would have to typeset the document again from the top.
 */
export class LiveLoop {
  private running: Work | null = null;
  private startedAt = 0;
  private wanted = true;
  private tailPending = false;
  private passesLeft = MAX_PASSES;
  /** How long the whole document takes, as far as the last runs told. */
  private documentCost = 0;
  private passCost = 0;
  private settled = false;
  private cutShort = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** Every page has been typeset once. */
  private whole = false;

  constructor(
    private readonly engine: LiveEngine,
    private readonly sources: LiveSources,
    private readonly view: () => LiveView,
    private readonly sink: LiveSink,
    private readonly text: TextReader | null = null,
  ) {}

  /** The text or the pages in view changed. */
  changed(reach: "view" | "page" | "document"): void {
    if (reach === "document") this.passesLeft = MAX_PASSES;
    this.wanted = true;
    if (this.running === "tail" || this.stuck()) this.cancel();
    this.pump();
  }

  /** Files the document reads back changed, such as its bibliography. `soon` is for pages that wait for them. */
  settleAgain(soon = false): void {
    this.passesLeft = MAX_PASSES;
    if (soon) this.settled = false;
    this.pump();
  }

  /** A page has to be drawn. The pages past the view can wait for that, and a pass hasn't begun yet. */
  makeWay(): void {
    if (this.running === "tail" && this.whole) this.cancel();
    else if (!this.running && !this.wanted && this.timer !== null) this.pump();
  }

  /** Someone wants the text, or no longer does. */
  textAsked(): void {
    if (!this.running) this.pump();
  }

  get idle(): boolean {
    return !this.running && !this.wanted && !this.tailPending && this.passesLeft === 0;
  }

  stop(): void {
    this.stopped = true;
    this.clearTimer();
  }

  private stuck(): boolean {
    return this.running !== null && performance.now() - this.startedAt > STUCK_MS;
  }

  private cancel(): void {
    this.engine.cancel().catch(() => undefined);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private later(delay: number, work: () => void): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.running && !this.stopped) work();
    }, delay);
  }

  private pump(): void {
    if (this.stopped || this.running) return;
    this.clearTimer();
    if (this.wanted) {
      void this.run("compile", () => this.compile());
    } else if (this.tailPending) {
      const wait = Math.min(TAIL_IDLE_LIMIT_MS, Math.max(TAIL_IDLE_MS, this.documentCost / 2));
      this.later(wait, () => void this.run("tail", () => this.tail()));
    } else if (this.text?.wanted()) {
      const { text } = this;
      this.later(TEXT_IDLE_MS, () => void this.run("text", () => text.read()));
    } else if (this.passesLeft > 0) {
      this.later(this.passDelay(), () => void this.run("pass", () => this.pass()));
    }
  }

  /** A document that just opened settles its numbers right away. */
  private passDelay(): number {
    if (!this.settled) return PASS_IDLE_MS;
    return Math.min(PASS_IDLE_LIMIT_MS, Math.max(PASS_IDLE_MS, this.passCost * PASS_COST_MARGIN));
  }

  private async run(kind: Work, work: () => Promise<void>): Promise<void> {
    this.running = kind;
    this.startedAt = performance.now();
    if (kind === "compile" || kind === "pass") this.sink.busy(true);
    try {
      await work();
    } catch (error) {
      if (this.stopped) return;
      this.stop();
      this.sink.lost(error);
    } finally {
      this.running = null;
      if (!this.stopped) {
        this.sink.busy(this.wanted);
        this.pump();
      }
    }
  }

  private show(frame: LiveFrame, view: LiveView): void {
    this.tailPending = frame.tailPending;
    if (frame.published && !frame.tailPending) this.whole = true;
    if (!this.stopped) this.sink.frame(frame, view);
  }

  private async compile(): Promise<void> {
    this.wanted = false;
    const view = this.view();
    const update = this.sources.update();
    const texts = this.sources.snapshot();
    const started = performance.now();
    const frame = await this.engine.compile(update, view);
    this.sources.sent(update, texts);
    if (!frame.tailPending) this.documentCost = performance.now() - started;
    // A cancel meant for the run before can end this one, so it goes again once.
    const cutShort = !frame.published && frame.aborted === null;
    if (cutShort && !this.cutShort) this.wanted = true;
    this.cutShort = cutShort;
    this.show(frame, view);
  }

  private async tail(): Promise<void> {
    const view = this.view();
    const started = performance.now();
    const frame = await this.engine.finish();
    if (frame?.published && !frame.tailPending) this.documentCost = performance.now() - started;
    if (frame) this.show(frame, view);
    else this.tailPending = false;
  }

  private async pass(): Promise<void> {
    const view = this.view();
    const started = performance.now();
    const frame = await this.engine.pass();
    this.passCost = performance.now() - started;
    this.passesLeft = frame.rerun ? this.passesLeft - 1 : 0;
    this.settled ||= this.passesLeft === 0;
    this.show(frame, view);
  }
}
