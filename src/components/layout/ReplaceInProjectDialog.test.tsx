// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import type { Edit } from "@/lib/index/types";

const mocks = vi.hoisted(() => ({
  apply: vi.fn(
    async (
      _view: unknown,
      edits: readonly unknown[],
      _plannedFor: unknown,
    ): Promise<{
      editedFiles: number;
      editedCount: number;
      unwritten: string[];
      undo?: { readonly edits: readonly Edit[]; readonly texts: Readonly<Record<string, string>> };
    }> => ({
      editedFiles: new Set(edits.map((edit) => (edit as { file: string }).file)).size,
      editedCount: edits.length,
      unwritten: [] as string[],
    }),
  ),
  success: vi.fn(),
  error: vi.fn(),
  open: vi.fn(async () => undefined),
  rebuild: vi.fn(async () => undefined),
}));
vi.mock("@/lib/index/nav", () => ({ applyProjectEdits: mocks.apply }));
vi.mock("@/lib/open-location", () => ({ openProjectLocation: mocks.open }));
vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: () => null }));
vi.mock("@/lib/toast", () => ({ toast: { success: mocks.success, error: mocks.error }, notifyError: mocks.error }));

import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { useReplaceInProject } from "@/store/replace-in-project";
import { ReplaceInProjectDialog } from "./ReplaceInProjectDialog";

const copy = enShell.replaceInProject;

function open(find: string) {
  useReplaceInProject.setState({ request: { projectId: "p", find } });
  render(<ReplaceInProjectDialog />);
}

const editsAsked = () => mocks.apply.mock.calls.at(-1)?.[1] as readonly Edit[];
const textsAsked = () => mocks.apply.mock.calls.at(-1)?.[2] as Readonly<Record<string, string>>;

describe("ReplaceInProjectDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useFilesStore.setState({ projectId: "p", files: { "main.tex": { content: "colour and colours\nColour" } } } as never);
    useIndexStore.setState({ rebuildFromDisk: mocks.rebuild, texts: { "main.tex": "old text", "intro.tex": "a colour here", "notes.md": "no match" } } as never);
  });
  afterEach(() => {
    cleanup();
    useReplaceInProject.setState({ request: null });
  });

  it("lists every match from unsaved text and replaces them all", async () => {
    open("colour");
    const list = screen.getByTestId("replace-matches");
    expect(list).toHaveTextContent("main.tex");
    expect(list).toHaveTextContent("intro.tex");
    expect(list).not.toHaveTextContent("notes.md");
    expect(mocks.rebuild).toHaveBeenCalledOnce();
    await userEvent.type(screen.getByLabelText(copy.replace), "color");
    await userEvent.click(screen.getByRole("button", { name: /^Replace 4/u }));
    expect(editsAsked()).toHaveLength(4);
    expect(textsAsked()).toMatchObject({ "main.tex": "colour and colours\nColour", "intro.tex": "a colour here" });
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(useReplaceInProject.getState().request).toBeNull();
  });

  it("leaves out a file that is not ticked, and follows the options", async () => {
    open("colour");
    await userEvent.click(screen.getByLabelText(/main\.tex/u));
    await userEvent.click(screen.getByRole("button", { name: "Replace 1 match in 1 file" }));
    expect(editsAsked().map((edit) => edit.file)).toEqual(["intro.tex"]);
    cleanup();
    open("colour");
    await userEvent.click(screen.getByLabelText(copy.matchCase));
    await userEvent.click(screen.getByLabelText(copy.wholeWord));
    await waitFor(() => expect(screen.getByRole("button", { name: /^Replace 2/u })).toBeEnabled());
  });

  it("explains a broken expression and does not replace", async () => {
    open("(");
    expect(screen.getByRole("button", { name: copy.submit })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(copy.regex));
    expect(await screen.findByRole("alert")).not.toBeEmptyDOMElement();
    expect(screen.getByRole("button", { name: copy.submit })).toBeDisabled();
  });

  it("can be undone from the message", async () => {
    open("colour");
    await userEvent.type(screen.getByLabelText(copy.replace), "hue");
    await userEvent.click(screen.getByRole("button", { name: /^Replace 4/u }));
    const action = mocks.success.mock.calls[0][1] as { onClick: () => void };
    action.onClick();
    await waitFor(() => expect(mocks.apply).toHaveBeenCalledTimes(2));
    expect(textsAsked()).toEqual({ "main.tex": "hue and hues\nhue", "intro.tex": "a hue here" });
    expect(editsAsked().map((edit) => (edit as { newText?: string; insert?: string }).newText ?? (edit as { insert?: string }).insert)).toEqual(
      expect.arrayContaining(["colour", "Colour"]),
    );
  });

  it("leaves another project alone when Undo is pressed there", async () => {
    open("colour");
    await userEvent.type(screen.getByLabelText(copy.replace), "hue");
    await userEvent.click(screen.getByRole("button", { name: /^Replace 4/u }));
    useFilesStore.setState({ projectId: "q" });
    (mocks.success.mock.calls[0][1] as { onClick: () => void }).onClick();
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(copy.failed.replace("{{files}}", "intro.tex, main.tex")));
    expect(mocks.apply).toHaveBeenCalledOnce();
  });

  it("says how many matches it really replaced", async () => {
    mocks.apply.mockResolvedValueOnce({ editedFiles: 1, editedCount: 3, unwritten: [] });
    open("colour");
    await userEvent.click(screen.getByRole("button", { name: /^Replace 4/u }));
    expect(mocks.success.mock.calls[0][0]).toContain("3 matches in 1 file");
  });

  it("undoes only the edits that applyProjectEdits actually applied", async () => {
    const appliedUndo = {
      edits: [{ file: "main.tex", from: 0, to: 3, newText: "colour" }],
      texts: { "main.tex": "hue and edited\nColour" },
    };
    mocks.apply.mockResolvedValueOnce({ editedFiles: 1, editedCount: 1, unwritten: [], undo: appliedUndo });
    open("colour");
    await userEvent.type(screen.getByLabelText(copy.replace), "hue");
    await userEvent.click(screen.getByRole("button", { name: /^Replace 4/u }));
    (mocks.success.mock.calls[0][1] as { onClick: () => void }).onClick();
    await waitFor(() => expect(mocks.apply).toHaveBeenCalledTimes(2));
    expect(editsAsked()).toEqual(appliedUndo.edits);
    expect(textsAsked()).toEqual(appliedUndo.texts);
  });

  it("names the files that could not be written", async () => {
    mocks.apply.mockResolvedValueOnce({ editedFiles: 1, editedCount: 3, unwritten: ["intro.tex"] });
    open("colour");
    await userEvent.type(screen.getByLabelText(copy.replace), "hue");
    await userEvent.click(screen.getByRole("button", { name: /^Replace 4/u }));
    expect(mocks.error.mock.calls[0][0]).toContain("intro.tex");
  });

  it("opens a match in the editor", async () => {
    open("here");
    await userEvent.click(screen.getByText("a colour", { exact: false }));
    expect(mocks.open).toHaveBeenCalledWith({ path: "intro.tex", range: { from: 9, to: 13 } });
  });

  it("searches for what is typed, in the files that are named", async () => {
    open("");
    expect(screen.getByText(copy.start)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(copy.find), "colour");
    expect(screen.getByTestId("replace-matches")).toHaveTextContent("main.tex");
    await userEvent.type(screen.getByLabelText(copy.files), "intro.tex");
    expect(screen.getByTestId("replace-matches")).not.toHaveTextContent("main.tex");
    expect(screen.getByTestId("replace-matches")).toHaveTextContent("intro.tex");
  });

  it("counts the matches it does not list, and says when there are too many to replace", async () => {
    useFilesStore.setState({ files: {} } as never);
    useIndexStore.setState({ texts: { "a.tex": "xy ".repeat(45) } } as never);
    open("xy");
    expect(screen.getByText("5 more matches")).toBeInTheDocument();
    cleanup();
    useIndexStore.setState({ texts: { "a.tex": "xy ".repeat(5_001) } } as never);
    open("xy");
    expect(screen.getByText(copy.limited.replace("{{count}}", "5000"))).toBeInTheDocument();
  });

  it("stays open when the replacement fails", async () => {
    mocks.apply.mockRejectedValueOnce(new Error("disk full"));
    open("colour");
    await userEvent.click(screen.getByRole("button", { name: /^Replace 4/u }));
    expect(mocks.error).toHaveBeenCalledWith("replace in the project", expect.any(Error));
    expect(useReplaceInProject.getState().request).not.toBeNull();
    expect(screen.getByRole("button", { name: /^Replace 4/u })).toBeEnabled();
  });
});
