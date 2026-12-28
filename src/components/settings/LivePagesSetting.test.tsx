// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import type { LatexLiveInstall } from "@/features/live-pages/latex/backend";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn(async () => undefined) }));
const logError = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/log", () => ({ logError }));
const backend = vi.hoisted(() => ({
  latexLiveInstallStatus: vi.fn(),
  installLatexLive: vi.fn(),
  removeLatexLive: vi.fn(),
}));
vi.mock("@/features/live-pages/latex/backend", () => backend);

import { useSettingsStore } from "@/store/settings";
import { useTexyonStore } from "@/features/live-pages/latex/install";
import { LivePagesSetting } from "./LivePagesSetting";

const copy = enShell.settings.experimentation.livePages;

const status = (part: Partial<LatexLiveInstall> = {}): LatexLiveInstall => ({
  offered: true,
  installed: false,
  name: "TeXyoN",
  version: "0.4.2",
  license: "AGPL-3.0-or-later",
  source: "https://example.org",
  downloadBytes: 33 * 1024 * 1024,
  ...part,
});

const toggle = () => screen.getByRole("switch", { name: copy.label });

describe("Live pages switch", () => {
  beforeEach(() => {
    logError.mockClear();
    useSettingsStore.setState({ livePages: false });
    useTexyonStore.setState({ install: null, progress: null, failure: null });
    backend.latexLiveInstallStatus.mockReset().mockResolvedValue(status());
    backend.installLatexLive.mockReset().mockResolvedValue(status({ installed: true }));
    backend.removeLatexLive.mockReset().mockResolvedValue(status());
  });

  it("turns on without a download, and says what LaTeX will download later", async () => {
    render(<LivePagesSetting />);
    expect(await screen.findByText(copy.download.replace("{{size}}", "33 MB"))).toBeInTheDocument();
    fireEvent.click(toggle());
    expect(useSettingsStore.getState().livePages).toBe(true);
    expect(backend.installLatexLive).not.toHaveBeenCalled();
  });

  it("offers to remove the engine only while it is off", async () => {
    backend.latexLiveInstallStatus.mockResolvedValue(status({ installed: true }));
    render(<LivePagesSetting />);
    const remove = await screen.findByRole("button", { name: copy.remove });
    fireEvent.click(toggle());
    expect(screen.queryByRole("button", { name: copy.remove })).toBeNull();
    fireEvent.click(toggle());
    fireEvent.click(await screen.findByRole("button", { name: copy.remove }));
    await waitFor(() => expect(screen.queryByRole("button", { name: copy.remove })).toBeNull());
    expect(backend.removeLatexLive).toHaveBeenCalledOnce();
    expect(remove).not.toBeInTheDocument();
  });

  it("still turns on for Typst on a computer without the LaTeX engine", async () => {
    backend.latexLiveInstallStatus.mockResolvedValue(status({ offered: false, downloadBytes: null }));
    render(<LivePagesSetting />);
    expect(await screen.findByText(copy.unsupported)).toBeInTheDocument();
    fireEvent.click(toggle());
    expect(useSettingsStore.getState().livePages).toBe(true);
  });
});

describe("the engine's download", () => {
  it("runs once for everyone who waits for it, and says why it failed", async () => {
    useTexyonStore.setState({ install: status(), progress: null, failure: null });
    const { ensure } = useTexyonStore.getState();
    backend.installLatexLive.mockReset().mockResolvedValue(status({ installed: true }));
    await Promise.all([ensure(), ensure()]);
    await ensure();
    expect(backend.installLatexLive).toHaveBeenCalledOnce();
    useTexyonStore.setState({ install: status() });
    backend.installLatexLive.mockRejectedValue(new Error("no connection"));
    await expect(ensure()).rejects.toThrow("no connection");
    expect(useTexyonStore.getState()).toMatchObject({ progress: null, failure: expect.stringContaining("no connection") });
  });
});
