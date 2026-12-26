import { create } from "zustand";
import type { LivePageInfo, LiveProblem } from "./frame";

export type LivePagesStatus = "off" | "starting" | "ready" | "failed";

export type LiveEngineId = "latex" | "typst";

/** The live engine for a project's compiler. */
export function liveEngineOf(engine: string): LiveEngineId | null {
  return engine === "latex" || engine === "typst" ? engine : null;
}

/** How far a document that opens on the live pages has got. */
export type LiveStage = "engine" | "files" | "pages" | "drawing";

export interface LivePagesState {
  /** The live pages are on screen, so they follow the editor. */
  readonly shown: boolean;
  readonly projectId: string | null;
  readonly engine: LiveEngineId | null;
  readonly status: LivePagesStatus;
  readonly stage: LiveStage;
  readonly busy: boolean;
  readonly error: string | null;
  /** The last run gave up, so the pages shown are older than the text. */
  readonly gaveUp: boolean;
  /** The first run has only shown the first pages, and goes on with the rest. */
  readonly partial: boolean;
  /** A page has been drawn since the document opened. */
  readonly drawn: boolean;
  readonly pages: readonly LivePageInfo[];
  readonly problems: readonly LiveProblem[];
  /** Goes up when the text of a page may be read, or read again. */
  readonly textVersion: number;
}

export const LIVE_PAGES_OFF: LivePagesState = {
  shown: false,
  projectId: null,
  engine: null,
  status: "off",
  stage: "engine",
  busy: false,
  error: null,
  gaveUp: false,
  partial: false,
  drawn: false,
  pages: [],
  problems: [],
  textVersion: 0,
};

export const useLivePagesStore = create<LivePagesState>(() => LIVE_PAGES_OFF);

/** The live pages are what the reader looks at, so the PDF can wait. */
export function livePagesInFront({ shown, status }: Pick<LivePagesState, "shown" | "status">): boolean {
  return shown && status !== "failed";
}
