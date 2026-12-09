// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { clearExpansionState, usePersistentExpansion } from "./expansion-state";

beforeEach(clearExpansionState);

function toggle(key: string | undefined, initial = false) {
  const hook = renderHook(() => usePersistentExpansion(key, initial));
  act(() => hook.result.current[1]((value) => !value));
  return hook;
}

describe("usePersistentExpansion", () => {
  it("remembers a keyed card across remounts and leaves unkeyed ones local", () => {
    toggle("chat:a").unmount();
    toggle(undefined).unmount();

    expect(renderHook(() => usePersistentExpansion("chat:a")).result.current[0]).toBe(true);
    expect(renderHook(() => usePersistentExpansion(undefined)).result.current[0]).toBe(false);
    expect(renderHook(() => usePersistentExpansion("chat:b", true)).result.current[0]).toBe(true);
  });

  it("forgets the oldest card once it has remembered two thousand", () => {
    const hook = renderHook(({ key }) => usePersistentExpansion(key), { initialProps: { key: "card-0" } });
    for (let index = 0; index <= 2_000; index++) {
      hook.rerender({ key: `card-${index}` });
      act(() => hook.result.current[1](true));
    }
    hook.unmount();

    expect(renderHook(() => usePersistentExpansion("card-0")).result.current[0]).toBe(false);
    expect(renderHook(() => usePersistentExpansion("card-1")).result.current[0]).toBe(true);
    expect(renderHook(() => usePersistentExpansion("card-2000")).result.current[0]).toBe(true);
  });

  it("keeps two views of the same key in step", () => {
    const first = renderHook(() => usePersistentExpansion("chat:steps"));
    const second = renderHook(() => usePersistentExpansion("chat:steps"));

    act(() => first.result.current[1](true));
    expect(second.result.current[0]).toBe(true);

    act(() => second.result.current[1]((value) => !value));
    expect(first.result.current[0]).toBe(false);
  });

  it("follows its default until the reader picks a side", () => {
    const keyed = renderHook(({ initial }) => usePersistentExpansion("chat:stopped", initial), {
      initialProps: { initial: true },
    });
    const local = renderHook(({ initial }) => usePersistentExpansion(undefined, initial), {
      initialProps: { initial: true },
    });

    keyed.rerender({ initial: false });
    local.rerender({ initial: false });
    expect(keyed.result.current[0]).toBe(false);
    expect(local.result.current[0]).toBe(false);
    expect(keyed.result.current[2]).toBe(false);
    expect(local.result.current[2]).toBe(false);

    act(() => keyed.result.current[1]((value) => !value));
    act(() => local.result.current[1]((value) => !value));
    keyed.rerender({ initial: false });
    local.rerender({ initial: false });
    expect(keyed.result.current[0]).toBe(true);
    expect(local.result.current[0]).toBe(true);
    expect(keyed.result.current[2]).toBe(true);
    expect(local.result.current[2]).toBe(true);
  });
});
