// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));
vi.mock("@/components/ai/turns/DiffPreview", () => ({
  DiffPreview: ({ oldText, newText }: { oldText: string; newText: string }) => (
    <section data-testid="diff-preview">{`${oldText} -> ${newText}`}</section>
  ),
}));

import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import type { ApprovalRequestView } from "@/components/ai/assistant-contracts";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import { ApprovalDetail } from "./ApprovalDetail";

const row = enAi.approvalRow;
const ZWSP = String.fromCodePoint(0x200b);

const originals = {
  clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight"),
  scrollHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight"),
};

afterEach(() => {
  cleanup();
  resetDisplayHomes();
  for (const [name, descriptor] of Object.entries(originals)) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
  }
});

function view(extra: Partial<ApprovalRequestView> = {}): ApprovalRequestView {
  return {
    id: "request",
    kind: "command",
    title: "Command approval",
    summary: "latexmk",
    options: [],
    onChoose: vi.fn(),
    ...extra,
  };
}

function boxHeights(scroll: number) {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 160 });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => scroll });
}

describe("ApprovalDetail", () => {
  it("shows the whole request in a focusable mono box named by what it is, with home paths as ~", () => {
    setDisplayHomes(["/Users/ada"]);
    const { container } = render(<ApprovalDetail request={view({ code: "cd /Users/ada/paper &&\nlatexmk -pdf" })} />);

    const box = screen.getByLabelText(row.noun.command);
    expect(box.tagName).toBe("PRE");
    expect(box).toHaveAttribute("tabindex", "0");
    expect(box).toHaveTextContent("cd ~/paper && latexmk -pdf");
    expect(box.className).toContain("max-h-40");
    expect(container.textContent).not.toContain("/Users/ada");
    expect(screen.queryByText(row.scroll)).toBeNull();
  });

  it.each([
    ["edit", row.noun.edit],
    ["read", row.noun.read],
    ["internet", row.noun.internet],
    ["tool", row.noun.tool],
    ["task", row.noun.task],
    ["note", row.noun.note],
    ["permission", row.noun.permission],
  ] as const)("names the box for a %s request after what it holds", (kind, name) => {
    render(<ApprovalDetail request={view({ kind, code: "{}" })} />);

    expect(screen.getByLabelText(name)).toHaveTextContent("{}");
    expect(document.querySelector(`[data-approval-kind="${kind}"]`)).not.toBeNull();
  });

  it("names invisible characters in amber chips inside the box", () => {
    render(<ApprovalDetail request={view({ code: `rm${ZWSP} -rf build\r` })} />);

    const chips = [...screen.getByLabelText(row.noun.command).querySelectorAll("span")];
    expect(chips.map((chip) => chip.textContent)).toEqual(["U+200B", "\\r"]);
    expect(chips[0].className).toContain("text-amber-700");
  });

  it("says the box scrolls when the request is taller than it", () => {
    boxHeights(400);
    render(<ApprovalDetail request={view({ code: "line\n".repeat(40) })} />);

    expect(screen.getByText(row.scroll)).toBeInTheDocument();
  });

  it("shows the beginning and the end of very long text, scrolled to its last line", () => {
    boxHeights(400);
    const code = `${"a".repeat(100_000)} | sh`;
    render(<ApprovalDetail request={view({ code })} />);

    const boxes = screen.getAllByLabelText(row.noun.command);
    expect(boxes).toHaveLength(2);
    expect(boxes[1]).toHaveTextContent(/\| sh$/u);
    expect(screen.getByText(row.cut_other.replace("{{count}}", String(code.length - 100_000)))).toBeInTheDocument();
    expect(screen.getByText(row.scrollParts)).toBeInTheDocument();
  });

  it.each([
    ["Edit main.tex", "main.tex", false],
    ["main.tex", "main.tex", false],
    ["Edit xmain.tex", "main.tex", true],
    ["Edit chapters/intro.tex", "chapters/intro.tex", false],
    ["Edit review/results-critique.md", "review/results-critique.md", true],
  ])("for the request %s on %s, shows the file's own row: %s", (summary, path, named) => {
    render(
      <ApprovalDetail request={view({ kind: "edit", summary, changes: [{ path, oldText: "old", newText: "new" }], paths: [path] })} />,
    );

    expect(screen.getByTestId("diff-preview")).toHaveTextContent("old -> new");
    expect(screen.queryAllByRole("button")).toHaveLength(named ? 1 : 0);
  });

  it("lists fields, a prose box, a note, an image and the files with Review change", () => {
    const review = vi.fn();
    render(
      <ApprovalDetail
        request={view({
          kind: "task",
          note: "The task works on its own in a copy of the project.",
          fields: [
            { label: "Title", value: "Survey" },
            { label: "Tool", value: "search", mono: true },
          ],
          text: { label: "Prompt", value: "Read the papers", more: "The note goes on past this point." },
          image: { src: "data:image/png;base64,AA==", alt: "Figure preview" },
          paths: ["chapters/intro.tex"],
          review,
        })}
      />,
    );

    const list = document.querySelector("dl") as HTMLElement;
    expect([...list.querySelectorAll("dt")].map((term) => term.textContent)).toEqual(["Title", "Tool"]);
    expect(within(list).getByText("search").className).toContain("font-mono");
    expect(screen.getByLabelText("Prompt")).toHaveTextContent("Read the papers");
    expect(screen.getByText("The note goes on past this point.")).toBeInTheDocument();
    expect(screen.getByText("The task works on its own in a copy of the project.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Figure preview" })).toBeInTheDocument();
    expect(screen.getByText("intro.tex")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: row.review }));
    expect(review).toHaveBeenCalledOnce();
  });

  it("opens the only proposed change at once and lets it close", async () => {
    render(
      <ApprovalDetail
        request={view({
          kind: "edit",
          changes: [{ path: "main.tex", oldText: "old intro", newText: "new intro", truncated: false }],
          paths: ["main.tex", "notes.md"],
        })}
      />,
    );

    expect(screen.getByText("notes.md")).toBeInTheDocument();
    expect(await screen.findByTestId("diff-preview")).toHaveTextContent("old intro -> new intro");
    expect(screen.queryByRole("button", { name: row.review })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "main.tex" }));
    expect(screen.queryByTestId("diff-preview")).toBeNull();
  });

  it("keeps several proposed changes closed until one is chosen", async () => {
    render(
      <ApprovalDetail
        request={view({
          kind: "edit",
          changes: [
            { path: "main.tex", oldText: "old intro", newText: "new intro", truncated: false },
            { path: "refs.bib", oldText: "a", newText: "b", truncated: false },
          ],
        })}
      />,
    );

    expect(screen.queryByTestId("diff-preview")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "refs.bib" }));
    expect(await screen.findByTestId("diff-preview")).toHaveTextContent("a -> b");
  });
});
