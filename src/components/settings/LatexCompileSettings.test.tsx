// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: async () => ({}) }));

import { COMPILER_IDS } from "@/lib/tex-compilers";
import { useCompileStore } from "@/store/compile";
import { openCompilerOptionsSettings, useCompilerOptionsStore } from "@/store/compiler-options";
import { useSettingsStore } from "@/store/settings";
import { EngineSection } from "./EngineSection";

const copy = enSettings.engine.compiling;
const save = vi.fn(async () => {});
const load = vi.fn(async () => {});

const toggle = (label: string) => screen.getByRole("switch", { name: label });
const reset = () => screen.getByRole("button", { name: enSettings.reset.button });

beforeEach(() => {
  save.mockReset().mockResolvedValue(undefined);
  Element.prototype.scrollIntoView = vi.fn();
  useCompileStore.setState({ stopOnFirstError: false, checkSyntaxBeforeCompile: true });
  useCompilerOptionsStore.setState({ lines: {}, load, save });
  useSettingsStore.setState({ settingsScrollTarget: null });
  useSettingsStore.getState().resetEnginePreferences();
});

describe("how LaTeX documents compile by default", () => {
  it("keeps going after errors unless the switch is turned off", () => {
    render(<EngineSection />);
    expect(toggle(copy.despiteErrors.label)).toBeChecked();
    fireEvent.click(toggle(copy.despiteErrors.label));
    expect(useCompileStore.getState().stopOnFirstError).toBe(true);
    fireEvent.click(toggle(copy.checkSyntax.label));
    expect(useCompileStore.getState().checkSyntaxBeforeCompile).toBe(false);
  });

  it("goes back to the defaults together with the compiler options", async () => {
    useCompileStore.setState({ stopOnFirstError: true, checkSyntaxBeforeCompile: false });
    useCompilerOptionsStore.setState({ lines: { latexmk: "-time" } });
    render(<EngineSection />);
    expect(reset()).toHaveAccessibleDescription(enSettings.reset.changed);
    fireEvent.click(reset());
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: enSettings.reset.button }));
    expect(useCompileStore.getState()).toMatchObject({ stopOnFirstError: false, checkSyntaxBeforeCompile: true });
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(Object.fromEntries(COMPILER_IDS.map((compiler) => [compiler, ""]))),
    );
  });

  it("counts compiler options alone as a change", () => {
    useCompilerOptionsStore.setState({ lines: { latexmk: "-time" } });
    render(<EngineSection />);
    expect(reset()).toHaveAccessibleDescription(enSettings.reset.changed);
  });

  it("opens the compiler options when the compile menu asks for them", async () => {
    render(<EngineSection />);
    expect(screen.queryByTestId("compiler-options-tectonic")).toBeNull();
    act(openCompilerOptionsSettings);
    expect(await screen.findByTestId("compiler-options-tectonic")).toBeInTheDocument();
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();
  });
});
