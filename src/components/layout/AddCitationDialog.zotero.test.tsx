// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { setEditorView } from "@oleafly/editor";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ZoteroHit } from "@oleafly/backend-port";

const mocks = vi.hoisted(() => ({
  hits: [] as ZoteroHit[],
  ensure: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/components/zotero/use-zotero-search", () => ({
  useZoteroSearch: (query: string) => ({ hits: query ? mocks.hits : [], pending: false }),
}));
vi.mock("@/features/zotero-cite", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/zotero-cite")>()),
  ensureZoteroEntries: mocks.ensure,
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error, info: vi.fn() },
}));

import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useCitationStore } from "@/store/citation";
import { useZoteroLibraryStore } from "@/store/zotero-library";
import { useFilesStore } from "@/store/files";
import { AddCitationDialog } from "./AddCitationDialog";
import { stubRangeGeometry } from "../../../packages/editor/src/test-geometry";

stubRangeGeometry();

const copy = enShell.addCitation;

const COX: ZoteroHit = {
  library: "user",
  itemKey: "COX1972R",
  citationKey: "cox1972regression",
  keySource: "bbt",
  title: "Regression Models and <i>Life-Tables</i> &amp; Discussion",
  authors: ["Cox"],
  authorCount: 1,
  year: "1972",
  itemType: "journalArticle",
  dateModified: "2024-01-01T00:00:00Z",
  score: 1,
};

function editor(path: string, marked: string): EditorView {
  const at = marked.indexOf("|");
  const view = new EditorView({
    state: EditorState.create({ doc: marked.slice(0, at) + marked.slice(at + 1), selection: { anchor: at } }),
    parent: document.body,
  });
  useFilesStore.setState({ projectId: "zotero-dialog", activePath: path, engine: LATEX_ENGINE, engineLoaded: true });
  setEditorView(view);
  return view;
}

beforeEach(() => {
  mocks.hits = [COX];
  mocks.ensure.mockReset().mockResolvedValue({ added: ["cox1972regression"], reused: [], bibPath: "refs.bib" });
  mocks.success.mockClear();
  useCitationStore.setState({ open: true, target: null });
  useZoteroLibraryStore.setState({
    status: { itemCount: 12, local: { state: "ready", bbtVersion: "7.0" }, web: "off", bbtSeen: true, generation: 1 } as never,
  });
});

afterEach(() => {
  setEditorView(null);
  document.body.replaceChildren();
  useFilesStore.setState({ projectId: null, activePath: null });
  useZoteroLibraryStore.setState({ status: null });
});

async function searchZotero(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.click(screen.getByRole("radio", { name: copy.sourceZotero }));
  await user.type(screen.getByPlaceholderText(copy.zoteroPlaceholder), text);
}

describe("AddCitationDialog with Zotero", () => {
  it("keeps the search field free of autocorrect and capitalisation", () => {
    editor("main.tex", "See |");
    render(<AddCitationDialog />);
    const field = screen.getByPlaceholderText(copy.placeholder);
    expect(field).toHaveAttribute("autocomplete", "off");
    expect(field).toHaveAttribute("autocorrect", "off");
    expect(field).toHaveAttribute("autocapitalize", "off");
    expect(field).toHaveAttribute("spellcheck", "false");
  });

  it("shows library titles as plain text", async () => {
    editor("main.tex", "See |");
    render(<AddCitationDialog />);
    await searchZotero(userEvent.setup(), "cox");
    const row = await screen.findByRole("button", { name: /cox1972regression/u });
    expect(row).toHaveTextContent("Regression Models and Life-Tables & Discussion");
    expect(row.textContent).not.toMatch(/<\/?i>|&amp;/u);
  });

  it("adds a library item to the cite list the caret is in", async () => {
    const view = editor("main.tex", "See \\cite{efron1979bootstrap,benjamini1995controlling|} now.");
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await searchZotero(user, "cox");
    await user.click(await screen.findByRole("button", { name: /cox1972regression/u }));
    await waitFor(() => expect(useCitationStore.getState().open).toBe(false));
    expect(view.state.doc.toString()).toBe("See \\cite{efron1979bootstrap,benjamini1995controlling,cox1972regression} now.");
    expect(mocks.ensure).toHaveBeenCalledWith(
      [expect.objectContaining({ key: "cox1972regression" })],
      expect.anything(),
    );
    expect(mocks.success).toHaveBeenCalledWith(copy.added.replace("{{cite}}", "cox1972regression"));
  });

  it("names the whole citation when it writes one in prose", async () => {
    const view = editor("main.tex", "See |.");
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await searchZotero(user, "cox");
    await user.click(await screen.findByRole("button", { name: /cox1972regression/u }));
    await waitFor(() => expect(useCitationStore.getState().open).toBe(false));
    expect(view.state.doc.toString()).toBe("See \\cite{cox1972regression}.");
    expect(mocks.success).toHaveBeenCalledWith(copy.added.replace("{{cite}}", "\\cite{cox1972regression}"));
  });

  it("adds a library item to the .bib file it was opened from without citing it", async () => {
    const view = editor("refs.bib", "@misc{x}|");
    useCitationStore.getState().openFor("refs.bib");
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await searchZotero(user, "cox");
    await user.click(await screen.findByRole("button", { name: /cox1972regression/u }));
    await waitFor(() => expect(useCitationStore.getState().open).toBe(false));
    const [, options] = mocks.ensure.mock.calls[0];
    await expect(options.chooseBibliography(["a.bib", "refs.bib"])).resolves.toBe("refs.bib");
    expect(view.state.doc.toString()).toBe("@misc{x}");
    expect(mocks.success).toHaveBeenCalledWith(copy.added.replace("{{cite}}", "cox1972regression"));
  });

  it("stays open and says why when the library item cannot be added", async () => {
    editor("refs.bib", "|");
    mocks.ensure.mockResolvedValue({ added: [], reused: [], bibPath: null, error: "refs.bib is read-only" });
    useCitationStore.getState().openFor("refs.bib");
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await searchZotero(user, "cox");
    await user.click(await screen.findByRole("button", { name: /cox1972regression/u }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(useCitationStore.getState().open).toBe(true);
    mocks.ensure.mockRejectedValue(new Error("disk full"));
    await user.click(screen.getByRole("button", { name: /cox1972regression/u }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(2));
  });
});
