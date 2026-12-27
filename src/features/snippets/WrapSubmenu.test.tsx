// @vitest-environment jsdom
import { buildLibrary, parseSnippetFile } from "@oleafly/snippets";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";

const mocks = vi.hoisted(() => ({
  view: { state: { selection: { main: { from: 0, to: 4 }, ranges: [{ empty: false }] } }, focus: () => {} },
  inMath: false,
  insert: vi.fn((..._args: unknown[]) => true),
}));
vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: () => mocks.view }));
vi.mock("@/components/editor/wysiwyg/controller", () => ({ isWysiwygActive: () => false, getWysiwygEditor: () => null, getWysiwygInsertions: () => null }));
vi.mock("@oleafly/editor/snippets/runtime", () => ({
  insertSnippet: mocks.insert,
  snippetFitsAt: (_state: unknown, record: { place: string }) => record.place === "any" || (record.place === "math") === mocks.inMath,
}));

import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { wrapsFirst } from "./selection";
import { useSnippetStore } from "./store";
import { WrapSubmenu } from "./WrapSubmenu";

const LIBRARY = buildLibrary({
  files: [
    parseSnippetFile(
      JSON.stringify({
        plain: { name: "Plain", body: "\\ldots" },
        frame: { name: "Frame", body: "\\fbox{$SELECTION}", languages: ["latex"], where: "text" },
        highlight: { name: "Highlight", body: "\\hl{$SELECTION}", languages: ["latex"], where: "text", keys: "Shift-F1" },
        often: { name: "Used often", body: "\\emph{$SELECTION}", languages: ["latex"] },
        brace: { name: "Underbrace", body: "\\underbrace{$SELECTION}", languages: ["latex"], where: "math" },
        callout: { name: "Callout", body: "::: x\n$SELECTION\n:::", languages: ["quarto"] },
      }),
      "mine",
      "user",
    ),
  ],
  disabledCollections: new Set(),
  overrides: [],
  disabledRegex: new Set(),
});

async function openMenu(): Promise<string[]> {
  render(
    <ContextMenu>
      <ContextMenuTrigger>
        <div data-testid="document" />
      </ContextMenuTrigger>
      <ContextMenuContent>
        <WrapSubmenu />
      </ContextMenuContent>
    </ContextMenu>,
  );
  fireEvent.contextMenu(screen.getByTestId("document"));
  fireEvent.keyDown(await screen.findByTestId("context-wrap"), { key: "ArrowRight" });
  await screen.findByRole("menuitem", { name: "Insert a snippet" });
  await waitFor(() => expect(screen.getAllByRole("separator")).not.toHaveLength(0));
  return screen.getAllByRole("menuitem").map((item) => item.textContent ?? "").slice(1);
}

beforeEach(() => {
  mocks.insert.mockClear();
  mocks.inMath = false;
  mocks.view.state.selection.ranges = [{ empty: false }];
  useFilesStore.setState({ activePath: "main.tex", mainDoc: "main.tex" });
  useSnippetStore.setState({ library: LIBRARY, useCounts: { often: 3 } });
});

describe("Wrap with", () => {
  it("lists the wraps for the text at the cursor, those in use first, and wraps with the one chosen", async () => {
    expect(await openMenu()).toEqual(["Used often", "HighlightShift+F1", "Frame", "Insert a snippet"]);
    fireEvent.click(screen.getByRole("menuitem", { name: /Highlight/u }));
    await waitFor(() => expect(mocks.insert).toHaveBeenCalledWith(mocks.view, LIBRARY.byId("highlight"), 0, 4, "palette"));
  });

  it("leads to every snippet", async () => {
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Insert a snippet" }));
    expect(useSettingsStore.getState().searchOpen).toBe(true);
    useSettingsStore.getState().setSearchOpen(false);
  });
});

describe("wrapsFirst", () => {
  const names = () => wrapsFirst(LIBRARY.records).map(({ name }) => name);

  it("puts them first only while text is selected, and by place and document", () => {
    expect(names().slice(0, 4)).toEqual(["Used often", "Highlight", "Frame", "Plain"]);
    mocks.inMath = true;
    expect(names().slice(0, 3)).toEqual(["Used often", "Underbrace", "Plain"]);
    useFilesStore.setState({ activePath: "paper.qmd" });
    expect(names()[0]).toBe("Callout");
    useFilesStore.setState({ activePath: "notes.md" });
    expect(names()[0]).toBe("Plain");
    mocks.view.state.selection.ranges = [{ empty: true }];
    useFilesStore.setState({ activePath: "main.tex" });
    expect(names()[0]).toBe("Plain");
  });
});
