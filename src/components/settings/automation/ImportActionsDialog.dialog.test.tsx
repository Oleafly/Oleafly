// @vitest-environment jsdom
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: actions write their placeholders like this
import { type Action, programStep, serializeActionFile } from "@oleafly/actions";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useKnownPrograms } from "@/features/actions/current-values";
import type { PickedImportFile } from "@/features/actions/ipc";
import { useAutomationSettings } from "@/features/actions/open-settings";
import { useActionStore } from "@/features/actions/store";
import { testAction } from "@/features/actions/test-helpers";
import { useSnippetStore } from "@/features/snippets/store";
import { loadNamespace } from "@/i18n";
import type { CompilerLines, CompilerOptionUse } from "@/lib/tauri";
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useToastStore } from "@/store/toast";
import { ImportActionsDialog } from "./ImportActionsDialog";

const mocks = vi.hoisted(() => ({ pick: vi.fn(async (): Promise<PickedImportFile | null> => null), save: vi.fn(async (_actions: unknown[]) => undefined), check: vi.fn(), setOptions: vi.fn(async (lines: CompilerLines) => lines) }));
vi.mock("@/lib/tauri", async (original) => ({
  ...(await original<typeof import("@/lib/tauri")>()),
  checkCompilerOptions: mocks.check,
  compilerOptions: async () => ({ xelatex: "-8bit" }),
  setCompilerOptions: mocks.setOptions,
}));
vi.mock("@/features/actions/store", async (original) => ({ ...(await original<typeof import("@/features/actions/store")>()), saveActions: mocks.save }));
vi.mock("@/features/actions/ipc", () => ({
  pickActionImportFile: mocks.pick,
  actionFolders: async () => ({ project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" }),
  locatePrograms: async (_id: string, names: string[]) => names.map((name) => ({ name, path: name === "bibtex8" ? "C:/tex/bibtex8.exe" : null })),
}));

const TEXMAKER = ["[texmaker]", "User\\Tool1=bibtex8 --wolfgang %", "User\\ToolName1=BibTeX8", "User\\Tool2=asy %.asy", "User\\ToolName2=Asymptote", "User\\Menu1=price", 'User\\Tag1="\\\\price{@}"', "User\\Menu2=price", 'User\\Tag2="\\\\Price{@}"'].join("\n");
const TEXSTUDIO = ["[texmaker]", 'Tools\\Commands\\user0="makeglossaries ?m)"', "Tools\\User%20Order=user0", "Tools\\Display%20Names=Glossary"].join("\n");
const checked = (...options: [string, CompilerOptionUse][]) => ({ problem: null, command: [], options: options.map(([text, use]) => ({ text, use })) });
const snippets = vi.fn(async (_name: string, _text: string) => ({ records: [{}, {}] }));
const saved = () => mocks.save.mock.calls.at(-1)?.[0] as Action[];
const toasts = () => useToastStore.getState().toasts.map(({ message }) => message);
const isOpen = () => useAutomationSettings.getState().importing;

async function open() {
  render(<ImportActionsDialog />);
  act(() => useAutomationSettings.setState({ importing: true }));
  await screen.findByTestId("action-import");
  return userEvent.setup({ applyAccept: false });
}
const drop = async (user: ReturnType<typeof userEvent.setup>, name: string, text: string) => user.upload(screen.getByTestId("action-import-file"), new File([text], name));

beforeAll(() => Promise.all([loadNamespace("automation"), loadNamespace("settings")]));
beforeEach(() => {
  vi.clearAllMocks();
  useAutomationSettings.setState({ importing: false });
  useActionStore.setState({ status: "ready", records: [], byId: new Map(), files: [], projectFile: null });
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex", activePath: "main.tex", tree: [] });
  useKnownPrograms.setState({ programs: {} });
  useSnippetStore.setState({ importVsCodeFile: snippets as never });
  useToastStore.getState().reset();
});

describe("importing from another editor", () => {
  it("does not scan editor config folders on open and imports what the user picks", async () => {
    const user = await open();
    expect(mocks.pick).not.toHaveBeenCalled();
    mocks.pick.mockResolvedValueOnce({ kind: "ini", name: "texmaker.ini", text: TEXMAKER });
    await user.click(screen.getByTestId("action-import-pick"));
    expect(await screen.findByRole("button", { name: /^Texmaker/u })).toHaveAttribute("aria-pressed", "true");
    const row = (name: string) => screen.getAllByText(name)[0].closest("label") as HTMLElement;
    expect(row("BibTeX8")).toHaveTextContent("bibtex8 --wolfgang ${BUILD_NAME}");
    expect(await within(row("Asymptote")).findByText(english.import.missing)).toBeInTheDocument();
    expect(within(row("BibTeX8")).queryByText(english.import.missing)).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /Asymptote/u }));
    await user.click(screen.getByRole("button", { name: "Import 3 items" }));
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(saved()).toMatchObject([{ name: "BibTeX8", group: "From Texmaker", languages: ["latex"], keys: "Alt-Shift-F1", runs: "manual" }]);
    expect(Object.keys(JSON.parse(snippets.mock.calls[0][1]))).toEqual(["price", "price 2"]);
    expect(toasts()).toEqual(["Imported 1 action and 2 snippets"]);
  });

  it("switches between picked files and takes an item back in", async () => {
    const user = await open();
    mocks.pick.mockResolvedValueOnce({ kind: "ini", name: "texmaker.ini", text: TEXMAKER });
    await user.click(screen.getByTestId("action-import-pick"));
    mocks.pick.mockResolvedValueOnce({ kind: "ini", name: "texstudio.ini", text: TEXSTUDIO });
    await user.click(screen.getByTestId("action-import-pick"));
    await user.click(screen.getByRole("button", { name: /^TeXstudio/u }));
    const box = screen.getByRole("checkbox", { name: /Glossary/u });
    await user.click(box);
    expect(screen.getByRole("button", { name: "Import 0 items" })).toBeDisabled();
    await user.click(box);
    await user.click(screen.getByRole("button", { name: "Import 1 item" }));
    await waitFor(() => expect(saved()).toMatchObject([{ name: "Glossary", group: "From TeXstudio", steps: [{ command: "makeglossaries ${BUILD_NAME}", folder: "build" }] }]));
    expect(snippets).not.toHaveBeenCalled();
  });

  it("takes over the compiler options that Oleafly can use, next to the ones already there", async () => {
    mocks.check.mockResolvedValueOnce({
      pdflatex: checked(["-synctex=1", "already_on"], ["%.tex", "not_an_option"]),
      xelatex: checked(["-8bit", "added"], ["-file-line-error", "added"], ["--shell-escape", "runs_programs"]),
      lualatex: checked(["--shell-escape", "runs_programs"]),
    });
    const user = await open();
    const command = (id: string, options: string) => `Tools\\Commands\\${id}="${id} ${options} %.tex"`;
    const text = ["[texmaker]", command("pdflatex", "-synctex=1"), command("xelatex", "-8bit -file-line-error --shell-escape"), command("lualatex", "--shell-escape")].join("\n");
    await drop(user, "texstudio.ini", text);
    const box = await screen.findByRole("checkbox", { name: /XeLaTeX/u });
    expect(mocks.check).toHaveBeenCalledWith({ pdflatex: "-synctex=1 %.tex", xelatex: "-8bit -file-line-error --shell-escape %.tex", lualatex: "--shell-escape %.tex" }, false);
    expect(screen.queryByText("pdfLaTeX")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /LuaLaTeX/u })).toBeDisabled();
    expect(screen.getAllByTestId("compiler-option-note-runs_programs")).toHaveLength(2);
    expect(screen.getByText(english.import.compilerNote)).toBeInTheDocument();
    await user.click(box);
    expect(screen.queryByText(english.import.compilerNote)).not.toBeInTheDocument();
    await user.click(box);
    await user.click(screen.getByRole("button", { name: "Import 1 item" }));
    await waitFor(() => expect(mocks.setOptions).toHaveBeenCalledWith({ xelatex: "-8bit -file-line-error" }));
    expect(mocks.save).not.toHaveBeenCalled();
    expect(toasts()).toEqual(["Imported options for 1 compiler"]);
  });

  it("finds nothing in a file whose compile commands were never changed", async () => {
    mocks.check.mockResolvedValueOnce({ pdflatex: checked(["-synctex=1", "already_on"]) });
    const user = await open();
    await drop(user, "texstudio.ini", '[texmaker]\nTools\\Commands\\pdflatex="pdflatex -synctex=1 %.tex"');
    expect(await screen.findByRole("alert")).toHaveTextContent("Oleafly found nothing to import in texstudio.ini.");
  });

  it("reads filtered LaTeX Workshop recipes from a picked VS Code settings.json", async () => {
    const user = await open();
    mocks.pick.mockResolvedValueOnce({
      kind: "vscode",
      name: "settings.json",
      text: JSON.stringify({
        "latex-workshop.latex.tools": [{ name: "gls", command: "makeglossaries", args: ["%DOCFILE%"] }],
        "latex-workshop.latex.recipes": [{ name: "With glossary", tools: ["gls"] }],
      }),
    });
    await user.click(screen.getByTestId("action-import-pick"));
    expect(await screen.findByText("With glossary")).toBeInTheDocument();
  });

  it("reports when a picked file has nothing or cannot be read", async () => {
    const user = await open();
    mocks.pick.mockResolvedValueOnce({ kind: "vscode", name: "settings.json", text: "{}" });
    await user.click(screen.getByTestId("action-import-pick"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Oleafly found nothing to import in settings.json.");
    mocks.pick.mockRejectedValueOnce(new Error("no access"));
    await user.click(screen.getByTestId("action-import-pick"));
    expect(await screen.findByRole("alert")).toHaveTextContent("no access");
  });

  it("stays open with the reason when saving fails", async () => {
    const user = await open();
    mocks.pick.mockResolvedValueOnce({ kind: "ini", name: "texstudio.ini", text: TEXSTUDIO });
    await user.click(screen.getByTestId("action-import-pick"));
    mocks.save.mockRejectedValueOnce(new Error("disk full"));
    await user.click(await screen.findByRole("button", { name: "Import 1 item" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
    expect(isOpen()).toBe(true);
  });

  it("closes with Escape", async () => {
    const user = await open();
    await user.keyboard("{Escape}");
    expect(isOpen()).toBe(false);
  });
});

describe("a dropped file", () => {
  it("can be an action file, which keeps its links and gets new ids where one is taken", async () => {
    const own = { ...testAction("a", []), source: "mine" as const, changed: false };
    useActionStore.setState({ records: [own], byId: new Map([["a", own]]) });
    const user = await open();
    await drop(user, "shared.json", serializeActionFile([testAction("a", [programStep("make")], { name: "Make", runs: "onSave" }), testAction("b", [{ kind: "action", action: "a" }], { name: "All" })]));
    await waitFor(() => expect(isOpen()).toBe(false));
    const [make, all] = saved();
    expect(make.id).not.toBe("a");
    expect(make.runs).toBe("manual");
    expect(all).toMatchObject({ id: "b", steps: [{ kind: "action", action: make.id }] });
    expect(toasts()).toEqual(["Imported 2 actions"]);
  });

  it("can be a macro or a settings file of either editor", async () => {
    const user = await open();
    await drop(user, "figure.txsMacro", JSON.stringify({ formatVersion: 2, name: "Figure", type: "Snippet", tag: "\\includegraphics{%|}" }));
    expect(await screen.findByText("Figure")).toBeInTheDocument();
    expect(screen.getByText("\\includegraphics{…}")).toBeInTheDocument();
    await drop(user, "backup.ini", TEXSTUDIO);
    expect(await screen.findByText("Glossary")).toBeInTheDocument();
    await drop(user, "old.ini", TEXMAKER);
    expect(await screen.findByText("BibTeX8")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(2);
  });

  it("shows a script it can't convert, and doesn't offer it", async () => {
    const user = await open();
    await drop(user, "s.txsMacro", JSON.stringify({ formatVersion: 2, name: "Clever", type: "Script", tag: "editor.write(1)" }));
    expect(await screen.findByText(english.import.cannot)).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });

  it.each([
    ["notes.txt", "x", "Oleafly can't read notes.txt. Choose a .json, .ini or .txsMacro file."],
    ["empty.json", "{}", "Oleafly found nothing to import in empty.json."],
    ["empty.ini", "[texmaker]", "Oleafly found nothing to import in empty.ini."],
    ["huge.ini", "x".repeat(4 * 1024 * 1024 + 1), "huge.ini is too large."],
  ])("says why %s doesn't work", async (name, text, problem) => {
    const user = await open();
    await drop(user, name, text);
    expect(await screen.findByRole("alert")).toHaveTextContent(problem);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
