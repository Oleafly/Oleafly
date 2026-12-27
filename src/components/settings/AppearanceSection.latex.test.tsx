// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import { slide } from "@/lib/test-utils";
import { installCanvas } from "@/lib/test-canvas";
import { useSettingsStore } from "@/store/settings";

vi.mock("@/lib/theme", () => ({
  applyTheme: vi.fn(),
  currentTheme: () => "light",
  subscribeTheme: () => () => undefined,
  useAppTheme: () => "light",
  useTheme: () => ({ preference: "light", theme: "light", setPreference: vi.fn(), toggleTheme: vi.fn() }),
}));

import { AppearanceSection } from "./AppearanceSection";

const { editor, preview, tabs } = enSettings.appearance;

async function openTab(name: string) {
  const user = userEvent.setup();
  render(<AppearanceSection />);
  await user.click(screen.getByRole("tab", { name }));
  return user;
}

const settings = () => useSettingsStore.getState();
const latexSwitch = (name: string) => within(screen.getByRole("region", { name: editor.latex.title })).getByRole("switch", { name });

beforeEach(() => {
  installCanvas(null);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  useSettingsStore.setState({
    editorMathTabOut: false,
    editorMathCells: false,
    editorGrowBrackets: false,
    latexFormatOnSave: false,
    latexFormatterAlign: false,
    latexFormatterIndent: 2,
    latexFormatterWrap: false,
    latexFormatterLineWidth: 80,
    scrollSync: false,
  });
});

describe("settings for LaTeX in the editor tab", () => {
  it("turn the keys for math on one by one", async () => {
    const user = await openTab(tabs.editor);
    await user.click(screen.getByRole("switch", { name: editor.mathTabOut.label }));
    expect(settings()).toMatchObject({ editorMathTabOut: true, editorMathCells: false, editorGrowBrackets: false });
    await user.click(screen.getByRole("switch", { name: editor.mathCells.label }));
    await user.click(screen.getByRole("switch", { name: editor.growBrackets.label }));
    expect(settings()).toMatchObject({ editorMathTabOut: true, editorMathCells: true, editorGrowBrackets: true });
  }, 20_000);

  it("set up the formatter, with a line width only while long lines are broken", async () => {
    const user = await openTab(tabs.editor);
    await user.click(latexSwitch(editor.latex.formatOnSave.label));
    await user.click(latexSwitch(editor.latex.align.label));
    slide(screen.getByTestId("settings-latex-indent"), 4);
    expect(settings()).toMatchObject({ latexFormatOnSave: true, latexFormatterAlign: true, latexFormatterIndent: 4 });
    expect(screen.queryByTestId("settings-row-latex-line-width")).toBeNull();
    await user.click(latexSwitch(editor.latex.wrap.label));
    slide(screen.getByTestId("settings-latex-line-width"), 100);
    expect(settings()).toMatchObject({ latexFormatterWrap: true, latexFormatterLineWidth: 100 });
  }, 20_000);
});

it("scrolling together is a switch in the preview tab", async () => {
  const user = await openTab(tabs.pdf);
  await user.click(await screen.findByRole("switch", { name: preview.scrollSync.label }, { timeout: 10_000 }));
  expect(settings().scrollSync).toBe(true);
}, 20_000);
