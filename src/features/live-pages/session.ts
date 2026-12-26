import type { useFilesStore } from "@/store/files";
import type { FolderChangePayload } from "@/lib/external-file-changes";
import type { LiveDrawing, LiveFrame, LivePlace, LiveView } from "./frame";
import type { LiveEngineId, LiveStage } from "./store";
import type { LiveText } from "./text";

export type FilesState = ReturnType<typeof useFilesStore.getState>;

export interface LiveTarget {
  readonly projectId: string;
  readonly mainDoc: string;
  readonly offline: boolean;
  readonly engine: LiveEngineId;
  readonly variant: string | null;
  readonly key: string;
}

export interface LiveSourceSpot {
  readonly path: string;
  readonly line: number;
  readonly column?: number;
}

/** What a live document tells the pages on screen. Calls from a document that was replaced do nothing. */
export interface LiveHost {
  view: () => LiveView;
  /** Whether a page is held as drawn at this scale. */
  holds: (page: number, scale: number) => boolean;
  heldPages: () => number[];
  stage: (stage: LiveStage) => void;
  frame: (frame: LiveFrame, view: LiveView, partial: boolean) => void;
  busy: (busy: boolean) => void;
  textChanged: () => void;
  /** Drops what is drawn. */
  clear: () => void;
  /** The engine answers no more. */
  lost: (error: unknown) => void;
  /** The engine stopped to save power, and starts again with the next edit. */
  rested: () => void;
}

export interface LiveSession {
  filesChanged: (state: FilesState, previous: FilesState["files"]) => void;
  folderChanged: (change: FolderChangePayload) => Promise<void>;
  /** A PDF build of this project ended. */
  compiled: () => void;
  draw: (pages: readonly number[], scale: number) => Promise<readonly LiveDrawing[]>;
  /** A page takes long enough to draw that pages flying by are drawn smaller first. */
  readonly drawsSlowly: boolean;
  /** The reader points at the pages, searches them or opened the outline. */
  wantText: (wanted: boolean) => void;
  readonly text: LiveText | null;
  pageOf: (path: string, line: number, column: number | null) => Promise<LivePlace | null>;
  sourceOf: (page: number, x: number, y: number) => Promise<LiveSourceSpot | null>;
  stop: () => void;
}

export type StartLiveSession = (target: LiveTarget, host: LiveHost) => Promise<LiveSession>;
