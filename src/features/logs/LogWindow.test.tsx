// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LogWindow } from "@/features/logs/LogWindow";

const mocks = vi.hoisted(() => ({
  readAppLog: vi.fn(async (_maxBytes: number) => "first line\nsecond line"),
  logError: vi.fn(async (_scope: string, _error: unknown) => undefined),
}));

vi.mock("@/lib/tauri", () => ({ readAppLog: mocks.readAppLog }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

if (!("getClientRects" in Range.prototype)) {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] });
}

describe("LogWindow", () => {
  beforeAll(() => {
    if (!("getClientRects" in Range.prototype)) Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] });
  });

  beforeEach(() => {
    mocks.readAppLog.mockClear();
    mocks.logError.mockClear();
  });

  it("shows the whole app log read-only, newest lines last", async () => {
    render(<LogWindow />);
    const field = await screen.findByTestId("app-log-window");
    await waitFor(() => expect(field).toHaveTextContent("first line"));
    expect(field).toHaveTextContent("second line");
    expect(field.querySelector(".cm-content")).toHaveAttribute("contenteditable", "false");
    expect(mocks.readAppLog).toHaveBeenCalledWith(4 * 1024 * 1024);
  });

  it("says so when the log cannot be read", async () => {
    mocks.readAppLog.mockRejectedValueOnce(new Error("denied"));
    render(<LogWindow />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(mocks.logError).toHaveBeenCalledWith("read the app log", expect.any(Error));
  });
});
