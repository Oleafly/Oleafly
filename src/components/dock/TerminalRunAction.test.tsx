// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const launch = vi.hoisted(() => ({ runInTerminal: vi.fn(async () => ({ terminalId: "t1" })) }));
vi.mock("@/lib/terminal-launch", async (original) => ({
  ...(await original<typeof import("@/lib/terminal-launch")>()),
  runInTerminal: launch.runInTerminal,
}));

import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { useFilesStore } from "@/store/files";
import { TerminalRunAction } from "./TerminalRunAction";

beforeAll(async () => {
  await initTestI18n();
});

afterEach(() => {
  cleanup();
  launch.runInTerminal.mockClear();
});

describe("TerminalRunAction", () => {
  it("offers a one-line shell command and types it into a terminal when pressed", () => {
    useFilesStore.setState({ projectId: "p" } as never);
    render(<TerminalRunAction language="bash" source="npm test" />);
    fireEvent.click(screen.getByRole("button", { name: "Run in terminal" }));
    expect(launch.runInTerminal).toHaveBeenCalledWith("npm test");
  });

  it("stays out of the way without a project and for blocks that are not one shell line", () => {
    useFilesStore.setState({ projectId: null } as never);
    const view = render(<TerminalRunAction language="sh" source="ls" />);
    expect(screen.queryByRole("button", { name: "Run in terminal" })).toBeNull();
    useFilesStore.setState({ projectId: "p" } as never);
    view.rerender(<TerminalRunAction language="python" source="print(1)" />);
    expect(screen.queryByRole("button", { name: "Run in terminal" })).toBeNull();
    view.rerender(<TerminalRunAction language="sh" source={"cd a\nls"} />);
    expect(screen.queryByRole("button", { name: "Run in terminal" })).toBeNull();
  });
});
