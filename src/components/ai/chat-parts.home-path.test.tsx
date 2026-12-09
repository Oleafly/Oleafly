// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type PathResolver, PathResolverProvider } from "@/components/ui/path-resolver";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import { MessageItem } from "./chat-parts";

const REPLY = [
  'I updated /Users/ada/.oleafly/projects/p/main.tex; the old copy is at "/Users/ada/.oleafly/projects/p/old.tex".',
  "",
  "```bash",
  'cp "/Users/ada/My Docs/a.tex" .',
  "```",
].join("\n");

beforeAll(async () => {
  await import("@/components/ui/markdown-renderer");
});

describe("home paths in chat messages", () => {
  const writeText = vi.fn(async () => {});

  beforeEach(() => {
    setDisplayHomes(["/Users/ada"]);
    writeText.mockClear();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  });

  afterEach(() => resetDisplayHomes());

  it("shows an assistant reply with ~ but copies the real text", async () => {
    const { container } = render(<MessageItem msg={{ role: "assistant", content: REPLY }} />);
    const prose = await waitFor(() => {
      const paragraph = container.querySelector(".chat-markdown p");
      expect(paragraph).not.toBeNull();
      return paragraph as HTMLElement;
    });

    expect(prose.textContent).toBe(
      'I updated ~/.oleafly/projects/p/main.tex; the old copy is at "~/.oleafly/projects/p/old.tex".',
    );
    expect(container.querySelector("del")).toBeNull();
    expect(container.querySelector("pre")?.textContent).toContain('cp "/Users/ada/My Docs/a.tex" .');

    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    expect(writeText).toHaveBeenCalledWith(REPLY);
  });

  it("leaves what the user typed as written", async () => {
    const { container } = render(
      <MessageItem msg={{ role: "user", content: "Open /Users/ada/notes" }} />,
    );
    await waitFor(() => expect(container.textContent).toContain("Open /Users/ada/notes"));
  });
});

describe("path chips in chat messages", () => {
  const resolver: PathResolver = {
    resolve: (text) => (text === "chapters/intro.tex" ? { path: "chapters/intro.tex", kind: "file" } : null),
    open: vi.fn(),
  };

  it("turns a project path the assistant names into a chip and leaves the rest as code", async () => {
    const { container } = render(
      <PathResolverProvider resolver={resolver}>
        <MessageItem msg={{ role: "assistant", content: "Edited `chapters/intro.tex` and `nowhere.tex`." }} />
      </PathResolverProvider>,
    );

    const chip = await screen.findByRole("button", { name: "intro.tex" });
    expect(chip.closest(".chat-markdown")).not.toBeNull();
    expect(container.querySelector(".chat-markdown code")).toHaveTextContent("nowhere.tex");
  });

  it("never chips the code in what the user wrote", async () => {
    const { container } = render(
      <PathResolverProvider resolver={resolver}>
        <MessageItem msg={{ role: "user", content: "Look at `chapters/intro.tex` please." }} />
      </PathResolverProvider>,
    );

    await waitFor(() => expect(container.querySelector(".chat-markdown code")).toHaveTextContent("chapters/intro.tex"));
    expect(screen.queryByRole("button", { name: "intro.tex" })).toBeNull();
  });
});
