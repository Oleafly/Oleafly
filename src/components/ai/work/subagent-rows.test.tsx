// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { onHoldChatAnchor } from "@/components/ai/chat-scroll";
import { installIntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import { SubagentCard } from "./subagent-rows";

const subagent = enAi.chat.subagent;

beforeAll(async () => {
  await import("@/components/ui/markdown-renderer");
});

function withScrollHeight(height: number, run: () => void) {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => height });
  try {
    run();
  } finally {
    if (original) Object.defineProperty(HTMLElement.prototype, "scrollHeight", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
  }
}

describe("SubagentCard", () => {
  it("shines the current tool while a subagent runs, with no spinner", () => {
    const { container } = render(
      <SubagentCard entry={{ id: "s1", label: "Survey diffusion", state: "tool", detail: "read_file" }} />,
    );

    const card = container.querySelector('[data-testid="subagent-card"][data-subagent-state="tool"]');
    expect(card).not.toBeNull();
    expect(card?.querySelector(".animate-spin")).toBeNull();
    expect(screen.getByText(subagent.usingTool.replace("{{tool}}", "read_file"))).toHaveClass(
      "ai-shimmer",
      "ai-shimmer-timeline",
    );
    expect(screen.queryByTestId("subagent-output")).toBeNull();
  });

  it("holds the shine while the row is off screen", () => {
    const viewport = installIntersectionObserverStub(() => false);
    try {
      render(<SubagentCard entry={{ id: "s1", label: "Survey", state: "tool" }} />);
      const status = screen.getByText(subagent.working);
      expect(status).not.toHaveClass("ai-shimmer");

      act(() => viewport.setVisible(() => true));

      expect(status).toHaveClass("ai-shimmer");
    } finally {
      viewport.restore();
    }
  });

  it("shows the answer under a finished subagent with no success mark", () => {
    const { container } = render(
      <SubagentCard entry={{ id: "s1", label: "Survey diffusion", state: "done", detail: "Found 3 papers." }} />,
    );

    expect(screen.getByText("Found 3 papers.")).toBeInTheDocument();
    expect(screen.getByText(subagent.finished)).toHaveClass("sr-only");
    expect(container.querySelector(".text-emerald-500, .text-destructive, .ai-shimmer")).toBeNull();
  });

  it("splits the Codex skills budget warning into a notice row", () => {
    render(
      <SubagentCard
        entry={{
          id: "s1",
          label: "Survey diffusion",
          state: "done",
          detail: "Warning: Exceeded skills context budget of 4000 tokens.\nFound 3 papers.",
        }}
      />,
    );

    expect(screen.getByTestId("agent-notice")).toHaveTextContent("Codex could not list all of its skills.");
    expect(screen.getByText("Found 3 papers.")).toBeInTheDocument();
    expect(screen.queryByText(/Exceeded skills context budget/)).toBeNull();
  });

  it("marks an interrupted subagent as stopped and says it never answered", () => {
    const { container } = render(<SubagentCard entry={{ id: "s1", label: "Survey diffusion", state: "interrupted", detail: "" }} />);

    expect(container.querySelector(".lucide-circle-stop")).not.toBeNull();
    expect(screen.getByText(subagent.stopped)).toBeInTheDocument();
    expect(screen.getByText(subagent.stoppedBody)).toBeInTheDocument();
  });

  it("shows the model and expands a long answer in place", () => {
    withScrollHeight(800, () => {
      const held = vi.fn();
      const stop = onHoldChatAnchor(held);
      render(
        <SubagentCard
          entry={{
            id: "s1",
            label: "Codex: review main.tex",
            state: "done",
            detail: "1) Severity: nitpick.\n\n2) Severity: major.",
            runtime: "acp",
            agentId: "codex",
            modelId: "gpt-5.3-codex-spark",
          }}
        />,
      );

      expect(screen.getByTestId("subagent-model")).toHaveTextContent("gpt-5.3-codex-spark");
      expect(screen.getByTestId("subagent-output")).toHaveAttribute("data-expanded", "false");
      const more = screen.getByRole("button", { name: "Show more" });
      expect(more).toHaveAttribute("aria-controls", screen.getByTestId("subagent-output").id);
      fireEvent.click(more);
      stop();

      expect(held).toHaveBeenCalledWith(more);
      expect(screen.getByTestId("subagent-output")).toHaveAttribute("data-expanded", "true");
      expect(screen.getByRole("button", { name: "Show less" })).toBeInTheDocument();
    });
  });

  it("opens the recorded delegated session through the supplied boundary", () => {
    const openSession = vi.fn();
    render(
      <SubagentCard
        entry={{ id: "s1", label: "Survey diffusion", state: "done", sessionId: "acp-session", runtime: "acp" }}
        actions={{ openSession }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: subagent.openTask }));
    expect(openSession).toHaveBeenCalledWith({ threadId: "acp-session", runtime: "acp" });
  });
});

describe("SubagentCard states", () => {
  it("shows the provider logo and the failure body for a failed subagent with no answer", () => {
    const { container } = render(
      <SubagentCard entry={{ id: "s1", label: "Check citations", state: "error", providerId: "openai" }} />,
    );

    expect(screen.getByText(subagent.failed)).toBeInTheDocument();
    expect(screen.getByText(subagent.errorBody)).toBeInTheDocument();
    expect(container.querySelector(".lucide-circle-x.text-destructive")).not.toBeNull();
    expect(container.querySelector(".lucide-bot")).toBeNull();
  });

  it("falls back to a bot icon without an agent or provider", () => {
    const { container } = render(<SubagentCard entry={{ id: "s2", label: "Survey", state: "tool" }} />);

    expect(screen.getByText(subagent.working)).toBeInTheDocument();
    expect(container.querySelector(".lucide-bot")).not.toBeNull();
  });

  it("measures a finished answer once when ResizeObserver is unavailable", () => {
    const previous = globalThis.ResizeObserver;
    Reflect.deleteProperty(globalThis, "ResizeObserver");
    try {
      render(<SubagentCard entry={{ id: "s3", label: "Summarise", state: "done", detail: "Short answer." }} />);
    } finally {
      Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, writable: true, value: previous });
    }

    expect(screen.getByTestId("subagent-output")).toHaveAttribute("data-expanded", "false");
    expect(screen.getByText("Short answer.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
