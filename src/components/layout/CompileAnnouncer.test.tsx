// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { type CompileOrigin, type CompileState, useCompileStore } from "@/store/compile";
import { CompileAnnouncer } from "./CompileAnnouncer";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()), isTauri: () => false }));

type CompileError = CompileState["errors"][number];

const origin = vi.hoisted(() => ({ value: null as CompileOrigin | null }));
const announce = vi.hoisted(() => vi.fn());

vi.mock("@/store/compile-origin", () => ({ runningCompileOrigin: () => origin.value }));
vi.mock("@/components/ui/announcer", () => ({ announce }));

const warning = { kind: "warning", message: "Overfull \\hbox" } as CompileError;
const error = { kind: "error", message: "Undefined control sequence" } as CompileError;

function compile(from: CompileOrigin | null, status: "success" | "error", errors: CompileError[] = []) {
  origin.value = from;
  act(() => useCompileStore.setState({ status: "compiling", errors: [] }));
  act(() => useCompileStore.setState({ status, errors }));
}

describe("CompileAnnouncer", () => {
  beforeEach(() => {
    announce.mockClear();
    origin.value = null;
    useCompileStore.setState({ status: "idle", errors: [] });
  });

  it("says how every compile the user started ended", () => {
    render(<CompileAnnouncer />);
    compile("explicit", "success");
    compile("explicit", "success", [warning]);
    compile("explicit", "success", [error]);
    compile("explicit", "error");
    expect(announce.mock.calls.map(([message]) => message)).toEqual([
      enPreview.toolbar.compiledSuccessfully,
      enPreview.toolbar.compiledWithWarnings,
      enPreview.toolbar.compiledWithErrors,
      enShell.zen.compileFailed,
    ]);
  });

  it("speaks an automatic compile only when its result changes", () => {
    render(<CompileAnnouncer />);
    compile("automatic", "success");
    compile("automatic", "success");
    compile("automatic", "error");
    compile("automatic", "error");
    compile("automatic", "success");
    compile("explicit", "success");
    expect(announce.mock.calls.map(([message]) => message)).toEqual([
      enPreview.toolbar.compiledSuccessfully,
      enShell.zen.compileFailed,
      enPreview.toolbar.compiledSuccessfully,
      enPreview.toolbar.compiledSuccessfully,
    ]);
  });

  it("stays quiet when a compile is stopped or nothing ran", () => {
    render(<CompileAnnouncer />);
    origin.value = "explicit";
    act(() => useCompileStore.setState({ status: "compiling" }));
    act(() => useCompileStore.setState({ status: "idle" }));
    act(() => useCompileStore.setState({ status: "success" }));
    expect(announce).not.toHaveBeenCalled();
  });
});
