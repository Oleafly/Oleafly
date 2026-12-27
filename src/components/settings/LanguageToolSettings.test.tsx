// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import errors from "@/i18n/locales/en/errors.json";
import shell from "@/i18n/locales/en/shell.json";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { useSettingsStore } from "@/store/settings";
import { LanguageToolSettings } from "./LanguageToolSettings";

const text = shell.settings.general.languageTool;

beforeEach(() => {
  mocks.invoke.mockReset().mockResolvedValue({ languages: ["de-DE", "fr"] });
  useSettingsStore.setState({ languageTool: false, languageToolServer: "http://localhost:8081", dictionaryLocale: "de_DE", offline: false });
});

describe("LanguageToolSettings", () => {
  it("shows the server only once it is on", async () => {
    render(<LanguageToolSettings />);
    expect(screen.queryByText(text.where)).toBeNull();
    await userEvent.click(screen.getByRole("switch", { name: text.label }));
    expect(useSettingsStore.getState().languageTool).toBe(true);
    expect(screen.getByText(text.where)).toBeInTheDocument();
    expect(screen.getByText(text.localHelp.replace("{{address}}", "http://localhost:8081"))).toBeInTheDocument();
  });

  it("tests the connection and names the language", async () => {
    useSettingsStore.setState({ languageTool: true });
    render(<LanguageToolSettings />);
    await userEvent.click(screen.getByTestId("language-tool-test"));
    expect(mocks.invoke).toHaveBeenCalledWith("language_tool_status", { server: "http://localhost:8081", offline: false });
    expect(await screen.findByText(/German/u)).toHaveTextContent("Connected");
  });

  it("says when the server can't be reached or lacks the language", async () => {
    useSettingsStore.setState({ languageTool: true });
    render(<LanguageToolSettings />);
    mocks.invoke.mockRejectedValueOnce(`@oleafly/error:${JSON.stringify({ code: "language_tool.unreachable" })}`);
    await userEvent.click(screen.getByTestId("language-tool-test"));
    expect(await screen.findByText(errors.language_tool.unreachable)).toBeInTheDocument();
    mocks.invoke.mockResolvedValueOnce({ languages: ["fr"] });
    await userEvent.click(screen.getByTestId("language-tool-test"));
    expect(await screen.findByText(/can't check German/u)).toBeInTheDocument();
  });

  it("saves another address", async () => {
    useSettingsStore.setState({ languageTool: true, languageToolServer: "https://lt.example.org" });
    render(<LanguageToolSettings />);
    const field = screen.getByRole("textbox", { name: text.address });
    await userEvent.clear(field);
    await userEvent.type(field, "https://other.example.org");
    await userEvent.click(screen.getByRole("button", { name: text.save }));
    expect(useSettingsStore.getState().languageToolServer).toBe("https://other.example.org");
  });

  it("switches between this computer, languagetool.org and an address of one's own", async () => {
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.scrollIntoView = vi.fn();
    useSettingsStore.setState({ languageTool: true });
    render(<LanguageToolSettings />);
    const pick = async (index: number) => {
      await userEvent.click(screen.getByRole("combobox"));
      await userEvent.click((await screen.findAllByRole("option"))[index]);
    };
    await pick(1);
    expect(useSettingsStore.getState().languageToolServer).toBe("https://api.languagetool.org");
    expect(screen.queryByRole("textbox", { name: text.address })).toBeNull();
    await pick(2);
    expect(screen.getByRole("textbox", { name: text.address })).toBeInTheDocument();
    expect(useSettingsStore.getState().languageToolServer).toBe("https://api.languagetool.org");
    await pick(0);
    expect(useSettingsStore.getState().languageToolServer).toBe("http://localhost:8081");
  });
});
