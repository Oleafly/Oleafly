// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import { useCollabLiveStore } from "../live/live-store";
import { commentMessage, commentThread } from "../tests/comment-fixtures";
import { BOB, CAROL, liveReset, projectMember } from "../tests/fixtures";
import { CommentChoiceMenu } from "./CommentChoice";
import { chooseComment, useComments } from "./comments-store";

const THREADS = [
  commentThread("t1", { from: 4, to: 9 }, {
    anchor: { quote: "Section 3.3", range: { from: 4, to: 9 } },
    messages: [commentMessage("t1-first"), commentMessage("t1-reply", CAROL.account_id, "Done")],
  }),
  commentThread("t2", { from: 12, to: 20 }, {
    anchor: { quote: "sentence", range: { from: 12, to: 20 } },
    messages: [commentMessage("t2-first", CAROL.account_id, "Another **comment**")],
  }),
  commentThread("t3", { from: 30, to: 40 }, { messages: [commentMessage("t3-first", BOB.account_id, "gone", { deleted: true })] }),
];

const markers: HTMLElement[] = [];

function marker(): HTMLElement {
  const element = document.createElement("span");
  document.body.append(element);
  markers.push(element);
  return element;
}

beforeAll(async () => {
  await loadNamespace("collab");
});

afterEach(() => {
  cleanup();
  useComments.setState({ threads: [], choice: null, selectedId: null });
  useCollabLiveStore.setState(liveReset());
  for (const element of markers.splice(0)) element.remove();
});

describe("the list behind a marker that holds several threads", () => {
  it("shows nothing until a marker asks for it", () => {
    useComments.setState({ threads: THREADS });
    render(<CommentChoiceMenu />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists each thread with its author's avatar, name, quoted text, first comment and replies, in the marker's order", () => {
    useComments.setState({ threads: THREADS });
    useCollabLiveStore.setState({ members: [projectMember(BOB), projectMember(CAROL)] });
    render(<CommentChoiceMenu />);
    act(() => chooseComment(["t2", "t1", "missing", "t3"], marker(), vi.fn()));
    const list = screen.getByRole("dialog", { name: "Comments" });
    const rows = within(list).getAllByRole("button");
    expect(rows.map((row) => row.getAttribute("data-comment-choice"))).toEqual(["t2", "t1", "t3"]);
    for (const row of rows) expect(row.querySelector('[data-slot="avatar"]')).not.toBeNull();
    for (const [row, texts] of [
      [rows[0], ["Carol Diaz", "sentence", "Another comment"]],
      [rows[1], ["Bob Smith", "Section 3.3", "Is this right?", "Replies: 1"]],
      [rows[2], ["Bob Smith", "This comment was deleted."]],
    ] as const) {
      for (const text of texts) expect(row).toHaveTextContent(text);
    }
    expect(rows[0]).not.toHaveTextContent("Replies");
  });

  it("opens the thread picked and closes the list", () => {
    useComments.setState({ threads: THREADS });
    const open = vi.fn();
    render(<CommentChoiceMenu />);
    act(() => chooseComment(["t1", "t2"], marker(), open));
    fireEvent.click(screen.getByRole("button", { name: /sentence/ }));
    expect(open).toHaveBeenCalledWith("t2");
    expect(useComments.getState().choice).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on Escape without opening anything", () => {
    useComments.setState({ threads: THREADS });
    const open = vi.fn();
    render(<CommentChoiceMenu />);
    act(() => chooseComment(["t1", "t2"], marker(), open));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(useComments.getState().choice).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it("leaves a press on its own marker to the marker, which closes the list itself", () => {
    useComments.setState({ threads: THREADS });
    const anchor = marker();
    render(<CommentChoiceMenu />);
    act(() => chooseComment(["t1", "t2"], anchor, vi.fn()));
    fireEvent.pointerDown(anchor);
    expect(useComments.getState().choice).not.toBeNull();
    act(() => chooseComment(["t1", "t2"], anchor, vi.fn()));
    expect(useComments.getState().choice).toBeNull();
  });

  it("shows nothing when none of the marker's threads are loaded", () => {
    useComments.setState({ threads: THREADS });
    render(<CommentChoiceMenu />);
    act(() => chooseComment(["gone-1", "gone-2"], marker(), vi.fn()));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
