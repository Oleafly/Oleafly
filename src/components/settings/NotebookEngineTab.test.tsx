// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotebookToolchainStatus, NotebookToolStatus } from "@/lib/notebook-commands";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), linux: { value: false } }));

vi.mock("@/lib/utils", async (load) => ({
  ...(await load<typeof import("@/lib/utils")>()),
  get isLinux() {
    return mocks.linux.value;
  },
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: mocks.invoke,
  Channel: class<T> {
    onmessage: (message: T) => void = () => {};
  },
}));

import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import { useNotebookToolchainStore } from "@/store/notebook-toolchain";
import { NotebookEngineTab } from "./NotebookEngineTab";

const copy = enSettings.engine.notebook;

function quarto(over: Partial<NotebookToolStatus> = {}): NotebookToolStatus {
  return {
    tool: "quarto",
    pinnedVersion: "1.10.19",
    active: null,
    system: null,
    managed: null,
    offered: true,
    downloadBytes: 128_000_000,
    license: "MIT",
    installing: false,
    ...over,
  };
}

function toolchain(over: Partial<NotebookToolStatus> = {}): NotebookToolchainStatus {
  return { quarto: quarto(over), calepin: { ...quarto(), tool: "calepin", pinnedVersion: "0.0.61" }, runtimes: [] };
}

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.linux.value = false;
  useNotebookToolchainStore.setState({
    status: null,
    loading: false,
    loadFailed: false,
    installs: {},
    removing: null,
    runtimeTasks: {},
    awaitingInstaller: [],
  });
});

describe("NotebookEngineTab", () => {
  it("lists a download an older Oleafly pinned and removes it", async () => {
    const user = userEvent.setup();
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "notebook_toolchain_status") return toolchain({ supersededVersions: ["1.10.18"] });
      if (command === "remove_notebook_tool") return toolchain();
      return null;
    });
    render(<NotebookEngineTab tool="quarto" />);

    const card = await screen.findByTestId("quarto-engine-superseded");
    expect(card).toHaveTextContent("Quarto 1.10.18");
    expect(card).toHaveTextContent(copy.superseded.replace("{{tool}}", "Quarto").replace("{{version}}", "1.10.19"));
    expect(screen.getByTestId("quarto-engine-download")).toBeInTheDocument();

    await user.click(
      within(card).getByRole("button", { name: copy.removeAria.replace("{{tool}}", "Quarto") }),
    );

    expect(mocks.invoke).toHaveBeenCalledWith("remove_notebook_tool", { tool: "quarto" });
    await waitFor(() => expect(screen.queryByTestId("quarto-engine-superseded")).toBeNull());
  });

  it("shows no old download when there is none", async () => {
    mocks.invoke.mockResolvedValue(toolchain({ supersededVersions: [] }));
    render(<NotebookEngineTab tool="quarto" />);

    expect(await screen.findByTestId("quarto-engine-download")).toBeInTheDocument();
    expect(screen.queryByTestId("quarto-engine-superseded")).toBeNull();
  });
});

describe("NotebookEngineTab languages", () => {
  const languages = copy.languages;
  const withRuntimes = (runtimes: NotebookToolchainStatus["runtimes"]): NotebookToolchainStatus => ({
    ...toolchain(),
    runtimes,
  });

  it("downloads the R installer, then offers to check again once it is open", async () => {
    const user = userEvent.setup();
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "notebook_toolchain_status") {
        return withRuntimes([{ name: "r", path: null, version: null, installer: { version: "4.6.2", downloadBytes: 104_731_180 } }]);
      }
      if (command === "recheck_notebook_toolchain") {
        return withRuntimes([
          { name: "r", path: "/usr/local/bin/Rscript", version: "4.6.2", packages: [{ name: "knitr", installed: true }] },
        ]);
      }
      return null;
    });
    render(<NotebookEngineTab tool="quarto" />);
    const row = await screen.findByTestId("notebook-language-r");
    expect(row).toHaveTextContent(languages.installerNote);
    await user.click(within(row).getByTestId("notebook-language-r-install"));
    expect(mocks.invoke).toHaveBeenCalledWith("install_language_runtime", { runtime: "r", onProgress: expect.anything() });
    expect(await within(row).findByText(languages.finishInstaller.replace("{{name}}", "R"))).toBeInTheDocument();
    await user.click(within(row).getByTestId("notebook-language-r-recheck"));
    expect(mocks.invoke).toHaveBeenCalledWith("recheck_notebook_toolchain");
    await waitFor(() => expect(within(row).queryByTestId("notebook-language-r-recheck")).toBeNull());
    expect(row).toHaveTextContent("/usr/local/bin/Rscript");
  });

  it("tells Linux users which package to install, with a way to check again", async () => {
    mocks.linux.value = true;
    mocks.invoke.mockImplementation(async (command: string) =>
      command === "notebook_toolchain_status" ? withRuntimes([{ name: "python", path: null, version: null }]) : null,
    );
    render(<NotebookEngineTab tool="quarto" />);
    const row = await screen.findByTestId("notebook-language-python");
    expect(row).toHaveTextContent(languages.packageManager.python);
    expect(within(row).getByTestId("notebook-language-python-recheck")).toBeInTheDocument();
  });

  it("installs the R packages Quarto needs when they are missing", async () => {
    const user = userEvent.setup();
    const missing = withRuntimes([
      {
        name: "r",
        path: "/usr/bin/Rscript",
        version: "4.6.2",
        packages: [
          { name: "knitr", installed: false },
          { name: "rmarkdown", installed: false },
        ],
      },
    ]);
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "notebook_toolchain_status") return missing;
      if (command === "install_r_packages") {
        return withRuntimes([{ name: "r", path: "/usr/bin/Rscript", version: "4.6.2", packages: [{ name: "knitr", installed: true }] }]);
      }
      return null;
    });
    render(<NotebookEngineTab tool="quarto" />);
    const row = await screen.findByTestId("notebook-language-r");
    expect(within(row).getByTestId("notebook-package-knitr")).toHaveTextContent(languages.packageMissing);
    expect(within(row).getByTestId("notebook-package-rmarkdown")).toHaveTextContent(languages.packageMissing);
    await user.click(within(row).getByTestId("notebook-language-r-packages"));
    expect(mocks.invoke).toHaveBeenCalledWith("install_r_packages", { projectId: null, packages: ["knitr", "rmarkdown"] });
    await waitFor(() => expect(within(row).queryByTestId("notebook-language-r-packages")).toBeNull());
    const knitr = within(row).getByTestId("notebook-package-knitr");
    expect(knitr).not.toHaveTextContent(languages.packageMissing);
    expect(knitr.querySelector('[data-slot="check-badge"]')).not.toBeNull();
  });

  it("offers Jupyter for a Python that lacks it", async () => {
    mocks.invoke.mockImplementation(async (command: string) =>
      command === "notebook_toolchain_status"
        ? withRuntimes([
            { name: "python", path: "/usr/bin/python3", version: "3.12.3", packages: [{ name: "jupyter", installed: false }] },
          ])
        : null,
    );
    render(<NotebookEngineTab tool="quarto" />);
    const row = await screen.findByTestId("notebook-language-python");
    expect(within(row).getByTestId("notebook-language-python-packages")).toHaveTextContent(
      languages.installPackages.replace("{{packages}}", "Jupyter"),
    );
  });

  it("describes the Python Calepin runs, not the one Oleafly installs packages into", async () => {
    mocks.invoke.mockImplementation(async (command: string) =>
      command === "notebook_toolchain_status"
        ? {
            ...withRuntimes([
              {
                name: "python",
                path: "/data/toolchains/python-environment/bin/python3",
                version: "3.15.3",
                packages: [{ name: "jupyter", installed: true }],
              },
            ]),
            calepinPython: {
              name: "python",
              path: "/opt/homebrew/bin/python3",
              version: "3.15.3",
              packages: [{ name: "jupyter", installed: false }],
            },
          }
        : null,
    );
    const { unmount } = render(<NotebookEngineTab tool="calepin" />);
    const calepin = await screen.findByTestId("notebook-language-python");
    expect(calepin).toHaveTextContent("/opt/homebrew/bin/python3");
    expect(within(calepin).getByTestId("notebook-package-jupyter")).toHaveTextContent(languages.packageMissing);
    expect(within(calepin).queryByTestId("notebook-language-python-packages")).not.toBeInTheDocument();
    unmount();
    render(<NotebookEngineTab tool="quarto" />);
    expect(await screen.findByTestId("notebook-language-python")).toHaveTextContent(
      "/data/toolchains/python-environment/bin/python3",
    );
  });
});
