// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ mac: true }));
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn(async () => null) }));

vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
vi.mock("@/lib/utils", async (original) => ({
  ...(await original<typeof import("@/lib/utils")>()),
  get isMac() {
    return state.mac;
  },
}));

import { KEEP_ABOVE_KEY, useKeepAbove } from "./use-keep-above";

beforeEach(() => {
  state.mac = true;
  localStorage.clear();
  invoke.mockClear();
});

describe("keeping the detached PDF above its project window", () => {
  it("is on by default and tells the app at once", () => {
    const { result } = renderHook(() => useKeepAbove());
    expect(result.current?.enabled).toBe(true);
    expect(invoke).toHaveBeenCalledWith("preview_keep_above", { keep: true });
  });

  it("remembers turning it off and passes the change on", () => {
    const { result } = renderHook(() => useKeepAbove());
    act(() => result.current?.setEnabled(false));
    expect(result.current?.enabled).toBe(false);
    expect(localStorage.getItem(KEEP_ABOVE_KEY)).toBe("false");
    expect(invoke).toHaveBeenLastCalledWith("preview_keep_above", { keep: false });
    const again = renderHook(() => useKeepAbove());
    expect(again.result.current?.enabled).toBe(false);
  });

  it("offers nothing where the window order comes from the system", () => {
    state.mac = false;
    const { result } = renderHook(() => useKeepAbove());
    expect(result.current).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});
