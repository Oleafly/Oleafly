// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enCore from "@/i18n/locales/en/core.json" with { type: "json" };
import enEditor from "@/i18n/locales/en/editor.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };

const mocks = vi.hoisted(() => ({
  tauri: true,
  invoke: vi.fn(),
  logError: vi.fn(async () => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  isTauri: () => mocks.tauri,
}));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

import { resetSystemFontsCache } from "@/lib/system-fonts";
import { useSettingsStore } from "@/store/settings";
import { ModalShell } from "@/components/ui/modal-shell";
import {
  FONT_TYPING_DELAY_MS,
  SystemFontSettingsRow,
  isInstalledFont,
  systemFontOptions,
  type SystemFontUse,
} from "./SystemFontPicker";

const LABELS = { systemDefault: "Default", monospace: "Mono", script: (code: string) => `${code} letters` };
const RTL_FAMILIES = [
  { name: "Fira Code", monospace: true, rtlScripts: [] },
  { name: "Segoe UI", monospace: false, rtlScripts: ["Arab", "Hebr"] },
  { name: "Vazir Code", monospace: true, rtlScripts: ["Arab"] },
];
const FAMILIES = [
  { name: "Arial", monospace: false },
  { name: "Fira Code", monospace: true },
  { name: "iA Writer Mono S", monospace: true },
  { name: "iA Writer Quattro S", monospace: false },
];
const FONT_LABEL = enSettings.appearance.editor.font.label;
const MONOSPACE = enSettings.appearance.editor.font.monospace;
const APP_FONT_LABEL = enSettings.appearance.app.font.label;
const RTL_FONT_LABEL = enSettings.appearance.editor.rtlFont.label;
const DIALOG_LABEL = "Settings";
const RESET = "Reset";
const CLOSE_LABEL = "Close";

const FONT_SETTING = {
  editor: ["editorFontFamily", "setEditorFontFamily", FONT_LABEL],
  app: ["appFontFamily", "setAppFontFamily", APP_FONT_LABEL],
  rtl: ["editorRtlFontFamily", "setEditorRtlFontFamily", RTL_FONT_LABEL],
} as const;

function Picker({ use = "editor" }: Readonly<{ use?: SystemFontUse }>) {
  const [family, setFamily, label] = FONT_SETTING[use];
  const value = useSettingsStore((state) => state[family]);
  const setValue = useSettingsStore((state) => state[setFamily]);
  return (
    <SystemFontSettingsRow
      testId="font-row"
      id="font"
      use={use}
      label={label}
      description="Pick a font"
      value={value}
      onChange={setValue}
    />
  );
}

function preview(name: string) {
  return `"${name}", var(--font-sans-default)`;
}

function checkedOption() {
  const checked = screen.queryAllByRole("option").filter((option) => option.dataset.checked);
  expect(checked.length).toBeLessThanOrEqual(1);
  return checked[0]?.textContent ?? null;
}

function optionTexts() {
  return screen.queryAllByRole("option").map((option) => option.textContent);
}

beforeEach(() => {
  mocks.tauri = true;
  mocks.invoke.mockResolvedValue(FAMILIES);
  useSettingsStore.setState({ editorFontFamily: "", appFontFamily: "", editorRtlFontFamily: "" });
});

afterEach(() => {
  resetSystemFontsCache();
  mocks.invoke.mockReset();
  mocks.logError.mockClear();
});

describe("systemFontOptions", () => {
  it("puts the default first and monospaced families before the rest", () => {
    expect(systemFontOptions(FAMILIES, "", LABELS, "editor")).toEqual([
      { value: "", label: "Default" },
      { value: "Fira Code", preview: preview("Fira Code"), badges: [{ id: "monospace", label: "Mono" }] },
      { value: "iA Writer Mono S", preview: preview("iA Writer Mono S"), badges: [{ id: "monospace", label: "Mono" }] },
      { value: "Arial", preview: preview("Arial"), badges: [] },
      { value: "iA Writer Quattro S", preview: preview("iA Writer Quattro S"), badges: [] },
    ]);
  });

  it("filters by name without the default entry while searching", () => {
    expect(systemFontOptions(FAMILIES, " IA writer ", LABELS, "editor").map((option) => option.value)).toEqual([
      "iA Writer Mono S",
      "iA Writer Quattro S",
    ]);
  });

  it("offers every installed family, however many there are", () => {
    const many = Array.from({ length: 400 }, (_, index) => ({ name: `Font ${index}`, monospace: false }));
    expect(systemFontOptions(many, "", LABELS, "editor")).toHaveLength(401);
    expect(systemFontOptions(many, "font 39", LABELS, "editor").map((option) => option.value)).toEqual([
      "Font 39",
      "Font 390",
      "Font 391",
      "Font 392",
      "Font 393",
      "Font 394",
      "Font 395",
      "Font 396",
      "Font 397",
      "Font 398",
      "Font 399",
    ]);
  });

  it("previews the macOS system monospace font through its system name", () => {
    expect(systemFontOptions([{ name: "SF Mono", monospace: true }], "", LABELS, "editor")[1]?.preview).toBe(
      '"SF Mono", ui-monospace, var(--font-sans-default)',
    );
  });

  it("lists only fonts with right-to-left letters until a search asks for others", () => {
    expect(systemFontOptions(RTL_FAMILIES, "", LABELS, "rtl")).toEqual([
      { value: "", label: "Default" },
      {
        value: "Segoe UI",
        preview: preview("Segoe UI"),
        badges: [
          { id: "Arab", label: "Arab letters" },
          { id: "Hebr", label: "Hebr letters" },
        ],
      },
      { value: "Vazir Code", preview: preview("Vazir Code"), badges: [{ id: "Arab", label: "Arab letters" }] },
    ]);
    expect(systemFontOptions(RTL_FAMILIES, "code", LABELS, "rtl").map((option) => option.value)).toEqual([
      "Vazir Code",
      "Fira Code",
    ]);
  });

  it("lists every font when none is known to have right-to-left letters", () => {
    expect(systemFontOptions(FAMILIES, "", LABELS, "rtl")).toHaveLength(FAMILIES.length + 1);
  });

  it("keeps name order without badges when monospaced fonts are not preferred", () => {
    expect(systemFontOptions(FAMILIES, "", LABELS, "app").map((option) => [option.value, option.badges])).toEqual([
      ["", undefined],
      ["Arial", []],
      ["Fira Code", []],
      ["iA Writer Mono S", []],
      ["iA Writer Quattro S", []],
    ]);
  });
});

describe("isInstalledFont", () => {
  it("knows installed names however they are cased, the default, and the macOS system monospace font", () => {
    expect(isInstalledFont(" fira  code ", FAMILIES)).toBe(true);
    expect(isInstalledFont("", FAMILIES)).toBe(true);
    expect(isInstalledFont("SF Mono", FAMILIES)).toBe(true);
    expect(isInstalledFont("Berkeley Mono", FAMILIES)).toBe(false);
  });
});

describe("SystemFontPicker", () => {
  it("lists the installed fonts and applies the one picked", async () => {
    render(<Picker />);
    const input = screen.getByRole("combobox", { name: FONT_LABEL });
    expect(input).toHaveAttribute("placeholder", enCore.fonts.systemDefault);
    fireEvent.click(input);
    await waitFor(() =>
      expect(optionTexts()).toEqual([
        enCore.fonts.systemDefault,
        `Fira Code${MONOSPACE}`,
        `iA Writer Mono S${MONOSPACE}`,
        "Arial",
        "iA Writer Quattro S",
      ]),
    );
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(checkedOption()).toBe(enCore.fonts.systemDefault);
    fireEvent.click(screen.getByRole("option", { name: "iA Writer Quattro S" }));
    expect(useSettingsStore.getState().editorFontFamily).toBe("iA Writer Quattro S");
    expect(input).toHaveValue("iA Writer Quattro S");
    fireEvent.click(input);
    expect(checkedOption()).toBe("iA Writer Quattro S");
  });

  it("offers fonts with right-to-left letters, naming the scripts they draw", async () => {
    mocks.invoke.mockResolvedValue(RTL_FAMILIES);
    render(<Picker use="rtl" />);
    const input = screen.getByRole("combobox", { name: RTL_FONT_LABEL });
    fireEvent.click(input);
    await waitFor(() =>
      expect(optionTexts()).toEqual([enCore.fonts.systemDefault, "Segoe UIArabicHebrew", "Vazir CodeArabic"]),
    );
    fireEvent.click(screen.getByRole("option", { name: /Vazir Code/ }));
    expect(useSettingsStore.getState().editorRtlFontFamily).toBe("Vazir Code");
    expect(useSettingsStore.getState().editorFontFamily).toBe("");
    expect(screen.queryByTestId("font-row-missing")).toBeNull();
  });

  it("says when the chosen font has no right-to-left letters", async () => {
    mocks.invoke.mockResolvedValue(RTL_FAMILIES);
    useSettingsStore.setState({ editorRtlFontFamily: "fira code" });
    render(<Picker use="rtl" />);
    expect(await screen.findByTestId("font-row-missing")).toHaveTextContent(
      enSettings.appearance.editor.rtlFont.noLetters.replace("{{font}}", "fira code"),
    );
    act(() => useSettingsStore.setState({ editorRtlFontFamily: "Vazirmatn" }));
    expect(screen.getByTestId("font-row-missing")).toHaveTextContent(
      enSettings.appearance.fontNotInstalled.replace("{{font}}", "Vazirmatn"),
    );
    act(() => useSettingsStore.setState({ editorRtlFontFamily: "" }));
    expect(screen.queryByTestId("font-row-missing")).toBeNull();
  });

  it("marks the chosen font however its name is cased or spaced", async () => {
    useSettingsStore.setState({ editorFontFamily: "  fira   code " });
    render(<Picker />);
    fireEvent.click(screen.getByRole("combobox", { name: FONT_LABEL }));
    await waitFor(() => expect(checkedOption()).toBe(`Fira Code${MONOSPACE}`));
    expect(screen.getAllByRole("option").filter((option) => option.dataset.checked)).toHaveLength(1);
    expect(screen.getAllByRole("option").map((option) => option.dataset.value)).toEqual([
      "",
      "Fira Code",
      "iA Writer Mono S",
      "Arial",
      "iA Writer Quattro S",
    ]);
  });

  it("says it is looking for fonts until the list arrives", async () => {
    let resolve!: (families: typeof FAMILIES) => void;
    mocks.invoke.mockReturnValue(new Promise((next) => (resolve = next)));
    render(<Picker />);
    fireEvent.focus(screen.getByRole("combobox", { name: FONT_LABEL }));
    expect(screen.getByRole("listbox", { name: enEditor.documentSettings.availableFonts })).toHaveTextContent(
      enEditor.documentSettings.fontsLoading,
    );
    resolve(FAMILIES);
    await waitFor(() => expect(optionTexts()).toHaveLength(5));
  });

  it("uses a typed name that the list does not have and goes back to the default when cleared", async () => {
    useSettingsStore.setState({ editorFontFamily: "Fira Code" });
    render(<Picker />);
    const input = screen.getByRole("combobox", { name: FONT_LABEL });
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalled());
    fireEvent.change(input, { target: { value: "Berkeley Mono" } });
    expect(input).toHaveValue("Berkeley Mono");
    await waitFor(() => expect(useSettingsStore.getState().editorFontFamily).toBe("Berkeley Mono"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(await screen.findByRole("option", { name: enCore.fonts.systemDefault }));
    expect(useSettingsStore.getState().editorFontFamily).toBe("");
  });

  it("warns once editing ends when the saved font is not installed", async () => {
    useSettingsStore.setState({ editorFontFamily: "Fira Code" });
    render(<Picker />);
    const input = screen.getByRole("combobox", { name: FONT_LABEL });
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalled());
    expect(screen.queryByTestId("font-row-missing")).toBeNull();

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Berkeley Mono" } });
    expect(screen.queryByTestId("font-row-missing")).toBeNull();
    fireEvent.blur(input);
    expect(await screen.findByTestId("font-row-missing")).toHaveTextContent(
      enSettings.appearance.fontNotInstalled.replace("{{font}}", "Berkeley Mono"),
    );
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("does not warn about a missing font outside the desktop app", () => {
    mocks.tauri = false;
    useSettingsStore.setState({ editorFontFamily: "Berkeley Mono" });
    render(<Picker />);
    expect(screen.queryByTestId("font-row-missing")).toBeNull();
  });

  it("selects the name on focus so typing replaces it", async () => {
    useSettingsStore.setState({ editorFontFamily: "Fira Code" });
    render(<Picker />);
    const input = screen.getByRole<HTMLInputElement>("combobox", { name: FONT_LABEL });
    fireEvent.focus(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Fira Code".length]);
  });

  it("opens on the chosen font and moves the highlight with the arrow keys", async () => {
    useSettingsStore.setState({ editorFontFamily: "Arial" });
    render(<Picker />);
    const input = screen.getByRole("combobox", { name: FONT_LABEL });
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalled());
    await act(async () => {});
    fireEvent.click(input);
    const active = () => document.getElementById(input.getAttribute("aria-activedescendant") ?? "")?.dataset.value;
    await waitFor(() => expect(active()).toBe("Arial"));
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(active()).toBe("iA Writer Quattro S");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(active()).toBe("iA Writer Mono S");
  });

  it("closes only the font list on Escape when it sits in a dialog", async () => {
    const onClose = vi.fn();
    render(
      <ModalShell open onClose={onClose} closeLabel={CLOSE_LABEL} label={DIALOG_LABEL}>
        <Picker />
      </ModalShell>,
    );
    const input = screen.getByRole("combobox", { name: FONT_LABEL });
    await waitFor(() => expect(input).toHaveFocus());
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    expect(input).toHaveAttribute("data-modal-escape-inner", "");

    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(input).not.toHaveAttribute("data-modal-escape-inner");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("applies a typed name once typing pauses instead of on every key", async () => {
    vi.useFakeTimers();
    try {
      const setEditorFontFamily = vi.spyOn(useSettingsStore.getState(), "setEditorFontFamily");
      render(<Picker />);
      const input = screen.getByRole("combobox", { name: FONT_LABEL });
      for (const text of ["B", "Be", "Ber", "Berkeley"]) fireEvent.change(input, { target: { value: text } });
      expect(input).toHaveValue("Berkeley");
      expect(useSettingsStore.getState().editorFontFamily).toBe("");
      act(() => vi.advanceTimersByTime(FONT_TYPING_DELAY_MS - 1));
      expect(useSettingsStore.getState().editorFontFamily).toBe("");
      act(() => vi.advanceTimersByTime(1));
      expect(useSettingsStore.getState().editorFontFamily).toBe("Berkeley");
      expect(setEditorFontFamily).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies a typed name right away when the field loses focus or the picker closes", () => {
    const view = render(<Picker />);
    const input = screen.getByRole("combobox", { name: FONT_LABEL });
    fireEvent.change(input, { target: { value: "Berkeley Mono" } });
    fireEvent.blur(input);
    expect(useSettingsStore.getState().editorFontFamily).toBe("Berkeley Mono");

    fireEvent.change(input, { target: { value: "Fira Code" } });
    view.unmount();
    expect(useSettingsStore.getState().editorFontFamily).toBe("Fira Code");
  });

  it("offers the suggested fonts when the system list cannot be read", async () => {
    mocks.invoke.mockRejectedValue(new Error("scan failed"));
    render(<Picker />);
    fireEvent.click(screen.getByRole("combobox", { name: FONT_LABEL }));
    await waitFor(() => expect(optionTexts()).toContain(`JetBrains Mono${MONOSPACE}`));
    expect(mocks.logError).toHaveBeenCalledWith("list system fonts for the editor font", expect.any(Error));
  });

  it("lists every installed font by name for the app font and applies the one picked", async () => {
    render(<Picker use="app" />);
    const input = screen.getByRole("combobox", { name: APP_FONT_LABEL });
    fireEvent.click(input);
    await waitFor(() =>
      expect(optionTexts()).toEqual([
        enCore.fonts.systemDefault,
        "Arial",
        "Fira Code",
        "iA Writer Mono S",
        "iA Writer Quattro S",
      ]),
    );
    fireEvent.click(screen.getByRole("option", { name: "iA Writer Quattro S" }));
    expect(useSettingsStore.getState().appFontFamily).toBe("iA Writer Quattro S");
    expect(useSettingsStore.getState().editorFontFamily).toBe("");
  });

  it("offers the suggested app fonts outside the desktop app", () => {
    mocks.tauri = false;
    render(<Picker use="app" />);
    fireEvent.click(screen.getByRole("combobox", { name: APP_FONT_LABEL }));
    expect(optionTexts()).toEqual([
      enCore.fonts.systemDefault,
      "Inter",
      "Helvetica Neue",
      "Segoe UI",
      "Georgia",
    ]);
  });

  it("offers the suggested fonts outside the desktop app without asking for the system list", () => {
    mocks.tauri = false;
    render(<Picker />);
    fireEvent.click(screen.getByRole("combobox", { name: FONT_LABEL }));
    expect(optionTexts()).toEqual([
      enCore.fonts.systemDefault,
      `JetBrains Mono${MONOSPACE}`,
      `Fira Code${MONOSPACE}`,
      `Cascadia Code${MONOSPACE}`,
      `SF Mono${MONOSPACE}`,
      `Menlo${MONOSPACE}`,
      `Consolas${MONOSPACE}`,
    ]);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("puts an extra control beside the picker when the row has one", () => {
    mocks.tauri = false;
    render(
      <SystemFontSettingsRow
        testId="font-row"
        id="font"
        use="app"
        label={APP_FONT_LABEL}
        description="Pick a font"
        value=""
        onChange={() => undefined}
        adornment={<button type="button">{RESET}</button>}
      />,
    );
    const reset = screen.getByRole("button", { name: "Reset" });
    const picker = screen.getByRole("combobox", { name: APP_FONT_LABEL });
    expect(reset.parentElement?.contains(picker)).toBe(true);
    expect(reset.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
