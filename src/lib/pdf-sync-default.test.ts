// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pdfSyncSetDefault: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/tauri", () => ({ pdfSyncSetDefault: mocks.pdfSyncSetDefault }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

import { useSettingsStore } from "@/store/settings";
import { startPdfSyncDefault } from "./pdf-sync-default";

describe("startPdfSyncDefault", () => {
  let stop: (() => void) | null = null;

  beforeEach(() => {
    mocks.pdfSyncSetDefault.mockReset().mockResolvedValue(undefined);
    mocks.logError.mockReset().mockResolvedValue(undefined);
    useSettingsStore.setState({ pdfSyncByDefault: false });
  });

  afterEach(() => {
    stop?.();
    stop = null;
    useSettingsStore.setState({ pdfSyncByDefault: true });
  });

  it("sends the saved choice at launch, then every change, a reset included", async () => {
    stop = await startPdfSyncDefault();
    expect(mocks.pdfSyncSetDefault.mock.calls).toEqual([[false]]);

    useSettingsStore.getState().setPdfSyncByDefault(true);
    useSettingsStore.getState().setPdfSyncByDefault(false);
    useSettingsStore.getState().resetAppearancePreferences();
    useSettingsStore.getState().resetAppearancePreferences();

    expect(mocks.pdfSyncSetDefault.mock.calls).toEqual([[false], [true], [false], [true]]);
  });

  it("logs a refused update and stops with its subscription", async () => {
    mocks.pdfSyncSetDefault.mockRejectedValueOnce(new Error("config.json is corrupt"));
    stop = await startPdfSyncDefault();
    await vi.waitFor(() =>
      expect(mocks.logError).toHaveBeenCalledWith("set the PDF sync default", expect.any(Error)),
    );

    stop();
    stop = null;
    useSettingsStore.getState().setPdfSyncByDefault(true);
    expect(mocks.pdfSyncSetDefault).toHaveBeenCalledTimes(1);
  });
});
