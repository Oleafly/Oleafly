import { describe, expect, it } from "vitest";
import type { ChatMessage, ToolEntry } from "@/store/chats";
import { compactToolDiff, withToolDiff } from "./edit-diffs";
import { editDiffs, toolView, writtenText } from "./tool-view";

const numbered = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`);

function entry(name: string, input: Record<string, unknown>, extra: Partial<ToolEntry> = {}): ToolEntry {
  return { id: `${name}-1`, name, status: "done", input: JSON.stringify(input), output: '{"success":true}', ...extra };
}

describe("compactToolDiff", () => {
  it("keeps only the changed lines and three lines around them", () => {
    const before = numbered(20);
    const after = [...before];
    after[9] = "changed";
    expect(compactToolDiff("main.tex", before.join("\n"), after.join("\n"))).toEqual({
      path: "main.tex",
      oldText: before.slice(6, 13).join("\n"),
      newText: after.slice(6, 13).join("\n"),
    });
  });

  it("keeps a whole new file and an emptied one", () => {
    expect(compactToolDiff("a.tex", "", "one\ntwo\n")).toEqual({ path: "a.tex", oldText: "", newText: "one\ntwo\n" });
    expect(compactToolDiff("a.tex", "one\n", "")).toEqual({ path: "a.tex", oldText: "one\n", newText: "" });
  });

  it("marks a change too large to keep", () => {
    expect(compactToolDiff("big.tex", "", "x".repeat(20_001))).toEqual({
      path: "big.tex",
      oldText: null,
      newText: null,
      truncated: true,
    });
  });
});

describe("editDiffs", () => {
  it("prefers the diffs recorded on the call", () => {
    const recorded = entry("write_file", { path: "a.tex", content: "x" }, { diffs: [{ path: "a.tex", oldText: "w", newText: "x" }] });
    expect(editDiffs(recorded, toolView(recorded, false))).toEqual([{ path: "a.tex", oldText: "w", newText: "x" }]);
  });

  it("reads a replacement from its arguments only once it ran", () => {
    const done = entry("replace_in_file", { path: "a.tex", find: "old", replace: "new" });
    expect(editDiffs(done, toolView(done, false))).toEqual([{ path: "a.tex", oldText: "old", newText: "new" }]);
    const failed = entry("replace_in_file", { path: "a.tex", find: "old", replace: "new" }, { output: '{"error":"find string not found in file"}' });
    expect(editDiffs(failed, toolView(failed, false))).toEqual([]);
  });

  it("never treats a created file's arguments as its text", () => {
    const created = entry("create_file", { path: "a.tex", content: "never written" });
    expect(editDiffs(created, toolView(created, false))).toEqual([]);
    expect(writtenText(toolView(created, false))).toBeUndefined();
  });

  it("shows what an older write without a recorded diff wrote", () => {
    const written = entry("write_file", { path: "a.tex", content: "text" });
    expect(writtenText(toolView(written, false))).toBe("text");
  });
});

describe("withToolDiff", () => {
  it("adds the diff to the matching call and leaves other messages alone", () => {
    const message: ChatMessage = { role: "assistant", content: "", toolCalls: [entry("write_file", { path: "a.tex" })] };
    const diff = { path: "a.tex", oldText: "a", newText: "b" };
    expect(withToolDiff(message, "write_file-1", diff).toolCalls?.[0].diffs).toEqual([diff]);
    expect(withToolDiff(message, "other", diff)).toBe(message);
  });
});
