import { describe, it, expect, beforeEach } from "vitest";
import { useInlineEditStore } from "./inlineEdit";

const s = () => useInlineEditStore.getState();
beforeEach(() => s().reset());

describe("inline edit store", () => {
  it("opens a prompting session for a range", () => {
    s().open({ from: 5, to: 12, original: "old txt" });
    expect(s().session).toMatchObject({
      phase: "prompting",
      from: 5,
      to: 12,
      original: "old txt",
      proposed: "",
    });
  });

  it("walks prompting -> streaming -> reviewing", () => {
    s().open({ from: 0, to: 3, original: "abc" });
    s().setInstruction("improve");
    expect(s().session?.instruction).toBe("improve");
    s().startStreaming();
    expect(s().session?.phase).toBe("streaming");
    s().appendProposed("AB");
    s().appendProposed("ABC!");
    expect(s().session?.proposed).toBe("ABC!");
    s().finishReviewing();
    expect(s().session?.phase).toBe("reviewing");
  });

  it("fail() moves to error with a message; reset() clears", () => {
    s().open({ from: 0, to: 1, original: "x" });
    s().fail("network");
    expect(s().session).toMatchObject({ phase: "error", error: "network" });
    s().reset();
    expect(s().session).toBeNull();
  });

  it("mutations are no-ops when there is no open session", () => {
    s().appendProposed("nope");
    s().finishReviewing();
    s().relocate(1, 2);
    s().withdraw();
    expect(s().session).toBeNull();
  });

  it("relocates the target range without touching the rest of the session", () => {
    s().open({ from: 5, to: 12, original: "old txt", instruction: "improve" });
    s().startStreaming();
    s().relocate(9, 16);
    expect(s().session).toMatchObject({
      phase: "streaming",
      from: 9,
      to: 16,
      original: "old txt",
      instruction: "improve",
    });
  });

  it("withdraws a session so streaming, review and errors can no longer move it", () => {
    s().open({ from: 0, to: 3, original: "abc" });
    s().startStreaming();
    s().appendProposed("AB");
    s().withdraw();
    expect(s().session?.phase).toBe("withdrawn");
    s().setInstruction("again");
    s().startStreaming();
    s().appendProposed("ABC!");
    s().finishReviewing();
    s().fail("late failure");
    expect(s().session).toMatchObject({ phase: "withdrawn", proposed: "AB", instruction: "" });
    expect(s().session?.error).toBeUndefined();
    s().relocate(4, 7);
    expect(s().session).toMatchObject({ phase: "withdrawn", from: 4, to: 7 });
  });

  it("keeps each finished run as a version and shows any of them", () => {
    s().open({ from: 0, to: 3, original: "abc" });
    s().startStreaming();
    s().appendProposed("first");
    s().finishReviewing();
    s().setInstruction("shorter");
    s().startStreaming();
    s().appendProposed("second");
    s().finishReviewing();
    expect(s().session).toMatchObject({ phase: "reviewing", versions: ["first", "second"], version: 1, proposed: "second", instruction: "" });
    s().showVersion(0);
    expect(s().session).toMatchObject({ version: 0, proposed: "first" });
    s().showVersion(5);
    expect(s().session).toMatchObject({ version: 0, proposed: "first" });
  });

  it("goes back to the last version after a stop, or to the prompt when there is none", () => {
    s().open({ from: 0, to: 3, original: "abc", instruction: "improve" });
    s().startStreaming();
    s().appendProposed("half");
    s().backToPrompt();
    expect(s().session).toMatchObject({ phase: "prompting", proposed: "", instruction: "improve" });
    s().startStreaming();
    s().appendProposed("done");
    s().finishReviewing();
    s().startStreaming();
    s().appendProposed("par");
    s().backToPrompt();
    expect(s().session).toMatchObject({ phase: "reviewing", proposed: "done" });
  });

  it("opens Find references from the prompt", () => {
    s().open({ from: 0, to: 3, original: "abc", autoRun: true });
    s().findReferences();
    expect(s().session).toMatchObject({ phase: "references", autoRun: false });
  });

  it("remembers the inline model and effort", () => {
    s().setModel({ provider: "ollama", model: "qwen3:8b" });
    s().setEffort("low");
    expect(JSON.parse(localStorage.getItem("oleafly.inlineAi.model") ?? "null")).toEqual({ provider: "ollama", model: "qwen3:8b" });
    expect(localStorage.getItem("oleafly.inlineAi.effort")).toBe("low");
    s().setEffort(null);
    expect(localStorage.getItem("oleafly.inlineAi.effort")).toBeNull();
    s().setEffort("auto");
    expect(localStorage.getItem("oleafly.inlineAi.effort")).toBe("auto");
    expect(s()).toMatchObject({ model: { provider: "ollama", model: "qwen3:8b" }, effort: "auto" });
  });
});
