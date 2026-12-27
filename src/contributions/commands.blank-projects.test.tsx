// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registry } from "@oleafly/registry";
import { CommandPalette } from "@/components/layout/CommandPalette";
import enLibrary from "@/i18n/locales/en/library.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { ThemeProvider } from "@/lib/theme";
import { useCommandPaletteStore } from "@/store/command-palette";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";

const notifyError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/toast")>()),
  notifyError,
}));

import { registerActionCommands } from "./action-commands";
import { registerPaletteCommands } from "./commands";

const copy = enShell.commandPalette;
const createFromTemplate = vi.fn<(name: string, templateId: string) => Promise<string>>();
const TEMPLATES = {
  LaTeX: "blank",
  Typst: "blank-typst",
  Markdown: "blank-markdown",
  Quarto: "blank-quarto",
  Calepin: "blank-calepin",
};
const BLANK = Object.keys(TEMPLATES).map((format) => `New blank ${format} project`);

const titles = (within_: HTMLElement = document.body) =>
  [...within_.querySelectorAll("[data-command-title]")].map((title) => title.textContent);

async function search(query: string) {
  await userEvent.type(screen.getByPlaceholderText(copy.placeholder), query);
}

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {};
  registry.commands.length = 0;
  registerActionCommands();
  registerPaletteCommands();
  notifyError.mockReset();
  createFromTemplate.mockReset().mockResolvedValue("new-project");
  useFilesStore.setState({ projectId: null, projects: [], createFromTemplate });
  useSettingsStore.setState({ paletteOpen: true });
  useCommandPaletteStore.setState({ favorites: [], recent: [] });
  render(
    <ThemeProvider>
      <CommandPalette />
    </ThemeProvider>,
  );
});

afterEach(() => {
  registry.commands.length = 0;
});

describe("blank project commands", () => {
  it("follow New project in a search for new", async () => {
    await search("new");
    await waitFor(() => expect(titles().slice(0, 6)).toEqual(["New project", ...BLANK]));
  });

  it("are found as a blank document", async () => {
    await search("blank document");
    await waitFor(() => expect(titles()).toEqual(expect.arrayContaining(BLANK)));
  });

  it.each(Object.entries(TEMPLATES))("create a %s project in one step", async (format, templateId) => {
    await userEvent.click(screen.getByText(`New blank ${format} project`));
    expect(createFromTemplate).toHaveBeenCalledExactlyOnceWith(enLibrary.newProject.untitled, templateId);
    expect(useSettingsStore.getState().paletteOpen).toBe(false);
  });

  it("move to Recent once used", async () => {
    await userEvent.click(screen.getByText("New blank Quarto project"));
    act(() => useSettingsStore.setState({ paletteOpen: true }));
    const recent = (await screen.findByText(copy.recent)).closest<HTMLElement>("[cmdk-group]");
    expect(recent && titles(recent)).toEqual(["New blank Quarto project"]);
    expect(within(recent as HTMLElement).getByText(enShell.commandGroups.project)).toBeInTheDocument();
  });

  it("say so when the project can't be created", async () => {
    const failure = new Error("disk full");
    createFromTemplate.mockRejectedValue(failure);
    await userEvent.click(screen.getByText("New blank Typst project"));
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith("create blank project", failure, enLibrary.newProject.createFailed),
    );
  });
});
