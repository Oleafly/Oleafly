import { beforeEach, describe, expect, it } from "vitest";
import { MAX_COMPOSER_CONTEXT_CHARS, composerContextBlock, expandComposerContext } from "@/lib/composer-context";
import { mergeComposerContext } from "@/store/composer-drafts";
import {
  TERMINAL_CONTEXT,
  TERMINAL_EXCERPT_CUT,
  TERMINAL_EXCERPT_MAX_CHARS,
  cleanTerminalSelection,
  clipTerminalExcerpt,
  expandTerminalExcerpts,
  forgetTerminalExcerptsForTest,
  terminalExcerptHeading,
  terminalExcerptItem,
  terminalExcerptText,
} from "./terminal-excerpts";

function lines(count: number, width = 79): string {
  return Array.from({ length: count }, (_, index) => `${String(index).padStart(5, "0")} ${"x".repeat(width - 6)}`).join("\n");
}

describe("terminal excerpts", () => {
  beforeEach(() => {
    forgetTerminalExcerptsForTest();
  });

  it("makes Windows line endings plain and drops blank lines at both ends", () => {
    expect(cleanTerminalSelection("\r\n  \r\n$ make\r\n\r\nerror: x\r\n \r\n")).toBe("$ make\n\nerror: x");
    expect(cleanTerminalSelection(" \n \n")).toBe("");
  });

  it("labels the excerpt with the terminal and its line count", () => {
    const item = terminalExcerptItem({
      terminalId: "terminal-2",
      title: "Terminal 2",
      programTitle: null,
      selection: "a\nb\n\n",
    });
    expect(item).toMatchObject({ kind: TERMINAL_CONTEXT, label: "Terminal 2, 2 lines" });
    expect(item?.id).toBe(`${TERMINAL_CONTEXT}:${item?.refId}`);
    expect(
      terminalExcerptItem({ terminalId: "terminal-2", title: "Build", programTitle: null, selection: "one" })?.label,
    ).toBe("Build, 1 line");
    expect(terminalExcerptItem({ terminalId: "terminal-2", title: "Build", programTitle: null, selection: " \n " })).toBeNull();
  });

  it("gives the same excerpt from the same terminal the same ref, so the draft keeps one chip", () => {
    const source = { terminalId: "terminal-1", title: "Terminal 1", programTitle: null, selection: "error: x" };
    const first = terminalExcerptItem(source);
    const again = terminalExcerptItem({ ...source, selection: "\r\nerror: x\r\n" });
    const other = terminalExcerptItem({ ...source, terminalId: "terminal-2" });
    if (!first || !again || !other) throw new Error("expected excerpts");
    expect(again.refId).toBe(first.refId);
    expect(other.refId).not.toBe(first.refId);
    expect(mergeComposerContext([first], [again])).toHaveLength(1);
  });

  it("names the terminal and the program for the agent and expands to the text", async () => {
    expect(terminalExcerptHeading("Build", "make all")).toBe("Terminal output from Build (make all)");
    expect(terminalExcerptHeading("Build", "Build")).toBe("Terminal output from Build");
    const item = terminalExcerptItem({ terminalId: "t", title: "Build", programTitle: "make all", selection: "ok\n" });
    if (!item) throw new Error("expected an excerpt");
    const [expanded] = await expandComposerContext("project-1", [item]);
    expect(expanded).toMatchObject({ refId: item.refId, path: null, heading: "Terminal output from Build (make all)", text: "ok" });
    expect(await expandTerminalExcerpts("project-1", ["missing"])).toEqual([]);
  });

  it("keeps the end of a long selection, cut at a line start, behind a note that earlier output was cut", () => {
    const text = lines(400);
    const heading = terminalExcerptHeading("Build", null);
    const clipped = clipTerminalExcerpt(text, heading);
    const [notice, firstKept] = clipped.split("\n");
    expect(notice).toBe(TERMINAL_EXCERPT_CUT);
    expect(text.split("\n")).toContain(firstKept);
    expect(text.endsWith(clipped.slice(TERMINAL_EXCERPT_CUT.length + 1))).toBe(true);
    const item = { id: "x", kind: TERMINAL_CONTEXT, refId: "x", label: "x" };
    expect(composerContextBlock([{ refId: "x", path: null, heading, text: clipped, item }]).length).toBeLessThanOrEqual(
      TERMINAL_EXCERPT_MAX_CHARS - 2,
    );
    expect(clipTerminalExcerpt("short", heading)).toBe("short");
  });

  it("keeps the raw tail of one line that is longer than the budget", () => {
    const clipped = clipTerminalExcerpt("y".repeat(30_000), "Terminal output from Build");
    expect(clipped.startsWith(`${TERMINAL_EXCERPT_CUT}\ny`)).toBe(true);
  });

  it("fits three full excerpts under the message's context limit", async () => {
    const items = ["one", "two", "three"].map((name) =>
      terminalExcerptItem({ terminalId: name, title: name, programTitle: "x".repeat(200), selection: lines(500) }),
    );
    const expanded = await expandComposerContext(
      "project-1",
      items.flatMap((item) => (item ? [item] : [])),
    );
    expect(expanded).toHaveLength(3);
    expect(expanded.reduce((total, entry) => total + entry.text.length, 0)).toBeLessThanOrEqual(MAX_COMPOSER_CONTEXT_CHARS);
    expect(composerContextBlock(expanded).length).toBeLessThanOrEqual(MAX_COMPOSER_CONTEXT_CHARS);
  });

  it("hands the output it keeps to a preview, without the note meant for the agent", () => {
    const short = terminalExcerptItem({ terminalId: "t", title: "Build", programTitle: null, selection: "\r\n$ make\r\nok\r\n" });
    const long = terminalExcerptItem({ terminalId: "t", title: "Build", programTitle: null, selection: lines(400) });
    if (!short || !long) throw new Error("expected excerpts");

    expect(terminalExcerptText(short.refId)).toBe("$ make\nok");
    const kept = terminalExcerptText(long.refId) ?? "";
    expect(kept).not.toContain(TERMINAL_EXCERPT_CUT);
    expect(lines(400).endsWith(kept)).toBe(true);
    expect(terminalExcerptText("missing")).toBeNull();
  });
});
