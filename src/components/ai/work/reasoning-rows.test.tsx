// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { clearExpansionState } from "@/components/ai/activity/expansion-state";
import { onHoldChatAnchor } from "@/components/ai/chat-scroll";
import { installIntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import { InterimTextRow, ReasoningRow } from "./reasoning-rows";

const timeline = enAi.chat.timeline;

beforeAll(async () => {
  await import("@/components/ui/markdown-renderer");
});

afterEach(() => {
  clearExpansionState();
});

describe("AI chat overflow surfaces", () => {
  it("wraps expanded reasoning as instant plain text, not heavy markdown", () => {
    render(<ReasoningRow text="**Exploring Project Contents**" />);

    fireEvent.click(screen.getByRole("button"));

    const body = screen.getByTestId("reasoning-text");
    expect(body).toHaveClass("overflow-x-hidden", "overflow-y-auto", "break-words", "max-h-96");
    expect(body.querySelector("strong")).toBeNull();
    expect(body).toHaveTextContent("**Exploring Project Contents**");
  });

  it("keeps active reasoning as plain text until streaming completes", () => {
    render(<ReasoningRow text="**Exploring Project Contents**" active />);

    fireEvent.click(screen.getByRole("button", { name: timeline.thinking }));

    const body = screen.getByTestId("reasoning-text");
    expect(body.querySelector("strong")).toBeNull();
    expect(body).toHaveTextContent("**Exploring Project Contents**");
  });
});

describe("ReasoningRow states", () => {
  it("hides a finished block with no text and labels a settled one with its first line", () => {
    const { container, rerender } = render(<ReasoningRow text="   " />);
    expect(container).toBeEmptyDOMElement();

    rerender(<ReasoningRow text={"**Checking the lemma**\n\nThe bound holds for n > 2."} durationMs={1_400} />);
    expect(screen.getByRole("button", { name: "Checking the lemma" })).toBeInTheDocument();
    rerender(<ReasoningRow text="It works. Then the proof follows." />);
    expect(screen.getByRole("button", { name: "It works." })).toBeInTheDocument();
    expect(container.querySelector("[data-reasoning-block]")).toHaveAttribute("data-reasoning-status", "completed");
  });

  it("says how long it thought once opened", () => {
    render(<ReasoningRow text="Checked the lemma." durationMs={1_400} />);
    fireEvent.click(screen.getByRole("button", { name: "Checked the lemma." }));
    expect(screen.getByRole("button", { name: timeline.thoughtFor.replace("{{duration}}", "1.4s") })).toBeInTheDocument();
  });

  it("falls back to Thought when it has no timing", () => {
    render(<ReasoningRow text="Checked." />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button", { name: enAi.chat.reasoning.label })).toBeInTheDocument();
  });

  it("shows an open block as the live Thinking row with the sweep", () => {
    const { container } = render(<ReasoningRow text="" active />);

    const block = container.querySelector("[data-reasoning-block]");
    expect(block).toHaveAttribute("data-reasoning-status", "running");
    expect(block?.querySelector(".ai-shimmer-overlay")).toHaveTextContent(timeline.thinking);
    expect(block?.querySelector(".ai-shimmer-overlay")).toHaveAttribute("aria-hidden", "true");
    expect(block?.querySelector(".ai-shimmer-icon.ai-shimmer-timeline")).not.toBeNull();
  });

  it("stops the sweep while the row is off screen", () => {
    const viewport = installIntersectionObserverStub(() => false);
    try {
      const { container } = render(<ReasoningRow text="" active />);
      expect(container.querySelector(".ai-shimmer-overlay")).toBeNull();

      act(() => viewport.setVisible(() => true));

      expect(container.querySelector(".ai-shimmer-overlay")).not.toBeNull();
    } finally {
      viewport.restore();
    }
  });

  it("follows the newest text while an open block streams, until the reader scrolls up", () => {
    const { rerender } = render(<ReasoningRow text="First thought." active />);
    fireEvent.click(screen.getByRole("button", { name: timeline.thinking }));
    const body = screen.getByTestId("reasoning-text");
    Object.defineProperty(body, "scrollHeight", { configurable: true, value: 640 });
    Object.defineProperty(body, "clientHeight", { configurable: true, value: 200 });

    rerender(<ReasoningRow text="First thought. Second thought." active />);
    expect(body.scrollTop).toBe(640);

    body.scrollTop = 100;
    fireEvent.scroll(body);
    rerender(<ReasoningRow text="First thought. Second thought. Third." active />);
    expect(body.scrollTop).toBe(100);

    body.scrollTop = 440;
    fireEvent.scroll(body);
    rerender(<ReasoningRow text="First thought. Second thought. Third. Fourth." active />);
    expect(body.scrollTop).toBe(640);
  });

  it("holds its row in place before it opens", () => {
    const held = vi.fn();
    const stop = onHoldChatAnchor(held);
    render(<ReasoningRow text="Checked." expansionKey="chat:r" />);

    fireEvent.click(screen.getByRole("button"));
    stop();

    expect(held).toHaveBeenCalledWith(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button")).toHaveAttribute("aria-controls", screen.getByTestId("reasoning-text").id);
  });
});

describe("assistant message text selection", () => {
  it("lets the reader select an open reasoning trace", () => {
    render(<ReasoningRow text="Check the log for undefined references." />);

    fireEvent.click(screen.getByRole("button"));

    const trace = screen.getByText("Check the log for undefined references.").closest(".select-text");
    expect(trace).not.toBeNull();
    expect(trace).toHaveAttribute("data-select-all-scope");
  });
});

describe("home paths in chat messages", () => {
  beforeEach(() => {
    setDisplayHomes(["/Users/ada"]);
  });

  afterEach(() => resetDisplayHomes());

  it("shows home paths in the agent's reasoning as ~", () => {
    render(<ReasoningRow text="Reading /Users/ada/.oleafly/projects/p/main.tex" />);
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByText("Reading ~/.oleafly/projects/p/main.tex")).toBeInTheDocument();
  });

  it("shows home paths in the agent's commentary as ~, but not inside code", () => {
    render(<InterimTextRow text={"Saved /Users/ada/paper/main.tex\n\n```\n/Users/ada/raw\n```"} />);

    const row = document.querySelector("[data-interim-text]");
    expect(row).toHaveTextContent("Saved ~/paper/main.tex");
    expect(row).toHaveTextContent("/Users/ada/raw");
  });
});
