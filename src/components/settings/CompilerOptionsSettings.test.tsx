// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import type { CheckedCompilerOptions, CompilerId, CompilerLines, CompilerOptionUse, TexDistribution } from "@/lib/tauri";

const { invoke, logError } = vi.hoisted(() => ({ invoke: vi.fn(), logError: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke, Channel: class {} }));
vi.mock("@/lib/log", () => ({ logError }));

import { confirmWord } from "@/lib/test-utils";
import { COMPILER_IDS } from "@/lib/tex-compilers";
import { useCompilerOptionsStore } from "@/store/compiler-options";
import { useEngineStore } from "@/store/engine";
import { CompilerOptionsSettings } from "./CompilerOptionsSettings";

const copy = enSettings.engine.compiling.options;

let saved: CompilerLines;
let uses: Record<string, CompilerOptionUse>;
let saving: () => void;

const distribution = (kind: TexDistribution["kind"] = "texlive", label = "TeX Live 2026"): TexDistribution => ({
  kind,
  label,
  bin_dir: `/tex/${kind}`,
  latexmk: `/tex/${kind}/latexmk`,
  tlmgr: null,
  complete: true,
  needs_perl: false,
  active: true,
  preferred: false,
});

function checked(compiler: CompilerId, line: string): CheckedCompilerOptions {
  const program = compiler === "tectonic" ? "tectonic" : "latexmk";
  const command = (words: string[]) => [
    { text: program, yours: false },
    ...words.map((text) => ({ text, yours: true })),
    { text: "main.tex", yours: false },
  ];
  if (line.includes('"')) return { problem: "open_quote", options: [], command: command([]) };
  const options = line.split(/\s+/).filter(Boolean).map((text) => ({ text, use: uses[text] ?? "added" }));
  return {
    problem: null,
    options,
    command: command(options.filter(({ use }) => use === "added").map(({ text }) => text)),
  };
}

function answer(command: string, args: { lines: CompilerLines }) {
  if (command === "compiler_options") return saved;
  if (command === "check_compiler_options") {
    return Object.fromEntries(COMPILER_IDS.map((id) => [id, checked(id, args.lines[id] ?? "")]));
  }
  if (command === "set_compiler_options") {
    saving();
    if (Object.values(args.lines).some((line) => line.includes('"'))) {
      throw "@oleafly/error:{\"code\":\"tex.compiler_options_open_quote\",\"params\":{}}";
    }
    const merged = { ...saved, ...args.lines };
    saved = Object.fromEntries(Object.entries(merged).filter(([, line]) => line.trim()));
    return saved;
  }
  return undefined;
}

const input = (name: string) =>
  screen.getByRole("textbox", { name: copy.inputLabel.replace("{{compiler}}", name) });
const saves = () => invoke.mock.calls.filter(([command]) => command === "set_compiler_options").map(([, args]) => args.lines);
const command = () => screen.findByTestId("compiler-options-command");

async function openSettings() {
  const view = render(<CompilerOptionsSettings />);
  fireEvent.click(screen.getByTestId("settings-compiler-options-toggle"));
  await command();
  return view;
}

beforeEach(() => {
  saved = {};
  uses = {};
  saving = () => undefined;
  logError.mockClear();
  invoke.mockReset().mockImplementation(async (name: string, args: { lines: CompilerLines }) => answer(name, args));
  useCompilerOptionsStore.setState({ lines: {}, drafts: {} });
  useEngineStore.setState({ distributions: [distribution()], info: null });
});

describe("compiler options", () => {
  it("stay folded away, name the compilers that have some, and check nothing until opened", async () => {
    saved = { xelatex: "-8bit", latexmk: "-time" };
    render(<CompilerOptionsSettings />);
    expect(await screen.findByTestId("compiler-options-changed")).toHaveTextContent("XeLaTeX and latexmk");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("check_compiler_options", expect.anything());
    fireEvent.click(screen.getByTestId("settings-compiler-options-toggle"));
    expect(input("XeLaTeX")).toHaveValue("-8bit");
    expect(input("pdfLaTeX")).toHaveValue("");
  });

  it("are saved when the field is left, not while typing", async () => {
    await openSettings();
    const field = input("pdfLaTeX");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "-file-line-error" } });
    const shown = await command();
    await waitFor(() => expect(shown).toHaveTextContent("latexmk -file-line-error main.tex"));
    expect(within(shown).getByText("-file-line-error").tagName).toBe("MARK");
    expect(saves()).toEqual([]);
    fireEvent.blur(field);
    await waitFor(() => expect(saves()).toEqual([{ pdflatex: "-file-line-error" }]));
    fireEvent.blur(field);
    await waitFor(() => expect(screen.getByTestId("compiler-options-changed")).toHaveTextContent("pdfLaTeX"));
    expect(saves()).toHaveLength(1);
  });

  it("are saved with Enter and when Settings closes in the middle of a line", async () => {
    const view = await openSettings();
    fireEvent.change(input("latexmk"), { target: { value: "-ti" } });
    confirmWord(input("latexmk"));
    fireEvent.change(input("latexmk"), { target: { value: "-time" } });
    fireEvent.keyDown(input("latexmk"), { key: "Enter" });
    await waitFor(() => expect(saves()).toEqual([{ latexmk: "-time" }]));
    fireEvent.change(input("Tectonic"), { target: { value: "--reruns=2" } });
    fireEvent.change(input("pdfLaTeX"), { target: { value: '-jobname "x' } });
    fireEvent.change(input("XeLaTeX"), { target: { value: "-8bit" } });
    view.unmount();
    await waitFor(() => expect(saved).toEqual({ latexmk: "-time", tectonic: "--reruns=2", xelatex: "-8bit" }));
    expect(logError).not.toHaveBeenCalled();
    await openSettings();
    expect(input("pdfLaTeX")).toHaveValue('-jobname "x');
  });

  it("say what happens to each option that isn't simply passed on", async () => {
    uses = {
      "-shell-escape": "runs_programs",
      "-synctex=1": "already_on",
      "-recorder": "already_on",
      "-halt-on-error": "error_setting",
      "-max-print-line=200": "not_here",
      "-cnf-line=main_memory=9": "no_effect",
      "-new": "unknown",
    };
    await openSettings();
    fireEvent.change(input("pdfLaTeX"), { target: { value: `${Object.keys(uses).join(" ")} -8bit` } });
    const note = (use: string) => screen.getByTestId(`compiler-option-note-${use}`);
    await screen.findByTestId("compiler-option-note-runs_programs");
    expect(note("runs_programs")).toHaveTextContent(`-shell-escape ${copy.uses.runs_programs}`);
    expect(note("already_on")).toHaveTextContent(`-synctex=1 -recorder ${copy.uses.already_on}`);
    expect(note("error_setting")).toHaveTextContent(enSettings.engine.compiling.despiteErrors.label);
    expect(note("not_here")).toHaveTextContent("TeX Live 2026 doesn't have this option.");
    expect(note("no_effect")).toHaveTextContent("Use -cnf-line=extra_mem_top=12000000 instead.");
    expect(note("unknown")).toHaveTextContent(copy.uses.unknown);
    expect(input("pdfLaTeX")).toHaveAccessibleDescription(expect.stringContaining(copy.uses.runs_programs));
    expect(input("XeLaTeX")).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByText("-8bit", { selector: "code" })).toBeNull();
  });

  it("keep a line with an open quote in the field and don't call it a failure", async () => {
    await openSettings();
    const field = input("pdfLaTeX");
    fireEvent.change(field, { target: { value: '-jobname "x' } });
    expect(await screen.findByText(copy.lineErrors.open_quote)).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    fireEvent.blur(field);
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(field).toHaveValue('-jobname "x');
    expect(screen.queryByText(copy.saveFailed)).toBeNull();
    expect(logError).not.toHaveBeenCalled();
  });

  it("say so and log it when they can't be saved, and keep what was typed", async () => {
    saving = () => {
      throw new Error("disk full");
    };
    await openSettings();
    const field = input("Tectonic");
    fireEvent.change(field, { target: { value: "--reruns=2" } });
    fireEvent.blur(field);
    expect(await screen.findByText(copy.saveFailed)).toBeInTheDocument();
    expect(logError).toHaveBeenCalledWith("save the compiler options", expect.any(Error));
    expect(field).toHaveValue("--reruns=2");
    saving = () => undefined;
    fireEvent.blur(field);
    await waitFor(() => expect(screen.queryByText(copy.saveFailed)).toBeNull());
  });

  it("offer useful options that can be ticked on and off", async () => {
    saved = { pdflatex: "-8bit" };
    useEngineStore.setState({ distributions: [distribution("miktex", "MiKTeX")] });
    await openSettings();
    fireEvent.keyDown(screen.getByTestId("compiler-options-add-pdflatex"), { key: "Enter" });
    const memory = await screen.findByTestId("compiler-option--extra-mem-top=12000000");
    expect(memory).toHaveTextContent(copy.benefits.moreMemory);
    fireEvent.click(memory);
    await waitFor(() => expect(saves()).toEqual([{ pdflatex: "-8bit -extra-mem-top=12000000" }]));
    await waitFor(() => expect(memory).toHaveAttribute("aria-checked", "true"));
    fireEvent.click(memory);
    await waitFor(() => expect(saves().at(-1)).toEqual({ pdflatex: "-8bit" }));
  });

  it("can be reset one by one or all together", async () => {
    saved = { pdflatex: "-8bit", tectonic: "--reruns=2", latexmk: "-time" };
    await openSettings();
    fireEvent.click(screen.getByTestId("compiler-options-reset-latexmk"));
    expect(input("latexmk")).toHaveFocus();
    await waitFor(() => expect(saved).toEqual({ pdflatex: "-8bit", tectonic: "--reruns=2" }));
    fireEvent.click(await screen.findByTestId("compiler-options-clear"));
    await waitFor(() => expect(saved).toEqual({}));
    await waitFor(() => expect(input("pdfLaTeX")).toHaveValue(""));
    expect(screen.queryByTestId("compiler-options-changed")).toBeNull();
  });

  it("stay empty when a line is left by pressing its reset button", async () => {
    await openSettings();
    const field = input("pdfLaTeX");
    fireEvent.change(field, { target: { value: "-8bit" } });
    fireEvent.blur(field);
    fireEvent.click(screen.getByTestId("compiler-options-reset-pdflatex"));
    await waitFor(() => expect(saves()).toEqual([{ pdflatex: "-8bit" }, { pdflatex: "" }]));
    expect(saved).toEqual({});
    expect(field).toHaveValue("");
  });

  it("say when there is no system TeX and when PhiTeX steps aside", async () => {
    useEngineStore.setState({
      distributions: [],
      info: { kind: "none", lualatex: null, tlmgr: null, version: null, latexmk: null, phitex_enabled: true, phitex: "/p" },
    });
    await openSettings();
    expect(screen.getByText(copy.noSystemTex)).toBeInTheDocument();
    expect(screen.getByText(copy.phitex)).toBeInTheDocument();
    expect(await command()).toHaveTextContent("Command for Tectonic");
  });
});
