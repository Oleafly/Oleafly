// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import enErrors from "@/i18n/locales/en/errors.json" with { type: "json" };

const backend = vi.hoisted(() => ({ latexLiveInstallStatus: vi.fn(), installLatexLive: vi.fn(), removeLatexLive: vi.fn() }));
vi.mock("./backend", () => backend);
const logError = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/log", () => ({ logError }));

import { downloadPercent, useTexyonStore } from "./install";

const missing = { offered: true, installed: false, downloadBytes: 100 };
const ready = { ...missing, installed: true };
const coded = `@oleafly/error:${JSON.stringify({ code: "live_pages.failed" })}`;

beforeEach(() => {
  vi.clearAllMocks();
  backend.latexLiveInstallStatus.mockResolvedValue(missing);
  useTexyonStore.setState({ install: null, progress: null, failure: null });
});

describe("the download of TeXyoN", () => {
  it("happens once, however many documents wait for it, and tells how far it has got", async () => {
    const seen: number[] = [];
    const stop = useTexyonStore.subscribe(({ progress }, last) => {
      if (progress && progress !== last.progress) seen.push(downloadPercent(progress));
    });
    backend.installLatexLive.mockImplementation(async (tell: (progress: object) => void) => {
      tell({ phase: "downloading", receivedBytes: 1, totalBytes: 3 });
      return ready;
    });
    await Promise.all([useTexyonStore.getState().ensure(), useTexyonStore.getState().ensure()]);
    stop();
    expect(backend.latexLiveInstallStatus).toHaveBeenCalledOnce();
    expect(backend.installLatexLive).toHaveBeenCalledOnce();
    expect(seen).toEqual([0, 33]);
    expect(useTexyonStore.getState()).toMatchObject({ install: ready, progress: null, failure: null });
    await useTexyonStore.getState().ensure();
    expect(backend.installLatexLive).toHaveBeenCalledOnce();
  });

  it("says why it failed, and can be tried again", async () => {
    backend.installLatexLive.mockRejectedValueOnce(coded);
    await expect(useTexyonStore.getState().ensure()).rejects.toBe(coded);
    expect(useTexyonStore.getState()).toMatchObject({ progress: null, failure: enErrors.live_pages.failed });
    backend.installLatexLive.mockResolvedValue(ready);
    await useTexyonStore.getState().ensure();
    expect(useTexyonStore.getState()).toMatchObject({ install: ready, failure: null });
  });

  it("can be removed, and stays when that fails", async () => {
    useTexyonStore.setState({ install: ready as never });
    backend.removeLatexLive.mockRejectedValueOnce(coded);
    await useTexyonStore.getState().remove();
    expect(useTexyonStore.getState()).toMatchObject({ install: ready, failure: enErrors.live_pages.failed });
    backend.removeLatexLive.mockResolvedValue(missing);
    await useTexyonStore.getState().remove();
    expect(useTexyonStore.getState()).toMatchObject({ install: missing, failure: null });
  });

  it("leaves a setup that can't be read for the next time", async () => {
    backend.latexLiveInstallStatus.mockRejectedValueOnce(new Error("locked"));
    await useTexyonStore.getState().refresh();
    expect(logError).toHaveBeenCalledExactlyOnceWith("read the live LaTeX engine's setup", expect.any(Error));
    await useTexyonStore.getState().refresh();
    expect(useTexyonStore.getState().install).toEqual(missing);
  });
});
