// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createRef, type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { AssistantPanel } from "@/components/ai/AssistantPanel";
import type { AssistantLayoutParts } from "@/components/ai/assistant-scope";
import { Markdown } from "@/components/ui/markdown";
import { installIntersectionObserverStub, type IntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import { useFilesStore } from "@/store/files";

class QuietResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let observers: IntersectionObserverStub;

function parts(timeline: ReactNode): AssistantLayoutParts {
  return {
    working: false,
    hasMessages: true,
    scrollRef: createRef<HTMLDivElement>(),
    onScroll: () => {},
    composer: null,
    dialogs: null,
    newChat: () => {},
    openHistory: () => {},
    stop: () => {},
    chatCount: 1,
    setup: null,
    runtime: "built-in",
    phase: "idle",
    label: "AI assistant",
    header: { title: "Review", untitledLabel: "New chat", menu: [], actions: [] },
    timeline,
  };
}

beforeAll(async () => {
  await initTestI18n();
  await import("@/components/ui/markdown-renderer");
  await import("./TerminalRunAction");
});

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", QuietResizeObserver);
  observers = installIntersectionObserverStub();
  useFilesStore.setState({ projectId: "paper" } as never);
});

afterEach(() => {
  cleanup();
  observers.restore();
  vi.unstubAllGlobals();
  useFilesStore.setState({ projectId: null } as never);
});

describe("Run in terminal in the assistant panel", () => {
  it("is offered beside Copy on a one-line shell block of the conversation", async () => {
    render(<AssistantPanel parts={parts(<Markdown>{["```sh", "npm test", "```"].join("\n")}</Markdown>)} />);
    expect(await screen.findByRole("button", { name: "Run in terminal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  });
});
