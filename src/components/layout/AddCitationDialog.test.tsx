// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveCitation: vi.fn(),
  bibtexForHit: vi.fn(),
  addCitation: vi.fn(),
  success: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/features/citation", () => ({
  resolveCitation: mocks.resolveCitation,
  bibtexForHit: mocks.bibtexForHit,
  addCitation: mocks.addCitation,
  suggestedCiteKey: (text: string) => /@\w+\{([^,}\s]+)/u.exec(text)?.[1] ?? null,
  validCiteKey: (key: string) => /^[^\s,{}]+$/u.test(key),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import enResearchTools from "@/i18n/locales/en/researchTools.json" with { type: "json" };
import { cancelWord, confirmWord } from "@/lib/test-utils";
import { useCitationStore } from "@/store/citation";
import { AddCitationDialog } from "./AddCitationDialog";

const copy = enShell.addCitation;

const HIT = {
  title: "Attention is all you need",
  authors: ["Vaswani", "Shazeer", "Parmar", "Uszkoreit"],
  year: "2017",
  venue: "NeurIPS",
};

beforeEach(() => {
  mocks.resolveCitation.mockReset();
  mocks.bibtexForHit.mockReset();
  mocks.addCitation.mockReset();
  mocks.success.mockClear();
  mocks.logError.mockClear();
  useCitationStore.setState({ open: true, target: null });
});

describe("AddCitationDialog", () => {
  it("renders nothing while it is closed", () => {
    useCitationStore.setState({ open: false });
    const { container } = render(<AddCitationDialog />);
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps the privacy note behind an info button next to the title", async () => {
    const user = userEvent.setup();
    render(<AddCitationDialog />);
    const info = screen.getByRole("button", { name: enCommon.labels.about.replace("{{title}}", copy.title) });
    await user.hover(info);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(copy.privacyNote);
  });

  it("offers the example lookups before anything is typed", () => {
    render(<AddCitationDialog />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(copy.title)).toBeInTheDocument();
    expect(screen.getByText(copy.hint)).toBeInTheDocument();
    expect(screen.queryByText(copy.privacyNote)).not.toBeInTheDocument();
    for (const label of [
      copy.examples.doi,
      copy.examples.arxiv,
      copy.examples.title,
    ]) {
      expect(screen.getByText(`${label}:`)).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: copy.lookUp })).toBeDisabled();
  });

  it("looks an example up when the reader picks it", async () => {
    mocks.resolveCitation.mockResolvedValue({ bibtex: "@article{a}" });
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.click(screen.getByText(`${copy.examples.arxiv}:`));
    expect(mocks.resolveCitation).toHaveBeenCalledWith("1706.03762");
    expect(await screen.findByLabelText(copy.citationKey)).toHaveValue("a");
    expect(document.querySelector("code[data-language=bibtex]")).toHaveTextContent("@article{a}");
  });

  it("neither looks up nor closes on the keys an input method uses for a word", async () => {
    render(<AddCitationDialog />);
    const field = screen.getByPlaceholderText(copy.placeholder);
    await userEvent.type(field, "注意");
    confirmWord(field);
    expect(mocks.resolveCitation).not.toHaveBeenCalled();
    cancelWord(field);
    expect(useCitationStore.getState().open).toBe(true);
  });

  it("reports a lookup error", async () => {
    mocks.resolveCitation.mockResolvedValue({ error: "Network unreachable" });
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "10.1/x{Enter}");
    expect(await screen.findByText("Network unreachable")).toBeInTheDocument();
  });

  it("reports an empty result set", async () => {
    mocks.resolveCitation.mockResolvedValue({ hits: [] });
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "nothing");
    await user.click(screen.getByRole("button", { name: copy.lookUp }));
    expect(await screen.findByText(copy.noResults)).toBeInTheDocument();
  });

  it("lists the matches and previews the one the reader picks", async () => {
    mocks.resolveCitation.mockResolvedValue({ hits: [HIT] });
    mocks.bibtexForHit.mockResolvedValue("@inproceedings{vaswani2017}");
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "attention");
    await user.click(screen.getByRole("button", { name: copy.lookUp }));
    expect(
      await screen.findByText(copy.matches_one.replace("{{count}}", "1")),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Attention is all you need/ }));
    expect(await screen.findByText("@inproceedings{vaswani2017}")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: enCommon.actions.cancel }),
    ).toBeInTheDocument();
  });

  it("adds the previewed entry and closes", async () => {
    mocks.resolveCitation.mockResolvedValue({ bibtex: "@article{a}" });
    mocks.addCitation.mockResolvedValue({ key: "a", cite: "\\cite{a}" });
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "10.1/x{Enter}");
    await user.click(await screen.findByRole("button", { name: copy.addAndCite }));
    await waitFor(() => expect(useCitationStore.getState().open).toBe(false));
    expect(mocks.success).toHaveBeenCalledWith(
      copy.added.replace("{{cite}}", "\\cite{a}"),
    );
  });

  it("names just the key when it joined a citation already in the text", async () => {
    mocks.resolveCitation.mockResolvedValue({ bibtex: "@article{a}" });
    mocks.addCitation.mockResolvedValue({ key: "a", cite: "a" });
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "10.1/x{Enter}");
    await user.click(await screen.findByRole("button", { name: copy.addAndCite }));
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(copy.added.replace("{{cite}}", "a")));
  });

  it("shows a thrown add failure inline and lets the reader retry", async () => {
    mocks.resolveCitation.mockResolvedValue({ bibtex: "@article{a}" });
    mocks.addCitation.mockRejectedValue(new Error("main.typ is read-only"));
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "10.1/x{Enter}");
    await user.click(await screen.findByRole("button", { name: copy.addAndCite }));
    expect(
      await screen.findByText(enResearchTools.citationScan.addFailed),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.addAndCite })).toBeEnabled();
    expect(useCitationStore.getState().open).toBe(true);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.logError).toHaveBeenCalledWith("add citation", expect.any(Error));
  });

  it("keeps the preview open when the entry cannot be added", async () => {
    mocks.resolveCitation.mockResolvedValue({ bibtex: "@article{a}" });
    mocks.addCitation.mockResolvedValue({ error: "No bibliography file" });
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "10.1/x{Enter}");
    await user.click(await screen.findByRole("button", { name: copy.addAndCite }));
    expect(await screen.findByText("No bibliography file")).toBeInTheDocument();
    expect(useCitationStore.getState().open).toBe(true);
  });

  it("closes on escape in the search field", async () => {
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    const field = screen.getByPlaceholderText(copy.placeholder);
    await user.type(field, "10.1/x");
    await user.type(field, "{Escape}");
    await waitFor(() => expect(useCitationStore.getState().open).toBe(false));
  });

  it("closes from the cancel button of the preview", async () => {
    mocks.resolveCitation.mockResolvedValue({ bibtex: "@article{a}" });
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "10.1/x{Enter}");
    await user.click(await screen.findByRole("button", { name: enCommon.actions.cancel }));
    await waitFor(() => expect(useCitationStore.getState().open).toBe(false));
  });

  it("closes when the backdrop is used", async () => {
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(copy.close, { selector: "button[aria-hidden]" }));
    await waitFor(() => expect(useCitationStore.getState().open).toBe(false));
  });

  it("names the new key when nothing was written into the editor", async () => {
    mocks.resolveCitation.mockResolvedValue({ bibtex: "@article{b}" });
    mocks.addCitation.mockResolvedValue({ key: "b", cite: null });
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "10.1/y{Enter}");
    await user.click(await screen.findByRole("button", { name: copy.addAndCite }));
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(copy.added.replace("{{cite}}", "b")));
  });

  it("adds to the bibliography without citing when it is opened from a .bib file", async () => {
    mocks.resolveCitation.mockResolvedValue({ bibtex: "@article{a}" });
    mocks.addCitation.mockResolvedValue({ key: "a", cite: null });
    useCitationStore.getState().openFor("refs/library.bib");
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "10.1/x{Enter}");
    expect(await screen.findByText("library.bib")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: copy.addAndCite })).toBeNull();
    await user.click(screen.getByRole("button", { name: copy.addToBib }));
    await waitFor(() =>
      expect(mocks.addCitation).toHaveBeenCalledWith("@article{a}", { bibliography: "refs/library.bib", key: "a", cite: false }),
    );
    expect(mocks.success).toHaveBeenCalledWith(copy.added.replace("{{cite}}", "a"));
  });

  it("adds a pasted BibTeX entry under its own key", async () => {
    mocks.addCitation.mockResolvedValue({ key: "knuth84", cite: null });
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: copy.sourceBibtex }));
    const pasted = "@book{knuth84, title = {The TeXbook}}";
    await user.click(screen.getByLabelText(copy.sourceBibtex));
    await user.paste(pasted);
    expect(screen.getByLabelText(copy.citationKey)).toHaveValue("knuth84");
    await user.click(screen.getByRole("button", { name: copy.addToBib }));
    await waitFor(() => expect(mocks.addCitation).toHaveBeenCalledWith(pasted, { key: "knuth84", cite: false }));
  });

  it("will not add under a key that BibTeX cannot read", async () => {
    mocks.resolveCitation.mockResolvedValue({ bibtex: "@article{a}" });
    render(<AddCitationDialog />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "10.1/x{Enter}");
    const key = await screen.findByLabelText(copy.citationKey);
    await user.clear(key);
    expect(screen.getByRole("button", { name: copy.addAndCite })).toBeDisabled();
    expect(screen.getByRole("button", { name: copy.addToBib })).toBeDisabled();
  });
});
