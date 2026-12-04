// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import type { NoteLiveEditor, NotePeerCaret } from "@/lib/collab-live-bridge";
import { useCollabLiveStore } from "../live/live-store";
import { RemoteDocumentSession } from "../live/remote-session";
import { FakeChannel } from "../live/tests/fake-channel";
import { bindNoteLive } from "./note-live-port";

const TEXT = "First line\nsecond line\n";
const LINE_TWO = TEXT.indexOf("second");

function fakeEditor(blockAt: (offset: number) => number = () => 0) {
  return {
    serialize: () => TEXT,
    show: vi.fn(),
    composing: () => false,
    selectionOffsets: () => ({ head: 0, anchor: 0 }),
    blockAt,
    setPeerMarks: vi.fn(),
    setPeerCarets: vi.fn<(carets: readonly NotePeerCaret[], replace?: ReadonlySet<string>) => void>(),
    revealBlock: vi.fn(),
    onCaret: () => () => undefined,
    batch: (run: () => void) => run(),
  } satisfies NoteLiveEditor;
}

const handles: { end(): void }[] = [];

beforeAll(async () => {
  await loadNamespace("notes");
});

afterEach(() => {
  for (const handle of handles.splice(0)) handle.end();
  useCollabLiveStore.setState({ projectId: null, peers: {} });
});

function placeBob(cursor: number) {
  useCollabLiveStore.setState({
    projectId: "n1",
    peers: {
      "bob-laptop": { deviceId: "bob-laptop", accountId: "bob", person: null, path: "note.md", cursor, anchor: cursor, seenAt: 0, hue: 200 },
    },
  });
}

function shownHead(editor: ReturnType<typeof fakeEditor>): number | undefined {
  return editor.setPeerCarets.mock.lastCall?.[0][0]?.head;
}

function bindShared(editor: ReturnType<typeof fakeEditor>, document: RemoteDocumentSession) {
  handles.push(
    bindNoteLive(
      {
        noteId: "n1",
        path: "note.md",
        session: { projectId: "n1", role: "editor", accountId: "a1", deviceId: "d1" },
        editor,
        document,
        baseline: { text: TEXT, serialized: TEXT },
        onEnd: vi.fn(),
      },
      { presence: { set: vi.fn(async () => undefined), leave: vi.fn(async () => undefined) } },
    ),
  );
}

function typeAbove(document: RemoteDocumentSession) {
  for (const [index, letter] of ["a", "b", "c"].entries()) {
    document.applyLocal([{ from: 5 + index, to: 5 + index, insert: letter }], document.version());
  }
}

describe("a live note's collaborator carets", () => {
  it("keeps a caret where it is when a late copy of it arrives while you type", () => {
    const channel = new FakeChannel(TEXT);
    const document = new RemoteDocumentSession("note.md", TEXT, { transport: channel.transport() });
    const editor = fakeEditor();
    placeBob(LINE_TWO);
    bindShared(editor, document);
    expect(shownHead(editor)).toBe(LINE_TWO);
    typeAbove(document);
    placeBob(LINE_TWO + 1);
    expect(shownHead(editor)).toBe(LINE_TWO);
    placeBob(LINE_TWO + 2);
    expect(shownHead(editor)).toBe(LINE_TWO);
    placeBob(2);
    expect(shownHead(editor)).toBe(2);
  });

  it("keeps the margin mark on the collaborator's paragraph when a late copy arrives", () => {
    const channel = new FakeChannel(TEXT);
    const document = new RemoteDocumentSession("note.md", TEXT, { transport: channel.transport() });
    const editor = fakeEditor((offset) => (offset < document.text().indexOf("second") ? 0 : 1));
    placeBob(LINE_TWO);
    bindShared(editor, document);
    expect(editor.setPeerMarks.mock.lastCall?.[0][0]?.index).toBe(1);
    typeAbove(document);
    placeBob(LINE_TWO + 1);
    expect(editor.setPeerMarks.mock.lastCall?.[0][0]?.index).toBe(1);
  });
});
