import { describe, expect, it } from "vitest";
import { LiveSources, reachesOtherPages, spliceBetween } from "./sources";

const spliced = (before: string, { from, to, insert }: ReturnType<typeof spliceBetween>) =>
  before.slice(0, from) + insert + before.slice(to);

describe("spliceBetween", () => {
  it.each([
    ["abc", "abXc"],
    ["aaa", "aa"],
    ["aa", "aaa"],
    ["", "new"],
    ["gone", ""],
    ["same", "same"],
    ["one two three", "one 2 three"],
  ])("turns %j into %j", (before, after) => {
    expect(spliced(before, spliceBetween(before, after))).toBe(after);
  });

  it("never cuts an emoji in half", () => {
    const before = "a😀b";
    const after = "a😁b";
    const splice = spliceBetween(before, after);
    expect(splice).toEqual({ from: 1, to: 3, insert: "😁" });
    expect(spliceBetween("x😀", "x😀😀").insert).toBe("😀");
  });
});

describe("reachesOtherPages", () => {
  it("sees numbers and references on the edited line", () => {
    expect(reachesOtherPages("\\section{On}\ntext", "\\section{One}\ntext")).toBe(true);
    expect(reachesOtherPages("see \\ref{a} now", "see \\ref{ab} now")).toBe(true);
    expect(reachesOtherPages("\\section{One}\ntext", "")).toBe(true);
  });

  it("leaves plain typing to its page", () => {
    expect(reachesOtherPages("\\section{One}\nplain tex", "\\section{One}\nplain text")).toBe(false);
  });
});

describe("LiveSources", () => {
  const send = (sources: LiveSources) => {
    const update = sources.update();
    sources.sent(update, sources.snapshot());
    return update;
  };

  it("sends a file whole once, then only what changed", () => {
    const sources = new LiveSources();
    expect(sources.set("main.tex", "Hello")).toBe("document");
    expect(send(sources)).toEqual({ revisions: { "main.tex": 1 }, edits: {}, texts: { "main.tex": "Hello" } });
    expect(sources.set("main.tex", "Hello")).toBeNull();
    expect(sources.set("main.tex", "Hello!")).toBe("page");
    expect(send(sources)).toEqual({
      revisions: { "main.tex": 2 },
      edits: { "main.tex": { base: 1, from: 5, to: 5, insert: "!" } },
      texts: {},
    });
    expect(send(sources)).toEqual({ revisions: { "main.tex": 2 }, edits: {}, texts: {} });
  });

  it("joins edits made while the engine was busy", () => {
    const sources = new LiveSources();
    sources.set("main.tex", "a");
    const update = sources.update();
    const texts = sources.snapshot();
    sources.set("main.tex", "ab");
    sources.set("main.tex", "abc");
    sources.sent(update, texts);
    expect(sources.update().edits["main.tex"]).toEqual({ base: 1, from: 1, to: 1, insert: "bc" });
  });

  it("sends everything again to a new engine", () => {
    const sources = new LiveSources();
    sources.set("main.tex", "a");
    send(sources);
    sources.forgetSent();
    expect(sources.update().texts).toEqual({ "main.tex": "a" });
  });
});
