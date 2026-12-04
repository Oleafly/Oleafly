// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, activateHover, hasHoverTooltips } from "@codemirror/view";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import {
  attachProofreadingCard,
  hasProofreadingCard,
  diagnosticCardGutter,
  diagnosticCardSource,
  diagnosticCardTooltip,
} from "./diagnostic-card";
import { installEnglishEditorMessages } from "./test-messages";
import { stubRangeGeometry } from "./test-geometry";

installEnglishEditorMessages();

// CodeMirror's delayed lint hover asks the DOM Range for layout rectangles.
// jsdom intentionally has no layout engine, so provide the smallest safe
// geometry shim for this behavior-only test and avoid an unhandled timer error.
stubRangeGeometry();

let view: EditorView | null = null;

afterEach(() => {
  view?.destroy();
  view = null;
});

const DOC = "labels were unblinded here";
const FROM = DOC.indexOf("unblinded");
const TO = FROM + "unblinded".length;

function replaceAction(text: string) {
  return {
    name: text,
    apply: (target: EditorView, from: number, to: number) =>
      target.dispatch({ changes: { from, to, insert: text } }),
  };
}

function mount(diagnostics: Diagnostic[], readOnly = false, hover = false) {
  const editor = new EditorView({
    state: EditorState.create({
      doc: DOC,
      extensions: [
        EditorState.readOnly.of(readOnly),
        hover ? diagnosticCardTooltip() : [],
      ],
    }),
    parent: document.body,
  });
  editor.dispatch(setDiagnostics(editor.state, diagnostics));
  view = editor;
  return editor;
}

function spellingDiagnostic(
  suggestions: string[],
  ignores: {
    label: string;
    action: { name: string; apply: () => void };
    icon?: "project" | "everywhere" | "now" | "rule";
  }[] = [],
): Diagnostic {
  return attachProofreadingCard(
    {
      from: FROM,
      to: TO,
      severity: "warning",
      message: "Possible misspelling",
      actions: [],
    },
    {
      word: "unblinded",
      suggestions: suggestions.map((text) => ({
        label: text,
        action: replaceAction(text),
      })),
      ignores,
    },
  );
}

function card(editor: EditorView, pos: number): HTMLElement | null {
  const tooltip = diagnosticCardSource(editor, pos);
  if (!tooltip) return null;
  return tooltip.create(editor).dom as HTMLElement;
}

describe("proofreading hover card", () => {
  it("offers the suggestions as rows and marks the best one", () => {
    const editor = mount([
      spellingDiagnostic(["unbounded", "unbranded", "unlined"]),
    ]);

    const dom = card(editor, FROM + 3)!;
    expect(dom).not.toBeNull();
    expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Did you mean unbounded?",
    );
    const rows = [...dom.querySelectorAll(".cm-proofread-suggestion")];
    expect(rows.map((row) => row.textContent)).toEqual([
      "unbounded",
      "unbranded",
      "unlined",
    ]);
    expect(rows[0].classList).toContain("cm-proofread-suggestion-top");
    expect(rows[1].classList).not.toContain("cm-proofread-suggestion-top");
  });

  it("applies a suggestion to the flagged range", () => {
    const editor = mount([spellingDiagnostic(["unbounded"])]);
    const dom = card(editor, FROM)!;

    const row = dom.querySelector<HTMLButtonElement>(
      ".cm-proofread-suggestion",
    )!;
    // Mousedown, not click: the editor reclaims focus on mouseup and would
    // close the card before a click could land.
    row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    expect(editor.state.doc.toString()).toBe("labels were unbounded here");
  });

  it("separates the ignore options into a footer", () => {
    const project = { name: "p", apply: vi.fn() };
    const everywhere = { name: "e", apply: vi.fn() };
    const editor = mount([
      spellingDiagnostic(["unbounded"], [
        { label: "Ignore", action: project, icon: "project" },
        { label: "Ignore everywhere", action: everywhere },
      ]),
    ]);

    const dom = card(editor, FROM)!;
    const footer = dom.querySelector(".cm-proofread-footer")!;
    const entries = [...footer.querySelectorAll(".cm-proofread-ignore")];
    expect(entries.map((entry) => entry.textContent)).toEqual([
      "Ignore",
      "Ignore everywhere",
    ]);
    expect(entries[0].querySelector("svg.cm-proofread-action-icon")).not.toBeNull();
    expect(entries[1].querySelector("svg")).toBeNull();

    entries[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(everywhere.apply).toHaveBeenCalledOnce();
    expect(project.apply).not.toHaveBeenCalled();
  });

  it.each([
    [".cm-proofread-ignore", "labels were unblinded here"],
    [".cm-proofread-suggestion", "labels were unbounded here"],
  ])("closes the hovered card once %s runs", (row, after) => {
    const ignore = { name: "i", apply: vi.fn() };
    const editor = mount(
      [spellingDiagnostic(["unbounded"], [{ label: "Ignore", action: ignore }])],
      false,
      true,
    );
    activateHover(editor, FROM + 2, 1);
    expect(hasHoverTooltips(editor.state)).toBe(true);
    const shown = editor.dom.querySelector<HTMLElement>(`.cm-proofread-card ${row}`);
    expect(shown).not.toBeNull();

    shown!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    expect(hasHoverTooltips(editor.state)).toBe(false);
    expect(editor.dom.querySelector(".cm-proofread-card")).toBeNull();
    expect(editor.state.doc.toString()).toBe(after);
    expect(ignore.apply).toHaveBeenCalledTimes(row === ".cm-proofread-ignore" ? 1 : 0);
  });

  it("names the word when the checker has no suggestion", () => {
    const editor = mount([spellingDiagnostic([])]);
    const dom = card(editor, FROM)!;
    expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Not in dictionary: unblinded",
    );
    expect(dom.querySelector(".cm-proofread-suggestions")).toBeNull();
  });

  it("shows nothing away from a flagged range", () => {
    const editor = mount([spellingDiagnostic(["unbounded"])]);
    expect(diagnosticCardSource(editor, 0)).toBeNull();
    expect(diagnosticCardSource(editor, DOC.length)).toBeNull();
  });

  it("builds a card for a diagnostic that brought no card of its own", () => {
    const fix = { name: "Add alt text", apply: vi.fn() };
    const plain: Diagnostic = {
      from: FROM,
      to: TO,
      severity: "error",
      message: "Image without alt text",
      actions: [fix],
    };
    expect(hasProofreadingCard(plain)).toBe(false);
    const editor = mount([plain]);

    const dom = card(editor, FROM + 1)!;
    expect(dom).not.toBeNull();
    expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Image without alt text",
    );
    expect(dom.querySelector(".cm-proofread-dot")?.className).toContain(
      "is-error",
    );
    const rows = [...dom.querySelectorAll(".cm-proofread-suggestion")];
    expect(rows.map((row) => row.textContent)).toEqual(["Add alt text"]);
    expect(rows[0].classList).not.toContain("cm-proofread-suggestion-top");

    rows[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(fix.apply).toHaveBeenCalledOnce();
  });

  it("shows a card with no rows when a diagnostic has no quick fix", () => {
    const editor = mount([
      {
        from: FROM,
        to: TO,
        severity: "warning",
        message: "Overfull hbox",
      },
    ]);

    const dom = card(editor, FROM)!;
    expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Overfull hbox",
    );
    expect(dom.querySelector(".cm-proofread-suggestions")).toBeNull();
    expect(dom.querySelector(".cm-proofread-footer")).toBeNull();
  });

  it("prefers the tightest diagnostic when ranges overlap", () => {
    const phrase = attachProofreadingCard(
      {
        from: 0,
        to: TO,
        severity: "warning",
        message: "phrase",
        actions: [],
      },
      {
        word: "labels were unblinded",
        suggestions: [{ label: "phrase fix", action: replaceAction("x") }],
        ignores: [],
      },
    );
    const editor = mount([phrase, spellingDiagnostic(["unbounded"])]);

    const dom = card(editor, FROM + 2)!;
    expect(dom.querySelector(".cm-proofread-suggestion")?.textContent).toBe(
      "unbounded",
    );
  });
});

describe("proofreading gutter card", () => {
  function mountWithGutter(diagnostics: Diagnostic[], readOnly = false) {
    const editor = new EditorView({
      state: EditorState.create({
        doc: DOC,
        extensions: [
          lintGutter(),
          diagnosticCardGutter(),
          EditorState.readOnly.of(readOnly),
        ],
      }),
      parent: document.body,
    });
    editor.dispatch(setDiagnostics(editor.state, diagnostics));
    view = editor;
    return editor;
  }

  function hoverMarker(editor: EditorView) {
    const marker = editor.dom.querySelector(".cm-lint-marker");
    if (!marker) throw new Error("no lint gutter marker rendered");
    marker.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    return marker;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    document
      .querySelectorAll(".cm-proofread-card")
      .forEach((node) => node.remove());
  });

  it("shows the same card from the gutter marker", () => {
    const editor = mountWithGutter([spellingDiagnostic(["unbounded"])]);
    hoverMarker(editor);

    const card = document.body.querySelector<HTMLElement>(
      ".cm-proofread-card-floating",
    );
    expect(card).not.toBeNull();
    expect(card!.parentElement).toBe(document.body);
    expect(card!.style.position).toBe("fixed");
    expect(card!.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Did you mean unbounded?",
    );
  });

  it("applies a suggestion picked from the gutter card", () => {
    const editor = mountWithGutter([spellingDiagnostic(["unbounded"])]);
    hoverMarker(editor);

    document.body
      .querySelector<HTMLButtonElement>(".cm-proofread-suggestion")!
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    expect(editor.state.doc.toString()).toBe("labels were unbounded here");
  });

  it("closes the gutter card once an ignore runs", () => {
    const ignore = { name: "i", apply: vi.fn() };
    const editor = mountWithGutter([
      spellingDiagnostic(["unbounded"], [{ label: "Ignore", action: ignore }]),
    ]);
    hoverMarker(editor);

    document.body
      .querySelector<HTMLButtonElement>(".cm-proofread-ignore")!
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    expect(ignore.apply).toHaveBeenCalledOnce();
    expect(document.body.querySelector(".cm-proofread-card")).toBeNull();
  });

  it("leaves the replacements off the gutter card of a read-only editor", () => {
    const editor = mountWithGutter([spellingDiagnostic(["unbounded"])], true);
    hoverMarker(editor);

    const card = document.body.querySelector<HTMLElement>(
      ".cm-proofread-card-floating",
    );
    expect(card!.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Not in dictionary: unblinded",
    );
    expect(card!.querySelector(".cm-proofread-suggestion")).toBeNull();
  });

  it("drops the card when the document changes under it", () => {
    const editor = mountWithGutter([spellingDiagnostic(["unbounded"])]);
    hoverMarker(editor);
    expect(document.body.querySelector(".cm-proofread-card")).not.toBeNull();

    editor.dispatch({ changes: { from: 0, insert: "x" } });
    expect(document.body.querySelector(".cm-proofread-card")).toBeNull();
  });

  it("closes the gutter card after the pointer leaves the marker unless it moves into the card", () => {
    const editor = mountWithGutter([spellingDiagnostic(["unbounded"])]);
    const marker = hoverMarker(editor);
    const card = () => document.body.querySelector<HTMLElement>(".cm-proofread-card-floating");
    marker.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    card()?.dispatchEvent(new MouseEvent("mouseenter"));
    vi.advanceTimersByTime(200);
    expect(card()).not.toBeNull();
    card()?.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(200);
    expect(card()).toBeNull();
    hoverMarker(editor);
    marker.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    vi.advanceTimersByTime(200);
    expect(card()).toBeNull();
  });

  it("ignores pointer movement away from markers and closes on Escape or scroll", () => {
    const editor = mountWithGutter([spellingDiagnostic(["unbounded"])]);
    editor.contentDOM.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    editor.contentDOM.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    expect(document.body.querySelector(".cm-proofread-card-floating")).toBeNull();
    hoverMarker(editor);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(document.body.querySelector(".cm-proofread-card-floating")).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.body.querySelector(".cm-proofread-card-floating")).toBeNull();
    hoverMarker(editor);
    window.dispatchEvent(new Event("scroll"));
    expect(document.body.querySelector(".cm-proofread-card-floating")).toBeNull();
  });

  it("keeps the gutter card inside the window", () => {
    const editor = mountWithGutter([spellingDiagnostic(["unbounded"])]);
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 5_000,
      bottom: 5_000,
      width: 300,
      height: 200,
    } as DOMRect);
    try {
      hoverMarker(editor);
      const card = document.body.querySelector<HTMLElement>(".cm-proofread-card-floating");
      expect(card?.style.left).toBe(`${Math.max(8, window.innerWidth - 308)}px`);
      expect(card?.style.top).toBe(`${Math.max(8, window.innerHeight - 208)}px`);
    } finally {
      rect.mockRestore();
    }
  });

  it("shows the message card from the gutter for any diagnostic", () => {
    const editor = mountWithGutter([
      { from: FROM, to: TO, severity: "error", message: "compile error" },
    ]);
    hoverMarker(editor);
    expect(
      document.body.querySelector(".cm-proofread-header")?.textContent,
    ).toBe("compile error");
  });
});

function grammarDiagnostic(
  card: {
    message: string;
    kind: string;
    rule?: string | null;
    suggestions?: string[];
  },
): Diagnostic {
  return attachProofreadingCard(
    {
      from: FROM,
      to: TO,
      severity: "warning",
      message: card.message,
      actions: [],
    },
    {
      word: "unblinded",
      kind: card.kind,
      rule: card.rule ?? null,
      message: card.message,
      suggestions: (card.suggestions ?? []).map((text) => ({
        label: text,
        action: replaceAction(text),
      })),
      ignores: [],
    },
  );
}

describe("proofreading hover card by kind", () => {
  it("shows what the grammar checker actually found", () => {
    const editor = mount([
      grammarDiagnostic({
        message: "This sentence is 81 words long.",
        kind: "Readability",
        rule: "LongSentences",
      }),
    ]);
    const dom = card(editor, FROM)!;
    expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
      "This sentence is 81 words long.",
    );
    expect(dom.querySelector(".cm-proofread-header")?.textContent).not.toContain(
      "Not in dictionary",
    );
  });

  it("names the rule behind a grammar finding", () => {
    const editor = mount([
      grammarDiagnostic({
        message: "Did you mean to repeat this word?",
        kind: "Repetition",
        rule: "RepeatedWords",
      }),
    ]);
    const dom = card(editor, FROM)!;
    expect(dom.querySelector(".cm-proofread-rule")?.textContent).toBe(
      "RepeatedWords",
    );
  });

  it("keeps the message as the header even when a grammar fix exists", () => {
    const editor = mount([
      grammarDiagnostic({
        message: "Incorrect indefinite article.",
        kind: "Miscellaneous",
        rule: "AnA",
        suggestions: ["an"],
      }),
    ]);
    const dom = card(editor, FROM)!;
    expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Incorrect indefinite article.",
    );
    expect(
      [...dom.querySelectorAll(".cm-proofread-suggestion")].map(
        (row) => row.textContent,
      ),
    ).toEqual(["an"]);
  });

  it("shows no rule label for a spelling finding", () => {
    const editor = mount([spellingDiagnostic([])]);
    const dom = card(editor, FROM)!;
    expect(dom.querySelector(".cm-proofread-rule")).toBeNull();
  });
});

describe("suggestions loaded when the card opens", () => {
  function deferredDiagnostic(
    loadSuggestions: () => Promise<{ label: string; action: ReturnType<typeof replaceAction> }[]>,
  ): Diagnostic {
    return attachProofreadingCard(
      {
        from: FROM,
        to: TO,
        severity: "warning",
        message: "Possible misspelling",
        actions: [],
      },
      { word: "unblinded", suggestions: [], loadSuggestions, ignores: [] },
    );
  }

  it("shows a pending row, then the loaded suggestions", async () => {
    let resolve!: (value: { label: string; action: ReturnType<typeof replaceAction> }[]) => void;
    const load = vi.fn(
      () =>
        new Promise<{ label: string; action: ReturnType<typeof replaceAction> }[]>(
          (done) => {
            resolve = done;
          },
        ),
    );
    const editor = mount([deferredDiagnostic(load)]);

    const dom = card(editor, FROM)!;
    expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Not in dictionary: unblinded",
    );
    const list = dom.querySelector(".cm-proofread-suggestions")!;
    expect(list.getAttribute("aria-busy")).toBe("true");
    expect(list.textContent).toBe("Looking for suggestions…");

    resolve([{ label: "unbounded", action: replaceAction("unbounded") }]);
    await vi.waitFor(() =>
      expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
        "Did you mean unbounded?",
      ),
    );
    expect(list.hasAttribute("aria-busy")).toBe(false);
    const row = dom.querySelector<HTMLButtonElement>(".cm-proofread-suggestion")!;
    row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.state.doc.toString()).toBe("labels were unbounded here");

    card(editor, FROM);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("drops the pending row when nothing is found", async () => {
    const editor = mount([deferredDiagnostic(async () => [])]);
    const dom = card(editor, FROM)!;
    await vi.waitFor(() =>
      expect(dom.querySelector(".cm-proofread-suggestions")).toBeNull(),
    );
    expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Not in dictionary: unblinded",
    );
  });

  it("treats a failed load like an empty one", async () => {
    const editor = mount([
      deferredDiagnostic(() => Promise.reject(new Error("worker gone"))),
    ]);
    const dom = card(editor, FROM)!;
    await vi.waitFor(() =>
      expect(dom.querySelector(".cm-proofread-suggestions")).toBeNull(),
    );
  });
});

describe("proofreading card in a read-only editor", () => {
  it("drops the replacements but keeps the ignore options", () => {
    const project = { name: "p", apply: vi.fn() };
    const editor = mount(
      [
        spellingDiagnostic(["unbounded", "unbranded"], [
          { label: "Ignore", action: project, icon: "project" },
        ]),
      ],
      true,
    );

    const dom = card(editor, FROM)!;
    expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Not in dictionary: unblinded",
    );
    expect(dom.querySelector(".cm-proofread-suggestions")).toBeNull();
    const ignore = dom.querySelector<HTMLButtonElement>(".cm-proofread-ignore")!;
    expect(ignore.textContent).toBe("Ignore");
    ignore.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(project.apply).toHaveBeenCalledOnce();
    expect(editor.state.doc.toString()).toBe(DOC);
  });

  it("does not look up suggestions that could not be applied", () => {
    const load = vi.fn(async () => [
      { label: "unbounded", action: replaceAction("unbounded") },
    ]);
    const editor = mount(
      [
        attachProofreadingCard(
          {
            from: FROM,
            to: TO,
            severity: "warning",
            message: "Possible misspelling",
            actions: [],
          },
          { word: "unblinded", suggestions: [], loadSuggestions: load, ignores: [] },
        ),
      ],
      true,
    );

    const dom = card(editor, FROM)!;
    expect(dom.querySelector(".cm-proofread-suggestions")).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it("keeps a grammar message without its fix", () => {
    const editor = mount(
      [
        grammarDiagnostic({
          message: "Incorrect indefinite article.",
          kind: "Miscellaneous",
          rule: "AnA",
          suggestions: ["an"],
        }),
      ],
      true,
    );

    const dom = card(editor, FROM)!;
    expect(dom.querySelector(".cm-proofread-header")?.textContent).toBe(
      "Incorrect indefinite article.",
    );
    expect(dom.querySelector(".cm-proofread-rule")?.textContent).toBe("AnA");
    expect(dom.querySelector(".cm-proofread-suggestions")).toBeNull();
  });

  it("keeps the actions of a diagnostic that is not a proofreading finding", () => {
    const open = { name: "Open the other file", apply: vi.fn() };
    const editor = mount(
      [
        {
          from: FROM,
          to: TO,
          severity: "error",
          message: "Label defined twice",
          actions: [open],
        },
      ],
      true,
    );

    const dom = card(editor, FROM)!;
    const rows = [...dom.querySelectorAll(".cm-proofread-suggestion")];
    expect(rows.map((row) => row.textContent)).toEqual(["Open the other file"]);
    rows[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(open.apply).toHaveBeenCalledOnce();
  });

  it("offers the replacements again once the editor becomes writable", () => {
    const readOnly = new Compartment();
    const editor = new EditorView({
      state: EditorState.create({
        doc: DOC,
        extensions: readOnly.of(EditorState.readOnly.of(true)),
      }),
      parent: document.body,
    });
    view = editor;
    editor.dispatch(setDiagnostics(editor.state, [spellingDiagnostic(["unbounded"])]));
    expect(card(editor, FROM)!.querySelector(".cm-proofread-suggestion")).toBeNull();

    editor.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(false)) });

    const row = card(editor, FROM)!.querySelector<HTMLButtonElement>(
      ".cm-proofread-suggestion",
    )!;
    expect(row.textContent).toBe("unbounded");
    row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.state.doc.toString()).toBe("labels were unbounded here");
  });
});
