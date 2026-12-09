// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import type { AvailableToolGroup } from "@/lib/ai-tool-availability";

const toastError = vi.fn();
const logError = vi.fn(async (_scope: string, _detail: unknown) => {});
const broken = vi.hoisted(() => ({ current: false }));

vi.mock("@/lib/toast", () => ({
  toast: { error: (message: string) => toastError(message) },
}));

vi.mock("@/lib/log", () => ({
  logError: (scope: string, detail: unknown) => logError(scope, detail),
}));

vi.mock("@/components/ai/header/tools-count", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ai/header/tools-count")>();
  return {
    ...actual,
    useToolCount: (groups: readonly AvailableToolGroup[]) => {
      if (broken.current) throw new Error("tool list broke");
      return actual.useToolCount(groups);
    },
  };
});

import { LazyAiToolsDialog } from "./LazyAiToolsDialog";

const GROUPS: AvailableToolGroup[] = [
  { id: "project", kind: "project", tools: [{ name: "compile", description: "" }] },
];

afterEach(() => {
  cleanup();
  broken.current = false;
  toastError.mockClear();
  logError.mockClear();
});

describe("LazyAiToolsDialog", () => {
  it("renders nothing while closed", () => {
    const { container } = render(<LazyAiToolsDialog open={false} onOpenChange={vi.fn()} groups={GROUPS} />);

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("loads the tools dialog when it opens", async () => {
    const onOpen = vi.fn();
    render(<LazyAiToolsDialog open onOpenChange={vi.fn()} groups={GROUPS} onOpen={onOpen} />);

    expect(await screen.findByRole("dialog", { name: enAi.tools.managerHeading })).toBeVisible();
    expect(screen.getByRole("switch", { name: enAi.tools.enableTool.replace("{{name}}", "compile") })).toBeChecked();
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("closes itself and says so when the dialog crashes, leaving the rest of the panel alone", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    broken.current = true;
    const onOpenChange = vi.fn();
    render(
      <>
        <p>{"Conversation"}</p>
        <LazyAiToolsDialog open onOpenChange={onOpenChange} groups={GROUPS} />
      </>,
    );

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false));
    expect(toastError).toHaveBeenCalledWith(enShell.errorBoundary.surfaceClosed);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Conversation")).toBeVisible();
    errors.mockRestore();
  });
});
