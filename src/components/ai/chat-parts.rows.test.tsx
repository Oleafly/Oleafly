// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { INLINE_PILL_BLUE, INLINE_PILL_TEAL_BORDERED } from "@/components/ui/inline-token";
import { type PathResolver, PathResolverProvider } from "@/components/ui/path-resolver";
import { MessageItem } from "./chat-parts";

beforeAll(async () => {
  await import("@/components/ui/markdown-renderer");
});

const SENT = {
  role: "user" as const,
  content: "/proofread check @main.tex and @refs.bib",
  skillId: "proofread",
  mentions: ["main.tex", "refs.bib"],
};

function classes(value: string): string[] {
  return value.split(/\s+/u).filter(Boolean).sort();
}

describe("user message chips", () => {
  it("marks the skill command and the file mentions inside a sent message as pills", () => {
    const { container } = render(<MessageItem msg={SENT} />);

    const tokens = [...container.querySelectorAll("[data-token]")].map((node) => [
      node.getAttribute("data-token"),
      node.textContent,
    ]);
    expect(tokens).toEqual([
      ["skill", "/proofread"],
      ["text", " check "],
      ["mention", "@main.tex"],
      ["text", " and "],
      ["mention", "@refs.bib"],
    ]);
    expect(container.querySelector('[data-token="text"]')?.className).toBe("");
    expect(classes(container.querySelector('[data-token="skill"]')?.className ?? "")).toEqual(classes(INLINE_PILL_BLUE));
    expect(classes(container.querySelector('[data-token="mention"]')?.className ?? "")).toEqual(
      classes(INLINE_PILL_TEAL_BORDERED),
    );
  });

  it("draws a mention the project can resolve as a path chip that opens it", () => {
    const open = vi.fn();
    const resolver: PathResolver = {
      resolve: (text) => (text === "main.tex" ? { path: "main.tex", kind: "file" } : null),
      open,
    };
    const { container } = render(
      <PathResolverProvider resolver={resolver}>
        <MessageItem msg={SENT} />
      </PathResolverProvider>,
    );

    const chip = screen.getByRole("button", { name: "main.tex" });
    expect(chip.closest('[data-token="mention"]')).not.toBeNull();
    fireEvent.click(chip);
    expect(open).toHaveBeenCalledWith({ path: "main.tex", kind: "file" });
    const unresolved = [...container.querySelectorAll('[data-token="mention"]')].at(-1);
    expect(unresolved).toHaveTextContent("@refs.bib");
    expect(classes(unresolved?.className ?? "")).toEqual(classes(INLINE_PILL_TEAL_BORDERED));
  });

  it("falls back to the plain bubble when the recorded mentions no longer appear", () => {
    const { container } = render(
      <MessageItem msg={{ role: "user", content: "Please check the intro", mentions: ["intro.tex"] }} />,
    );

    expect(container.querySelector("[data-token]")).toBeNull();
    expect(screen.getByText("Please check the intro")).toBeInTheDocument();
  });
});

describe("MessageItem rows", () => {
  it("lists every attachment, including two files with the same name", () => {
    render(
      <MessageItem
        msg={{
          role: "user",
          content: "See attached",
          attachments: [
            { name: "figure.png", mediaType: "image/png", data: "a" },
            { name: "figure.png", mediaType: "image/png", data: "b" },
            { name: "notes.txt", mediaType: "text/plain", data: "c" },
          ],
        } as never}
      />,
    );

    expect(screen.getAllByText("figure.png")).toHaveLength(2);
    expect(screen.getByText("notes.txt")).toBeInTheDocument();
  });

  it("drops a timestamp that is not a valid date", () => {
    const { container } = render(
      <MessageItem msg={{ role: "assistant", content: "Odd clock", createdAt: Number.NaN }} />,
    );

    expect(container.querySelector("time")).toBeNull();
    expect(screen.getByText("Odd clock")).toBeInTheDocument();
  });

  it("hands the work rows the call whose approval waits", () => {
    const { container } = render(
      <MessageItem
        live
        approvalWaiting
        approvalWaitingId="push"
        msg={{
          id: "waits",
          role: "assistant",
          content: "",
          toolCalls: [
            { id: "rm", name: "run_command", status: "running", input: JSON.stringify({ command: "rm -rf build" }) },
            { id: "push", name: "run_command", status: "running", input: JSON.stringify({ command: "git push" }) },
          ],
        }}
      />,
    );

    const waiting = container.querySelectorAll('[data-tool-waiting="true"]');
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toHaveTextContent("git push");
  });
});
