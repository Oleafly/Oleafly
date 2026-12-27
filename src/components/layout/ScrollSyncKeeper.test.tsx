// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }));
vi.mock("@/features/scroll-sync", () => ({ startScrollSync: mocks.start.mockReturnValue(mocks.stop) }));

import { useSettingsStore } from "@/store/settings";
import { ScrollSyncKeeper } from "./ScrollSyncKeeper";

afterEach(() => {
  cleanup();
  useSettingsStore.getState().setScrollSync(false);
});

it("runs only while the setting is on", async () => {
  render(<ScrollSyncKeeper />);
  expect(mocks.start).not.toHaveBeenCalled();
  act(() => useSettingsStore.getState().setScrollSync(true));
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalledTimes(1));
  act(() => useSettingsStore.getState().setScrollSync(false));
  expect(mocks.stop).toHaveBeenCalledTimes(1);
});
