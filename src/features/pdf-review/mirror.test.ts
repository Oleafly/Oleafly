// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Listener {
  label: string;
  event: string;
  handler: (event: { payload: unknown }) => void;
}

const bus = vi.hoisted(() => {
  const state = {
    label: "main",
    listeners: [] as Listener[],
    sent: [] as { target: string; event: string; payload: Record<string, unknown> }[],
  };
  return {
    state,
    listen: async (event: string, handler: Listener["handler"], options?: { target?: { label?: string } }) => {
      const entry = { label: options?.target?.label ?? "*", event, handler };
      state.listeners.push(entry);
      return () => {
        const index = state.listeners.indexOf(entry);
        if (index >= 0) state.listeners.splice(index, 1);
      };
    },
    emitTo: async (target: string, event: string, payload: Record<string, unknown>) => {
      const copy = JSON.parse(JSON.stringify(payload));
      state.sent.push({ target, event, payload: copy });
      for (const entry of [...state.listeners]) {
        if (entry.event === event && (entry.label === target || entry.label === "*")) setTimeout(() => entry.handler({ payload: copy }), 0);
      }
    },
  };
});
const ipc = vi.hoisted(() => ({
  decisions: {} as Record<string, { decision: string; at: number }>,
  pdfReviewDecide: vi.fn(),
  pdfReviewDecisions: vi.fn(),
  pdfReviewReadStored: vi.fn(async () => new Uint8Array([7])),
  pdfReviewReadBefore: vi.fn(async () => new Uint8Array([8])),
  pdfReviewKeepBefore: vi.fn(),
  pdfReviewBuild: vi.fn(),
  pdfReviewForward: vi.fn(),
  pdfReviewStored: vi.fn(),
  synctexForwardLines: vi.fn(),
}));
const outside = vi.hoisted(() => ({
  applyTask: vi.fn(async () => ({})),
  sendFeedback: vi.fn(async () => ({ value: true, notices: [{ tone: "success", key: "feedbackSent" }] })),
  opened: vi.fn(),
  annotations: {
    projectId: "p",
    loaded: true,
    items: [] as unknown[],
    error: null as string | null,
    load: vi.fn(async () => {}),
    add: vi.fn(async () => ({ id: "n1" })),
    update: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    setActive: vi.fn(),
  },
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: bus.state.label }) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: bus.listen, emitTo: bus.emitTo, emit: vi.fn() }));
vi.mock("@/lib/pdf-review", () => ipc);
vi.mock("@/lib/agent-turns", () => ({}));
vi.mock("@/lib/research-tasks", () => ({}));
vi.mock("@/lib/compile-preview", () => ({ recompileWithPreview: vi.fn() }));
vi.mock("@/lib/tex-root", () => ({ resolveEffectiveMainDoc: () => ({ mainDoc: "main.tex" }) }));
vi.mock("@/store/compile", () => ({
  compileIsBusy: () => false,
  isCompileCheckpointApplicable: () => false,
  isCompileCheckpointCurrent: () => true,
  useCompileStore: { getState: () => ({ pdfBytes: null, lastCompileCheckpoint: null }), subscribe: () => () => {} },
}));
vi.mock("@/store/files", () => ({
  useFilesStore: {
    getState: () => ({ projectId: "p", tree: [], engineLoaded: true, engine: { id: "latex", capabilities: { supports_synctex: false } } }),
  },
}));
vi.mock("@/store/research-tasks", () => ({ useResearchTasksStore: { getState: () => ({ applyTask: outside.applyTask }) } }));
vi.mock("@/store/pdf-annotations", () => ({ usePdfAnnotationsStore: { getState: () => outside.annotations } }));
vi.mock("./feedback", () => ({ sendFeedback: outside.sendFeedback }));
vi.mock("./open", () => ({ openPdfReview: outside.opened }));
vi.mock("@/components/editor/diff/changes/conversation-turns", () => ({
  useConversationTurns: () => [],
  watchConversationTurns: () => ({ turns: () => [], stop: () => {} }),
}));
vi.mock("@oleafly/preview/pdfStandalone", () => ({
  openStandalonePdf: async () => ({ numPages: 1, destroy: vi.fn(), pageText: async () => null }),
}));

import { usePreviewDetachedStore } from "@/store/preview-detached";
import { PREVIEW_PROTOCOL } from "@/lib/preview-protocol";
import { startReviewBridge } from "./bridge";
import { mirrorReviewPort, startReviewMirror, useReviewMirror } from "./mirror";
import type { ReviewChange, ReviewFile } from "./model";
import type { ReviewPort } from "./port";
import { type ReviewSession, usePdfReviewStore } from "./store";
import { storeReviewPort } from "./store-port";
import { REVIEW_SESSION_EVENT, type ReviewWire, sessionBody, sessionCore } from "./wire";

function change(key: string, number: number): ReviewChange {
  return {
    key,
    number,
    fileKey: "main.tex",
    fileIndex: 0,
    path: "main.tex",
    unitIds: [key],
    whole: null,
    afterLines: [number, number],
    beforeLines: [number, number],
    afterBoxes: [{ page: 1, x: 10, y: number * 20, width: 100, height: 12 }],
    beforeBoxes: [],
    afterWords: [],
    beforeWords: [],
    removedAt: [],
    addedText: "new",
    removedText: "old",
    beforeSource: "old",
    afterSource: "new",
    state: "applied",
    noWordDifference: false,
    page: 1,
    y: number * 20,
  };
}

const FILE: ReviewFile = {
  key: "main.tex",
  index: 0,
  path: "main.tex",
  change: "modified",
  units: ["a", "b", "c"].map((id) => ({ id }) as never),
  before: "old\nold\nold\n",
  after: "new\nnew\nnew\n",
  state: "applied",
  added: 3,
  removed: 3,
};

function session(overrides: Partial<ReviewSession> = {}): ReviewSession {
  return {
    id: 41,
    target: { kind: "task", projectId: "p", taskId: "t", generation: 1 },
    phase: "ready",
    failure: null,
    beforeMissing: false,
    buildLog: "",
    files: [FILE],
    changes: [change("a", 1), change("b", 2), change("c", 3)],
    elsewhere: [],
    elsewhereState: "idle",
    activeKey: "a",
    view: "preview",
    split: true,
    showOriginal: false,
    decisions: {},
    history: [],
    pending: null,
    mainDocument: "main.tex",
    mappedBuild: "review:t:1",
    afterDocument: { bytes: new Uint8Array([7]), identity: "review:t:1" },
    sourceOnly: false,
    extraPaths: [],
    updating: false,
    updateFailed: false,
    ...overrides,
  };
}

const store = () => usePdfReviewStore.getState().session;
const stops: (() => void)[] = [];

function startBoth() {
  bus.state.label = "main";
  stops.push(startReviewBridge());
  bus.state.label = "preview";
  stops.push(startReviewMirror("p"));
}

beforeEach(() => {
  window.history.replaceState({}, "", "/?view=preview&project=p&owner=main");
  bus.state.sent.length = 0;
  ipc.decisions = {};
  ipc.pdfReviewDecide.mockImplementation(async (_project: string, _review: unknown, changes: { id: string; decision: string | null }[]) => {
    for (const entry of changes) {
      if (entry.decision) ipc.decisions[entry.id] = { decision: entry.decision, at: 1 };
      else delete ipc.decisions[entry.id];
    }
    return { version: 1, decisions: { ...ipc.decisions } };
  });
  outside.applyTask.mockClear();
  outside.annotations.add.mockClear();
  usePreviewDetachedStore.setState({ projectId: "p" });
  usePdfReviewStore.setState({ session: session() });
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  usePdfReviewStore.setState({ session: null });
});

const PORTS: [string, () => ReviewPort][] = [
  ["store", () => storeReviewPort],
  ["mirror", () => mirrorReviewPort],
];

describe.each(PORTS)("the %s review port", (_name, port) => {
  beforeEach(async () => {
    startBoth();
    await vi.waitFor(() => expect(useReviewMirror.getState().session?.id).toBe(41));
  });

  it("picks, steps, switches the view and the original, with main's review following", async () => {
    port().setActive("b");
    expect(port().session()?.activeKey).toBe("b");
    await vi.waitFor(() => expect(store()?.activeKey).toBe("b"));
    port().step(1);
    await vi.waitFor(() => expect(store()?.activeKey).toBe("c"));
    port().setView("diff");
    await vi.waitFor(() => expect(store()).toMatchObject({ view: "diff", split: false }));
    port().toggleOriginal();
    await vi.waitFor(() => expect(store()?.showOriginal).toBe(true));
    await vi.waitFor(() =>
      expect(port().session()).toMatchObject({ activeKey: "c", view: "diff", split: false, showOriginal: true }),
    );
  });

  it("decides, decides every change and takes back through main, and sees the result when the answer comes", async () => {
    expect(await port().decide("a", "accept")).toEqual({ value: true, notices: [] });
    expect(store()?.decisions).toEqual({ a: "accept" });
    expect(port().session()?.decisions).toEqual({ a: "accept" });
    expect(await port().decideAll("revert")).toEqual({ value: 3, notices: [] });
    expect(port().session()?.decisions).toEqual({ a: "revert", b: "revert", c: "revert" });
    expect((await port().undo()).value).toBe(true);
    expect(port().session()?.history).toHaveLength(store()?.history.length ?? -1);
  });

  it("comments, sends feedback and applies through main, and the review ends in both windows", async () => {
    await port().comment("a", "Too strong");
    expect(outside.annotations.add).toHaveBeenCalledWith(expect.objectContaining({ comment: "Too strong", origin: "review" }));
    await vi.waitFor(() => expect(port().session()?.history.at(-1)).toMatchObject({ next: "comment", annotationId: "n1" }));
    expect(await port().sendFeedback()).toEqual({ value: true, notices: [{ tone: "success", key: "feedbackSent" }] });
    expect(await port().apply()).toEqual({ value: true, notices: [{ tone: "success", key: "applied" }] });
    expect(outside.applyTask).toHaveBeenCalledWith("t", ["main.tex"], {});
    expect(store()).toBeNull();
    await vi.waitFor(() => expect(port().session()).toBeNull());
  });

  it("ends the review through main", async () => {
    port().close();
    await vi.waitFor(() => expect(store()).toBeNull());
    await vi.waitFor(() => expect(port().session()).toBeNull());
  });
});

describe("the mirror on its own", () => {
  let deliver: (payload: Partial<ReviewWire>) => void = () => {};

  beforeEach(async () => {
    bus.state.label = "preview";
    stops.push(startReviewMirror("p"));
    await vi.waitFor(() => expect(bus.state.listeners.some((entry) => entry.event === REVIEW_SESSION_EVENT)).toBe(true));
    const listener = bus.state.listeners.find((entry) => entry.event === REVIEW_SESSION_EVENT);
    deliver = (payload) => listener?.handler({ payload: JSON.parse(JSON.stringify({ v: PREVIEW_PROTOCOL, projectId: "p", turnRevision: 0, ...payload })) });
  });

  function wire(seq: number, current: ReviewSession, extra: Partial<ReviewWire> = {}): Partial<ReviewWire> {
    return { epoch: "e1", seq, sessionId: current.id, structure: 1, ack: 0, core: sessionCore(current, null), body: sessionBody(current, []), ...extra };
  }

  it("keeps a pick until main acknowledges it, drops older payloads and starts over for a reloaded main window", () => {
    const current = session();
    deliver(wire(1, current));
    expect(useReviewMirror.getState().session?.activeKey).toBe("a");
    mirrorReviewPort.setActive("c");
    const sent = bus.state.sent.filter((entry) => entry.payload.action === "review:set-active").at(-1);
    const local = Number(sent?.payload.local);
    expect(sent?.payload).toMatchObject({ key: "c", sessionId: 41 });
    deliver(wire(2, current, { ack: local - 1, body: undefined }));
    expect(useReviewMirror.getState().session?.activeKey).toBe("c");
    deliver(wire(3, session({ activeKey: "b" }), { ack: local, body: undefined }));
    expect(useReviewMirror.getState().session?.activeKey).toBe("b");
    deliver(wire(2, session({ activeKey: "a" }), { ack: local, body: undefined }));
    expect(useReviewMirror.getState().session?.activeKey).toBe("b");
    deliver(wire(1, session({ id: 77 }), { epoch: "e2" }));
    expect(useReviewMirror.getState().session?.id).toBe(77);
    deliver({ epoch: "e2", seq: 2, sessionId: null, structure: 0, ack: 0, core: null });
    expect(useReviewMirror.getState().session).toBeNull();
  });

  it("asks main for the changes when a payload arrives without them", () => {
    const current = session();
    deliver(wire(1, current, { structure: 4, body: undefined }));
    expect(useReviewMirror.getState().session).toBeNull();
    expect(bus.state.sent.some((entry) => entry.payload.action === "review:sync" && entry.payload.sessionId === 41)).toBe(true);
    deliver(wire(2, current, { structure: 4 }));
    expect(useReviewMirror.getState().session?.changes).toHaveLength(3);
  });

  it("reads the earlier PDF main kept and the task's own PDF for itself", async () => {
    const current = session();
    deliver(wire(1, current, { core: sessionCore(current, "kept") }));
    await vi.waitFor(() => expect(useReviewMirror.getState().before).not.toBeNull());
    expect(ipc.pdfReviewReadBefore).toHaveBeenCalledWith("p", { kind: "task", taskId: "t", generation: 1 });
    await vi.waitFor(() => expect(useReviewMirror.getState().session?.afterDocument?.identity).toBe("review:t:1"));
    expect(Array.from(useReviewMirror.getState().session?.afterDocument?.bytes ?? [])).toEqual([7]);
  });

  it("settles a decision only once the publish it caused has arrived", async () => {
    const current = session();
    deliver(wire(1, current));
    let settled = false;
    const deciding = mirrorReviewPort.decide("a", "accept").then((result) => {
      settled = true;
      return result;
    });
    await vi.waitFor(() => expect(bus.state.sent.some((entry) => entry.payload.action === "review:decide")).toBe(true));
    const asked = bus.state.sent.find((entry) => entry.payload.action === "review:decide");
    const reply = bus.state.listeners.find((entry) => entry.event === "preview:reply");
    reply?.handler({ payload: { id: asked?.payload.id, ok: true, value: { value: true, notices: [] }, after: 5 } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    deliver(wire(5, session({ decisions: { a: "accept" } }), { body: undefined }));
    expect(await deciding).toEqual({ value: true, notices: [] });
    expect(useReviewMirror.getState().session?.decisions).toEqual({ a: "accept" });
  });
});
