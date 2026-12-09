import { afterEach, describe, expect, it, vi } from "vitest";
import { TREE_DRAG_TYPE } from "@/lib/tree-drag";

const platform = vi.hoisted(() => ({ linux: false }));
vi.mock("@/lib/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/utils")>();
  return {
    ...actual,
    get isLinux() {
      return platform.linux;
    },
  };
});

import {
  caretLines,
  clampComposerHeight,
  composerDropKind,
  composerGrowMax,
  composerIsEmpty,
  composerKeyAction,
  composerSurface,
  cutMiddle,
  dropEffectFor,
  historyStep,
  isSlashCommandInput,
  pastedFiles,
  placeSkill,
  straightTypedQuotes,
  skillTokenAt,
  slashCommandQuery,
  slashMenuQuery,
} from "./composer-input";

afterEach(() => {
  platform.linux = false;
});

const idle = { busy: false, canQueue: false, canSubmit: true, empty: false, recalling: false };

function transfer(types: string[], files: File[] = []): DataTransfer {
  return { types, files, getData: () => "" } as unknown as DataTransfer;
}

describe("composer keys", () => {
  it("sends on Enter, keeps Shift+Enter for a newline", () => {
    expect(composerKeyAction({ ...idle, key: "Enter" })).toBe("submit");
    expect(composerKeyAction({ ...idle, key: "Enter", shiftKey: true })).toBe("default");
  });

  it("queues on Enter while busy when queueing is offered, else blocks", () => {
    expect(composerKeyAction({ ...idle, key: "Enter", busy: true, canQueue: true })).toBe("queue");
    expect(composerKeyAction({ ...idle, key: "Enter", busy: true })).toBe("block");
  });

  it("blocks Enter when there is nothing to send", () => {
    expect(composerKeyAction({ ...idle, key: "Enter", canSubmit: false })).toBe("block");
  });

  it("moves the caret inside a recalled prompt of several lines before stepping history", () => {
    const recalled = { ...idle, recalling: true };
    expect(composerKeyAction({ ...recalled, key: "ArrowUp", caretOnFirstLine: false })).toBe("default");
    expect(composerKeyAction({ ...recalled, key: "ArrowUp", caretOnFirstLine: true })).toBe("historyPrev");
    expect(composerKeyAction({ ...recalled, key: "ArrowDown", caretOnLastLine: false })).toBe("default");
    expect(composerKeyAction({ ...recalled, key: "ArrowDown", caretOnLastLine: true })).toBe("historyNext");
    expect(composerKeyAction({ ...recalled, key: "ArrowUp" })).toBe("historyPrev");
    expect(composerKeyAction({ ...recalled, key: "ArrowDown" })).toBe("historyNext");
  });

  it("finds out whether the caret is on the first and the last line", () => {
    const text = "one\ntwo\nthree";
    expect(caretLines(text, 0, 0)).toEqual({ onFirstLine: true, onLastLine: false });
    expect(caretLines(text, 5, 5)).toEqual({ onFirstLine: false, onLastLine: false });
    expect(caretLines(text, text.length, text.length)).toEqual({ onFirstLine: false, onLastLine: true });
    expect(caretLines("single line", 4, 4)).toEqual({ onFirstLine: true, onLastLine: true });
    expect(caretLines(text, 1, 6)).toEqual({ onFirstLine: true, onLastLine: false });
  });

  it("recalls history with Up only in an empty box or while recalling", () => {
    expect(composerKeyAction({ ...idle, key: "ArrowUp", empty: true })).toBe("historyPrev");
    expect(composerKeyAction({ ...idle, key: "ArrowUp" })).toBe("default");
    expect(composerKeyAction({ ...idle, key: "ArrowUp", empty: true, altKey: true })).toBe("default");
    expect(composerKeyAction({ ...idle, key: "ArrowDown", recalling: true })).toBe("historyNext");
    expect(composerKeyAction({ ...idle, key: "ArrowDown" })).toBe("default");
  });

  it("walks history back and forward and clears past the newest entry", () => {
    const history = ["a", "b"];
    expect(historyStep(history, null, "prev")).toEqual({ index: 1, value: "b" });
    expect(historyStep(history, 1, "prev")).toEqual({ index: 0, value: "a" });
    expect(historyStep(history, 0, "prev")).toBeNull();
    expect(historyStep(history, 0, "next")).toEqual({ index: 1, value: "b" });
    expect(historyStep(history, 1, "next")).toEqual({ index: null, value: "" });
    expect(historyStep([], null, "prev")).toBeNull();
  });
});

describe("slash menu", () => {
  it("only recognizes a slash token at the start of the composer", () => {
    expect(isSlashCommandInput("/")).toBe(true);
    expect(isSlashCommandInput("/plan")).toBe(true);
    expect(isSlashCommandInput(" /plan")).toBe(false);
    expect(isSlashCommandInput("Please /plan this")).toBe(false);
    expect(isSlashCommandInput("/plan\nnext")).toBe(false);
    expect(slashCommandQuery("/plan  ")).toBe("plan");
    expect(slashCommandQuery("plan")).toBe("");
  });

  it("treats a skill's inserted token as a known command, so a picked skill closes the menu", () => {
    expect(slashMenuQuery("/lit-sweep ", [{ insertText: "/lit-sweep " }], null)).toBeNull();
    expect(slashMenuQuery("/lit", [{ insertText: "/lit-sweep " }], null)).toBe("lit");
    expect(slashMenuQuery("/x y", [{ insertText: "" }], null)).toBe("x y");
  });

  it("closes the slash menu once a known command is followed by a space", () => {
    const items = [{ command: "lit-sweep" }, {}];
    expect(slashMenuQuery("/lit-sweep x", items, null)).toBeNull();
    expect(slashMenuQuery("/lit", items, null)).toBe("lit");
    expect(slashMenuQuery("hello", items, null)).toBeNull();
  });

  it("keeps the slash menu closed for the text it was dismissed on", () => {
    expect(slashMenuQuery("/lit", [], "/lit")).toBeNull();
    expect(slashMenuQuery("/lite", [], "/lit")).toBe("lite");
  });
});

describe("drops and pastes", () => {
  it("prefers the tree kind over plain text and files over the Linux native path", () => {
    expect(composerDropKind(transfer(["text/plain", TREE_DRAG_TYPE]), false)).toBe("tree");
    expect(composerDropKind(transfer(["Files", "text/uri-list"]), true)).toBe("files");
    expect(composerDropKind(transfer(["text/plain"]), false)).toBeNull();
  });

  it("reports a Linux native drop only for uri lists without files or text", () => {
    expect(composerDropKind(transfer(["text/uri-list"]), true)).toBe("native");
    expect(composerDropKind(transfer(["text/uri-list"]), false)).toBeNull();
    expect(composerDropKind(transfer(["text/uri-list", "text/plain"]), true)).toBeNull();
  });

  it("matches the drop effect to what the source allows", () => {
    expect(dropEffectFor("move")).toBe("move");
    expect(dropEffectFor("all")).toBe("copy");
    expect(dropEffectFor(undefined)).toBe("copy");
    expect(dropEffectFor("link")).toBe("link");
    expect(dropEffectFor("none")).toBe("none");
  });

  it("attaches a pasted screenshot from the Windows Snipping Tool", () => {
    const shot = new File([new Uint8Array([1])], "image.png", { type: "image/png" });
    expect(pastedFiles(transfer(["Files"], [shot]))).toEqual([shot]);
  });

  it("leaves a paste from a word processor as text", () => {
    const blob = new File([new Uint8Array([1])], "image.png", { type: "image/png" });
    expect(pastedFiles(transfer(["text/plain", "text/html", "Files"], [blob]))).toEqual([]);
  });
});

describe("resting height", () => {
  it("clamps the resting height between three lines and 60% of the panel, and grows to 13rem", () => {
    expect(clampComposerHeight(10, 800)).toBe(68);
    expect(clampComposerHeight(56, 800)).toBe(68);
    expect(clampComposerHeight(900, 800)).toBe(480);
    expect(clampComposerHeight(10, 800, 20)).toBe(85);
    expect(clampComposerHeight(Number.NaN, 800)).toBe(68);
    expect(composerGrowMax(68)).toBe(208);
    expect(composerGrowMax(68, 20)).toBe(260);
    expect(composerGrowMax(300)).toBe(300);
  });
});

describe("composer surface", () => {
  it("frosts the card, painting it solid where blur is missing or on Linux", () => {
    expect(composerSurface("raised")).toContain("bg-surface-raised/80");
    expect(composerSurface("raised")).toContain("backdrop-blur-lg");
    expect(composerSurface("raised")).toContain("supports-[not(backdrop-filter:blur(0))]:bg-surface-raised");
    expect(composerSurface("raised")).toContain("[@media(prefers-reduced-transparency:reduce)]:bg-surface-raised");
    platform.linux = true;
    expect(composerSurface("raised")).toBe("bg-surface-raised");
  });

  it("calls a draft empty only when its text, attachments and context are all empty", () => {
    expect(composerIsEmpty("  \n", [], [])).toBe(true);
    expect(composerIsEmpty("hi", [], [])).toBe(false);
    expect(composerIsEmpty("", [{ status: "processing" }], [])).toBe(false);
    expect(composerIsEmpty("", [], [{ id: "c" }])).toBe(false);
  });
});

describe("skills trigger", () => {
  const isSkillTrigger = (word: string) => skillTokenAt(word, word.length) !== null;

  it("opens on a currency sign at the start of a word, but not on money", () => {
    expect(isSkillTrigger("$")).toBe(true);
    expect(isSkillTrigger("$lit")).toBe(true);
    expect(isSkillTrigger("€lit-sweep")).toBe(true);
    for (const money of ["$5", "$10k.", "€9.99", "$1e6", "£20m", "$1,000"]) {
      expect(isSkillTrigger(money)).toBe(false);
    }
    expect(isSkillTrigger("lit")).toBe(false);
    expect(isSkillTrigger("a$lit")).toBe(false);
  });

  it("leaves LaTeX math alone", () => {
    for (const math of ["$x^2$", "$\\alpha$", "$$", "$x$"]) expect(isSkillTrigger(math)).toBe(false);
  });

  it("finds the word before the caret and the whole word it replaces", () => {
    expect(skillTokenAt("use $lit please", 8)).toEqual({ start: 4, end: 8, query: "lit" });
    expect(skillTokenAt("use $lit-sweep please", 8)).toEqual({ start: 4, end: 14, query: "lit" });
    expect(skillTokenAt("$", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(skillTokenAt("costs $5", 8)).toBeNull();
    expect(skillTokenAt("use $lit please", 15)).toBeNull();
  });

  it("never fires inside inline code or a code block", () => {
    expect(skillTokenAt("run `$lit", 9)).toBeNull();
    expect(skillTokenAt("run `a` then $lit", 17)).toEqual({ start: 13, end: 17, query: "lit" });
    const block = "```\necho $lit";
    expect(skillTokenAt(block, block.length)).toBeNull();
    const closed = "```\ncode\n```\n$lit";
    expect(skillTokenAt(closed, closed.length)).toEqual({ start: closed.length - 4, end: closed.length, query: "lit" });
  });
});

describe("placing a picked skill", () => {
  const tokens = ["/lit-sweep", "/peer-review"];

  it("replaces a leading trigger with the token and one space, keeping the trigger the user typed", () => {
    expect(placeSkill("$li", { start: 0, end: 3 }, "/lit-sweep ", tokens)).toEqual({ value: "$lit-sweep ", caret: 11 });
    expect(placeSkill("$li the intro", { start: 0, end: 3 }, "/lit-sweep ", tokens)).toEqual({
      value: "$lit-sweep the intro",
      caret: 11,
    });
  });

  it("moves the skill token to the start of the message, where it acts, and keeps the caret where the word was", () => {
    expect(placeSkill("check $lit this", { start: 6, end: 10 }, "/lit-sweep ", tokens)).toEqual({
      value: "$lit-sweep check this",
      caret: 17,
    });
    expect(placeSkill("/peer-review fix $lit", { start: 17, end: 21 }, "/lit-sweep ", tokens)).toEqual({
      value: "$lit-sweep fix ",
      caret: 15,
    });
    expect(placeSkill("$peer-review fix $lit", { start: 17, end: 21 }, "/lit-sweep ", tokens)).toEqual({
      value: "$lit-sweep fix ",
      caret: 15,
    });
  });

  it("puts any other token in place of the word and removes the word when the token is empty", () => {
    expect(placeSkill("see $x now", { start: 4, end: 6 }, "#x ", tokens)).toEqual({ value: "see #x now", caret: 7 });
    expect(placeSkill("see $x now", { start: 4, end: 6 }, "", tokens)).toEqual({ value: "see now", caret: 4 });
  });
});

describe("straight quotes", () => {
  it("undoes the system's curly quote when the user typed a straight one", () => {
    expect(straightTypedQuotes("say ", "say \u201c", '"')).toBe('say "');
    expect(straightTypedQuotes('say "hi', 'say "hi\u201d', '"')).toBe('say "hi"');
    expect(straightTypedQuotes("it", "it\u2019", "'")).toBe("it'");
    expect(straightTypedQuotes('a " b', "a \u201c b", '"')).toBe('a " b');
  });

  it("keeps curly quotes the user typed or pasted on purpose", () => {
    expect(straightTypedQuotes("say ", "say \u201c", "\u201c")).toBe("say \u201c");
    expect(straightTypedQuotes("", "\u201cquoted\u201d", "v")).toBe("\u201cquoted\u201d");
    expect(straightTypedQuotes("\u201cold\u201d ", "\u201cold\u201d '", "'")).toBe("\u201cold\u201d '");
    expect(straightTypedQuotes("it", "it\u2019", '"')).toBe("it\u2019");
  });
});

describe("middle cut", () => {
  it("keeps the start and the end of a long name", () => {
    const name = "a-very-long-attachment-name-for-the-results-table-final.csv";
    const cut = cutMiddle(name, 36, 14);
    expect([...cut]).toHaveLength(36);
    expect(cut.endsWith("table-final.csv".slice(-14))).toBe(true);
    expect(cut).toContain("…");
    expect(cutMiddle("short.csv", 36, 14)).toBe("short.csv");
  });
});
