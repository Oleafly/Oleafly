// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), view: null as EditorView | null }));
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<object>()), invoke: mocks.invoke }));
vi.mock("./cm/controller", () => ({ getEditorView: () => mocks.view }));

import { SynonymsMenu } from "./SynonymsMenu";

function open(doc: string, cursor: number) {
  mocks.view = new EditorView({ state: EditorState.create({ doc, selection: { anchor: cursor } }) });
  render(
    <ContextMenu>
      <ContextMenuTrigger>
        <span data-testid="surface" />
      </ContextMenuTrigger>
      <ContextMenuContent>
        <SynonymsMenu />
      </ContextMenuContent>
    </ContextMenu>,
  );
  fireEvent.contextMenu(screen.getByTestId("surface"));
}

async function openSubmenu() {
  const trigger = await screen.findByTestId("context-synonyms");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowRight" });
}

describe("SynonymsMenu", () => {
  beforeEach(() => mocks.invoke.mockReset());

  it("lists synonyms by meaning and replaces the word", async () => {
    mocks.invoke.mockResolvedValue({
      available: true,
      meanings: [
        { kind: "noun", words: ["dwelling", "home"] },
        { kind: "verb", words: ["shelter"] },
      ],
    });
    open("A House here", 4);
    await openSubmenu();
    const words = await screen.findAllByTestId("synonym");
    expect(words.map((word) => word.textContent)).toEqual(["dwelling", "home", "shelter"]);
    expect(screen.getByText("verb")).toBeInTheDocument();
    expect(mocks.invoke).toHaveBeenCalledWith("word_synonyms", { locale: expect.any(String), word: "House" });
    fireEvent.click(words[1]);
    await waitFor(() => expect(mocks.view?.state.doc.toString()).toBe("A Home here"));
  });

  it("offers to add a file when the language has no thesaurus", async () => {
    mocks.invoke.mockResolvedValue({ available: false, meanings: [] });
    open("Das Haus", 5);
    await openSubmenu();
    expect(await screen.findByTestId("synonyms-add-file")).toBeInTheDocument();
    expect(screen.getByTestId("synonyms-none")).toHaveTextContent("English");
  });

  it("says when a word has no synonyms", async () => {
    mocks.invoke.mockResolvedValue({ available: true, meanings: [] });
    open("The zzxq", 5);
    await openSubmenu();
    expect(await screen.findByTestId("synonyms-none")).toHaveTextContent("zzxq");
    expect(screen.queryByTestId("synonyms-add-file")).toBeNull();
  });

  it("is not there without a word", () => {
    open("a + b", 2);
    expect(screen.queryByTestId("context-synonyms")).toBeNull();
  });
});
