// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TexDistribution } from "@/lib/tauri";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  success: vi.fn(),
  errorUnique: vi.fn(),
  infoUnique: vi.fn(),
  successUnique: vi.fn(),
  ensurePandoc: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: mocks.invoke }));
vi.mock("@/lib/toast", () => ({
  toast: {
    error: mocks.error,
    info: mocks.info,
    success: mocks.success,
    errorUnique: mocks.errorUnique,
    infoUnique: mocks.infoUnique,
    successUnique: mocks.successUnique,
  },
}));
vi.mock("@/features/pandoc", () => ({ ensurePandoc: mocks.ensurePandoc }));

import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import enCore from "@/i18n/locales/en/core.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import { useEngineStore } from "@/store/engine";
import { useSettingsStore } from "@/store/settings";
import { useTypstToolchainStore } from "@/store/typst-toolchain";
import { resetDisplayHomes } from "@/lib/display-path";
import { EngineSection } from "@/components/settings/EngineSection";

const engineCopy = enSettings.engine;

const systemEngine = {
  kind: "system" as const,
  lualatex: "/usr/bin/lualatex",
  tlmgr: "/usr/bin/tlmgr",
  latexmk: "/usr/bin/latexmk",
  version: "TeX Live 2026",
};

const distro = (over: Partial<TexDistribution> = {}): TexDistribution => ({
  kind: "texlive",
  label: "TeX Live 2026",
  bin_dir: "/usr/local/texlive/2026/bin",
  latexmk: "/usr/local/texlive/2026/bin/latexmk",
  tlmgr: "/usr/local/texlive/2026/bin/tlmgr",
  ...over,
});

function backend(overrides: Record<string, unknown> = {}) {
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command in overrides) return overrides[command];
    if (command === "latex_engine_info") return systemEngine;
    if (command === "tlmgr_installed" || command === "tex_distributions") return [];
    if (command === "compiler_options") return {};
    if (command === "tinytex_install_state") return { partial_download_bytes: 0 };
    if (command === "has_pandoc") return true;
    return null;
  });
}

function packagesReadAfterChoosing(choice = "set_tex_distribution") {
  const commands = mocks.invoke.mock.calls.map(([command]) => command);
  const chosen = commands.lastIndexOf(choice);
  return commands.slice(chosen + 1).filter((command) => command === "tlmgr_installed").length;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetDisplayHomes();
  backend();
  mocks.ensurePandoc.mockResolvedValue(true);
  useEngineStore.setState({
    distributions: null,
    packagesLoaded: false,
    info: systemEngine,
    installed: [],
    userInstalled: [],
    systemInstalled: [],
    busyPkg: null,
    loaded: false,
    installing: false,
    packageError: null,
    installPhase: null,
    progress: null,
    partialDownloadBytes: 0,
  });
  useSettingsStore.setState({ defaultLatexEngine: "tectonic" });
  useTypstToolchainStore.setState({ status: null, loading: false, loadFailed: false, install: null, busy: false });
});

describe("EngineSection LaTeX tab", () => {
  it("offers both default engines and records the choice", async () => {
    const user = userEvent.setup();
    render(<EngineSection />);

    expect(screen.getByText(engineCopy.defaultEngine.heading)).toBeInTheDocument();
    expect(screen.getByText(engineCopy.choices.tectonic.detail)).toBeInTheDocument();
    expect(screen.getByText(engineCopy.choices.latexmk.detail)).toBeInTheDocument();
    expect(screen.queryByText(engineCopy.latexmkMissing)).not.toBeInTheDocument();

    await user.click(screen.getByText(engineCopy.choices.latexmk.name));
    expect(useSettingsStore.getState().defaultLatexEngine).toBe("latexmk");
  });

  it("flags a missing latexmk on the system", async () => {
    backend({ latex_engine_info: { ...systemEngine, latexmk: null } });
    useEngineStore.setState({ info: { ...systemEngine, latexmk: null } });
    render(<EngineSection />);

    expect(await screen.findByText(engineCopy.latexmkMissing)).toBeInTheDocument();
  });

  it("says when no distribution was detected", async () => {
    render(<EngineSection />);

    expect(
      await screen.findByText(engineCopy.distributions.empty),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: engineCopy.tinytex.download }),
    ).toBeInTheDocument();
    expect(screen.getByText(engineCopy.tinytex.detail)).toBeInTheDocument();
  });

  it("describes a detected distribution and the tools it ships", async () => {
    backend({ tex_distributions: [distro()] });
    render(<EngineSection />);

    expect((await screen.findAllByText("TeX Live 2026")).length).toBeGreaterThan(0);
    expect(screen.getByText("/usr/local/texlive/2026/bin")).toBeInTheDocument();
    expect(screen.getByText("latexmk")).toBeInTheDocument();
    expect(screen.getByText("tlmgr")).toBeInTheDocument();
  });

  it("shows the distributions it found before when Engines opens again, without looking again", async () => {
    backend({ tex_distributions: [distro()] });
    const first = render(<EngineSection />);
    expect((await screen.findAllByText("TeX Live 2026")).length).toBeGreaterThan(0);
    first.unmount();
    const looked = () => mocks.invoke.mock.calls.filter(([command]) => command === "tex_distributions").length;
    const before = looked();

    render(<EngineSection />);

    expect(screen.getAllByText("TeX Live 2026").length).toBeGreaterThan(0);
    expect(screen.queryByText(enSettings.engine.distributions.empty)).not.toBeInTheDocument();
    expect(looked()).toBe(before);
  });

  it("describes a distribution with neither tool", async () => {
    backend({
      tex_distributions: [
        distro({ label: "Bare TeX", latexmk: null, tlmgr: null, bin_dir: "/opt/tex" }),
      ],
    });
    render(<EngineSection />);

    expect(await screen.findByText("Bare TeX")).toBeInTheDocument();
    expect(screen.getByText("/opt/tex")).toBeInTheDocument();
    expect(screen.queryByText("tlmgr")).not.toBeInTheDocument();
  });

  it("shows paths under the home folder with ~", async () => {
    const user = userEvent.setup();
    const tinytex = "/Users/ada/.oleafly/tinytex/bin/universal-darwin";
    const managed = { ...systemEngine, kind: "tinytex" as const, latexmk: `${tinytex}/latexmk` };
    backend({
      display_homes: ["/Users/ada"],
      latex_engine_info: managed,
      tex_distributions: [
        distro({
          kind: "oleafly-tinytex",
          label: "TinyTeX (managed)",
          bin_dir: tinytex,
          latexmk: `${tinytex}/latexmk`,
          tlmgr: `${tinytex}/tlmgr`,
        }),
      ],
    });
    useEngineStore.setState({ info: managed });
    render(<EngineSection />);

    expect(
      await screen.findByText("~/.oleafly/tinytex/bin/universal-darwin"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("~/.oleafly/tinytex/bin/universal-darwin/latexmk"),
    ).toBeInTheDocument();
    await user.hover(screen.getByText("TinyTeX (managed)").nextElementSibling as HTMLElement);
    expect(
      await screen.findByText(/~\/\.oleafly\/tinytex\/bin\/universal-darwin/, {
        selector: "[role=tooltip]",
      }),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("/Users/ada");
  });

  it("marks the distribution compiles run from and lets another one take over", async () => {
    const user = userEvent.setup();
    const system = distro({ label: "TeX Live 2025", bin_dir: "/usr/local/texlive/2025/bin", active: true, complete: true });
    const managed = distro({
      kind: "oleafly-tinytex",
      label: "TinyTeX (managed)",
      bin_dir: "/Users/ada/.oleafly/tinytex/bin",
      latexmk: "/Users/ada/.oleafly/tinytex/bin/latexmk",
    });
    backend({ tex_distributions: [system, managed] });
    render(<EngineSection />);

    await screen.findByText("TeX Live 2025");
    expect(screen.getAllByText(engineCopy.distributions.inUse)).toHaveLength(1);
    const use = screen.getAllByRole("button", { name: engineCopy.distributions.use });
    expect(use).toHaveLength(1);

    await user.click(use[0]);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("set_tex_distribution", {
        binDir: "/Users/ada/.oleafly/tinytex/bin",
      }),
    );
    await waitFor(() => expect(packagesReadAfterChoosing()).toBeGreaterThan(0));
  });

  it("offers the automatic choice only while a distribution is pinned", async () => {
    const user = userEvent.setup();
    backend({
      tex_distributions: [distro({ label: "TeX Live 2025", active: true, preferred: true })],
    });
    render(<EngineSection />);

    await user.click(await screen.findByRole("button", { name: engineCopy.distributions.automatic }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("set_tex_distribution", { binDir: null }),
    );
    await waitFor(() => expect(packagesReadAfterChoosing()).toBeGreaterThan(0));
  });

  it("uses a TeX folder picked by hand", async () => {
    const user = userEvent.setup();
    backend({
      pick_open_paths: ["/opt/mytex"],
      set_custom_tex_folder: "/opt/mytex/bin/universal-darwin",
    });
    render(<EngineSection />);

    await user.click(await screen.findByRole("button", { name: engineCopy.distributions.chooseFolder }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("set_custom_tex_folder", { folder: "/opt/mytex" }),
    );
    await waitFor(() =>
      expect(packagesReadAfterChoosing("set_custom_tex_folder")).toBeGreaterThan(0),
    );
  });

  it("leaves the TeX choice alone when the folder dialog is closed", async () => {
    const user = userEvent.setup();
    backend({ pick_open_paths: null });
    render(<EngineSection />);

    await user.click(await screen.findByRole("button", { name: engineCopy.distributions.chooseFolder }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("pick_open_paths", expect.anything()),
    );
    expect(mocks.invoke).not.toHaveBeenCalledWith("set_custom_tex_folder", expect.anything());
  });

  it("explains that TinyTeX will not take over from a full system TeX by itself", async () => {
    backend({ tex_distributions: [distro({ label: "TeX Live 2025", active: true, complete: true })] });
    render(<EngineSection />);
    expect(await screen.findByText(engineCopy.distributions.tinytexChooseHint)).toBeInTheDocument();
  });

  it("offers a cancel button while TinyTeX downloads", async () => {
    const user = userEvent.setup();
    useEngineStore.setState({ installing: true, installPhase: "download", cancellingInstall: false });
    render(<EngineSection />);

    await user.click(await screen.findByRole("button", { name: enCommon.actions.cancel }));
    await waitFor(() =>
      expect(mocks.invoke.mock.calls.some(([cmd]) => cmd === "cancel_tinytex_install")).toBe(true),
    );
    useEngineStore.setState({ installing: false, cancellingInstall: false });
  });

  it("removes a managed TinyTeX install", async () => {
    const user = userEvent.setup();
    backend({
      tex_distributions: [distro({ kind: "oleafly-tinytex", label: "TinyTeX (managed)" })],
    });
    render(<EngineSection />);

    await screen.findByText("TinyTeX (managed)");
    await user.click(screen.getByRole("button", { name: enCommon.actions.remove }));
    const confirmation = await screen.findByRole("alertdialog", { name: enSettings.engine.tinytex.removeTitle });
    expect(confirmation).toHaveTextContent(enSettings.engine.tinytex.removeDescription);
    expect(mocks.invoke.mock.calls.some(([cmd]) => cmd === "delete_tinytex")).toBe(false);
    await user.click(within(confirmation).getByRole("button", { name: enCommon.actions.remove }));
    await waitFor(() =>
      expect(mocks.invoke.mock.calls.some(([cmd]) => cmd === "delete_tinytex")).toBe(true),
    );
  });

  it("keeps a managed TinyTeX when the removal is cancelled", async () => {
    const user = userEvent.setup();
    backend({
      tex_distributions: [distro({ kind: "oleafly-tinytex", label: "TinyTeX (managed)" })],
    });
    render(<EngineSection />);

    await screen.findByText("TinyTeX (managed)");
    await user.click(screen.getByRole("button", { name: enCommon.actions.remove }));
    const confirmation = await screen.findByRole("alertdialog", { name: enSettings.engine.tinytex.removeTitle });
    await user.click(within(confirmation).getByRole("button", { name: enCommon.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mocks.invoke.mock.calls.some(([cmd]) => cmd === "delete_tinytex")).toBe(false);
  });

  it("offers to update a managed TinyTeX from another release", async () => {
    const user = userEvent.setup();
    const outdated = { ...systemEngine, tinytex_outdated: true };
    backend({
      latex_engine_info: outdated,
      tex_distributions: [distro({ kind: "oleafly-tinytex", label: "TinyTeX (managed)" })],
    });
    const original = useEngineStore.getState().install;
    const install = vi.fn(async () => {});
    useEngineStore.setState({ info: outdated, install });
    render(<EngineSection />);

    await screen.findByText("TinyTeX (managed)");
    await user.click(screen.getByRole("button", { name: engineCopy.tinytex.update }));
    expect(install).toHaveBeenCalledTimes(1);
    useEngineStore.setState({ install: original });
  });

  it("offers no TinyTeX update when the install matches this release", async () => {
    backend({
      tex_distributions: [distro({ kind: "oleafly-tinytex", label: "TinyTeX (managed)" })],
    });
    render(<EngineSection />);

    await screen.findByText("TinyTeX (managed)");
    expect(screen.queryByRole("button", { name: engineCopy.tinytex.update })).not.toBeInTheDocument();
  });

  it("offers to resume a partial download", async () => {
    useEngineStore.setState({ partialDownloadBytes: 120_000_000 });
    render(<EngineSection />);

    expect(
      await screen.findByRole("button", {
        name: engineCopy.tinytex.resume.replace("{{size}}", "120"),
      }),
    ).toBeInTheDocument();
  });

  it("names the install phase while TinyTeX installs", async () => {
    useEngineStore.setState({ installing: true, installPhase: "extract", progress: null });
    render(<EngineSection />);

    expect(
      await screen.findByRole("button", { name: enCore.tinytex.phase.unpacking }),
    ).toBeInTheDocument();
  });

  it("reports the tagging engine for the detected distribution", async () => {
    render(<EngineSection />);

    expect(screen.getByText(engineCopy.tagging.status.system)).toBeInTheDocument();
    expect(screen.getByText(engineCopy.tagging.hint.system)).toBeInTheDocument();
    expect(screen.getByText(systemEngine.version)).toBeInTheDocument();
  });

  it("reports no tagging engine when none is installed", async () => {
    useEngineStore.setState({
      info: { kind: "none", lualatex: null, tlmgr: null, latexmk: null, version: "" },
    });
    render(<EngineSection />);

    expect(screen.getByText(engineCopy.tagging.status.none)).toBeInTheDocument();
    expect(screen.getByText(engineCopy.tagging.hint.none)).toBeInTheDocument();
  });
});

describe("EngineSection Typst tab", () => {
  it("describes the bundled compiler with the version the backend reports", async () => {
    const user = userEvent.setup();
    backend({
      typst_toolchain_status: {
        bundledVersion: "0.15.1",
        defaultVersion: "0.15.1",
        defaultChoice: null,
        system: null,
        installing: null,
        versions: [
          { version: "0.15.1", releasedAt: "2026-08-01", inCatalog: true, sources: ["bundled"], downloadBytes: 1 },
        ],
      },
    });
    render(<EngineSection />);

    await user.click(screen.getByTestId("engines-tab-typst"));
    expect(await screen.findByText(engineCopy.typst.heading)).toBeInTheDocument();
    expect(screen.getByText(engineCopy.typst.name)).toBeInTheDocument();
    expect(screen.getByText(engineCopy.typst.detail)).toBeInTheDocument();
    expect(screen.getByText(engineCopy.typst.note)).toBeInTheDocument();
    expect(await screen.findByText("Typst 0.15.1")).toBeInTheDocument();
  });
});

describe("EngineSection Markdown tab", () => {
  it("reports a detected pandoc", async () => {
    const user = userEvent.setup();
    render(<EngineSection />);

    await user.click(screen.getByTestId("engines-tab-markdown"));
    expect(await screen.findByText(engineCopy.markdown.heading)).toBeInTheDocument();
    expect(
      await screen.findByText(engineCopy.markdown.status.ready),
    ).toBeInTheDocument();
    expect(screen.getByText(engineCopy.markdown.tectonicDetail)).toBeInTheDocument();
    expect(screen.getByText(engineCopy.markdown.note)).toBeInTheDocument();
  });

  it("installs a missing pandoc", async () => {
    const user = userEvent.setup();
    backend({ has_pandoc: false });
    let release: (value: boolean) => void = () => {};
    mocks.ensurePandoc.mockReturnValue(
      new Promise<boolean>((resolve) => {
        release = resolve;
      }),
    );
    render(<EngineSection />);

    await user.click(screen.getByTestId("engines-tab-markdown"));
    expect(
      await screen.findByText(engineCopy.markdown.status.missing),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: engineCopy.markdown.repair }),
    );
    expect(
      await screen.findByText(engineCopy.markdown.status.installing),
    ).toBeInTheDocument();
    expect(screen.getByText(engineCopy.markdown.downloading)).toBeInTheDocument();
    expect(mocks.ensurePandoc).toHaveBeenCalledExactlyOnceWith({ notify: true });

    release(true);
    expect(
      await screen.findByText(engineCopy.markdown.status.ready),
    ).toBeInTheDocument();
  });

  it("treats a failed pandoc probe as missing", async () => {
    const user = userEvent.setup();
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "has_pandoc") throw new Error("probe failed");
      if (command === "latex_engine_info") return systemEngine;
      if (command === "tlmgr_installed" || command === "tex_distributions") return [];
      if (command === "compiler_options") return {};
    if (command === "tinytex_install_state") return { partial_download_bytes: 0 };
      return null;
    });
    render(<EngineSection />);

    await user.click(screen.getByTestId("engines-tab-markdown"));
    const card = await screen.findByTestId("markdown-engine-pandoc");
    expect(
      within(card).getByText(engineCopy.markdown.status.missing),
    ).toBeInTheDocument();
  });
});
