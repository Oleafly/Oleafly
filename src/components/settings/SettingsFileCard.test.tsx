// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "@/lib/tauri";
import type { CloudProviderKind } from "@/lib/cloud";

const mocks = vi.hoisted(() => ({
  cloudSettingsDownload: vi.fn(),
  cloudSettingsApplied: vi.fn(async () => undefined),
  cloudState: vi.fn(),
  cloudConnectCancel: vi.fn(async () => undefined),
  getConfig: vi.fn(),
  setConfig: vi.fn(),
  appVersion: vi.fn(async () => "0.4.6"),
  pickSettingsFile: vi.fn(),
  writeBytesFile: vi.fn(async () => undefined),
  pickSavePath: vi.fn(),
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/cloud", () => ({
  cloudSettingsDownload: mocks.cloudSettingsDownload,
  cloudSettingsApplied: mocks.cloudSettingsApplied,
  cloudState: mocks.cloudState,
  cloudConnectCancel: mocks.cloudConnectCancel,
}));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn(async () => undefined) }));
vi.mock("@/lib/tauri", () => ({
  getConfig: mocks.getConfig,
  setConfig: mocks.setConfig,
  appVersion: mocks.appVersion,
  writeBytesFile: mocks.writeBytesFile,
}));
vi.mock("@/lib/settings-file/native", () => ({ pickSettingsFile: mocks.pickSettingsFile }));
vi.mock("@/lib/native-file-dialog", () => ({ pickSavePath: mocks.pickSavePath }));
vi.mock("@/lib/toast", () => ({ toast: mocks.toast }));
vi.mock("@/i18n/desktop", () => ({ changeLocalePreference: vi.fn(async () => undefined) }));
vi.mock("@/lib/settings-file/transfer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/settings-file/transfer")>();
  return {
    ...actual,
    readSettingsFile: vi.fn(actual.readSettingsFile),
    serializeSettingsDocument: vi.fn(actual.serializeSettingsDocument),
  };
});

import { loadNamespace } from "@/i18n";
import { APP_ERROR_PREFIX } from "@/lib/app-error";
import { base64ToBytes } from "@/lib/base64";
import { readSettingsFile, serializeSettingsDocument, type SettingsFileProblem } from "@/lib/settings-file/transfer";
import { requestThemeToggle } from "@/lib/theme";
import { useCloudStore } from "@/store/cloud";
import { useSettingsStore } from "@/store/settings";
import { ThemeProvider } from "@/lib/theme";
import SettingsFileCardView from "./SettingsFileCard";

function SettingsFileCard() {
  return (
    <ThemeProvider>
      <SettingsFileCardView />
    </ThemeProvider>
  );
}

const initialSettings = useSettingsStore.getState();
const initialCloud = useCloudStore.getState();

const config = {
  ai_system_prompt: "",
  ai_pdf_capture: true,
  ai_personas: [],
  ai_starter_personas_seeded: true,
  checkpoints_enabled: true,
  checkpoint_notifications: true,
} as unknown as AppConfig;

async function chooseLocalImport() {
  await userEvent.click(screen.getByTestId("settings-file-import"));
  await userEvent.click(await screen.findByTestId("settings-file-import-local"));
}

function connectedCloud(provider: CloudProviderKind = "dropbox") {
  useCloudStore.setState({
    status: "connected",
    state: {
      status: "connected",
      provider,
      email: "ada@uni.edu",
      displayName: null,
      deviceName: "Desk",
      enabled: true,
      lastEmail: "ada@uni.edu",
      lastProvider: "dropbox",
      lastSyncedMs: 0,
      lastError: null,
      quotaFull: false,
      linkedCount: 0,
      projects: [],
    },
  });
}

async function chooseCloudImport() {
  await userEvent.click(screen.getByTestId("settings-file-import"));
  await userEvent.click(await screen.findByTestId("settings-file-import-cloud"));
}

function settingsFile(body: Record<string, unknown>) {
  return { name: "class.json", text: JSON.stringify(body) };
}

beforeAll(async () => {
  await loadNamespace("settingsFile");
});

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.setState(initialSettings, true);
  useCloudStore.setState(initialCloud, true);
  mocks.getConfig.mockResolvedValue(config);
  mocks.setConfig.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("SettingsFileCard", () => {
  it("exports the settings as pretty JSON to the chosen file", async () => {
    mocks.pickSavePath.mockResolvedValue("/Users/me/Desktop/oleafly-settings.json");
    render(<SettingsFileCard />);
    await userEvent.click(screen.getByTestId("settings-file-export"));
    await waitFor(() => expect(mocks.writeBytesFile).toHaveBeenCalledTimes(1));
    expect(mocks.pickSavePath).toHaveBeenCalledWith(
      expect.objectContaining({ defaultPath: "oleafly-settings.json" }),
    );
    const [destination, base64] = mocks.writeBytesFile.mock.calls[0] as unknown as [string, string];
    expect(destination).toBe("/Users/me/Desktop/oleafly-settings.json");
    const text = new TextDecoder().decode(base64ToBytes(base64));
    const exported = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(exported)[0]).toBe("general");
    expect(exported).not.toHaveProperty("oleafly");
    expect(exported).toMatchObject({
      appearance: { app: { fontSize: 16 }, editor: { fontSize: 13 }, terminal: { fontSize: 12 } },
    });
    expect(text.startsWith('{\n  "general": {\n')).toBe(true);
    expect(mocks.toast.success).toHaveBeenCalledWith("Exported oleafly-settings.json to disk");
  });

  it("does nothing when the save dialog is cancelled", async () => {
    mocks.pickSavePath.mockResolvedValue(null);
    render(<SettingsFileCard />);
    await userEvent.click(screen.getByTestId("settings-file-export"));
    await waitFor(() => expect(screen.getByTestId("settings-file-export")).toBeEnabled());
    expect(mocks.writeBytesFile).not.toHaveBeenCalled();
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it("reports a failed export", async () => {
    mocks.pickSavePath.mockResolvedValue("/tmp/x.json");
    mocks.writeBytesFile.mockRejectedValueOnce(new Error("disk full"));
    render(<SettingsFileCard />);
    await userEvent.click(screen.getByTestId("settings-file-export"));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't save the settings file."));
  });

  it("lists rejected values and changes nothing", async () => {
    mocks.pickSettingsFile.mockResolvedValue(
      settingsFile({ appearance: { app: { fontSize: 99 }, editor: { lineWrap: "maybe" } } }),
    );
    render(<SettingsFileCard />);
    await chooseLocalImport();
    const problem = await screen.findByTestId("settings-file-problem");
    expect(problem).toHaveTextContent("class.json wasn't imported");
    expect(problem).toHaveTextContent(
      "The settings config you tried to import is invalid, please fix these errors and try importing again:",
    );
    expect(within(problem).getAllByRole("listitem")).toHaveLength(2);
    expect(problem).toHaveTextContent("appearance.app.fontSize must be a number from 13 to 20");
    expect(problem).toHaveTextContent("appearance.editor.lineWrap must be true or false");
    expect(useSettingsStore.getState().appFontSize).toBe(16);
    await userEvent.click(within(problem).getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("settings-file-problem")).not.toBeInTheDocument();
  });

  it("names a shortcut the operating system keeps for itself", async () => {
    mocks.pickSettingsFile.mockResolvedValue(settingsFile({ shortcuts: { app: { recompile: "Ctrl-c" } } }));
    render(<SettingsFileCard />);
    await chooseLocalImport();
    expect(await screen.findByTestId("settings-file-problem")).toHaveTextContent(
      "shortcuts.app.recompile Copy is reserved by the operating system.",
    );
  });

  it("says what a snippet file may be called when an imported one can't be", async () => {
    mocks.pickSettingsFile.mockResolvedValue(settingsFile({ snippets: { files: [{ name: "../x.json", text: "{}" }] } }));
    render(<SettingsFileCard />);
    await chooseLocalImport();
    expect(await screen.findByTestId("settings-file-problem")).toHaveTextContent(
      "snippets.files[0].name must be a file name like my-snippets.json, made of letters, digits, spaces, dots, dashes and underscores",
    );
  });

  it("names a file that isn't a settings file", async () => {
    mocks.pickSettingsFile.mockResolvedValue({ name: "notes.json", text: "{\"hello\": 1}" });
    render(<SettingsFileCard />);
    await chooseLocalImport();
    expect(await screen.findByTestId("settings-file-problem")).toHaveTextContent(
      "This isn't an Oleafly settings file.",
    );
  });

  it("asks before replacing settings and applies them at once", async () => {
    mocks.pickSettingsFile.mockResolvedValue(
      settingsFile({ appearance: { app: { fontSize: 18 }, editor: { fontSize: 20 } }, extra: true }),
    );
    render(<SettingsFileCard />);
    await chooseLocalImport();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Replace your settings?");
    expect(dialog).toHaveTextContent("Settings that will change: 2");
    expect(dialog).toHaveTextContent("Not recognized, so they'll be skipped: extra");
    await userEvent.click(within(dialog).getByRole("button", { name: /^Import/ }));
    expect(useSettingsStore.getState()).toMatchObject({ appFontSize: 18, editorFontSize: 20 });
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Settings imported."));
  });

  it("keeps settings when the import is cancelled", async () => {
    mocks.pickSettingsFile.mockResolvedValue(settingsFile({ appearance: { app: { fontSize: 18 } } }));
    render(<SettingsFileCard />);
    await chooseLocalImport();
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /^Cancel/ }));
    expect(useSettingsStore.getState().appFontSize).toBe(16);
  });

  it("says so when the file matches the current settings", async () => {
    mocks.pickSettingsFile.mockResolvedValue(settingsFile({ appearance: { app: { fontSize: 16 } } }));
    render(<SettingsFileCard />);
    await chooseLocalImport();
    await waitFor(() => expect(mocks.toast.info).toHaveBeenCalledWith("Your settings already match class.json."));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("reports a file the picker couldn't read", async () => {
    mocks.pickSettingsFile.mockRejectedValue("The settings file is larger than 1 MB.");
    render(<SettingsFileCard />);
    await chooseLocalImport();
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't open that file."));
  });

  it("works outside the theme provider, the way the Settings harness renders it", async () => {
    render(<SettingsFileCardView />);
    await userEvent.click(screen.getByTestId("settings-file-view"));
    expect(await screen.findByTestId("settings-file-json")).toHaveTextContent('"theme": "system"');
  });

  it("shows the current settings as read-only JSON that follows changes", async () => {
    render(<SettingsFileCard />);
    const toggle = screen.getByTestId("settings-file-view");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const json = await screen.findByTestId("settings-file-json");
    expect(json).toHaveTextContent('"fontSize": 13');
    act(() => useSettingsStore.getState().setEditorFontSize(21));
    await waitFor(() => expect(screen.getByTestId("settings-file-json")).toHaveTextContent('"fontSize": 21'));
    await userEvent.click(toggle);
    expect(screen.queryByTestId("settings-file-json")).not.toBeInTheDocument();
  });

  it("offers this device and the cloud", async () => {
    mocks.pickSettingsFile.mockResolvedValue(settingsFile({ appearance: { app: { fontSize: 16 } } }));
    render(<SettingsFileCard />);
    await userEvent.click(screen.getByTestId("settings-file-import"));
    expect(await screen.findByTestId("settings-file-import-cloud")).toHaveTextContent("Import from cloud");
    await userEvent.click(screen.getByTestId("settings-file-import-local"));
    await waitFor(() => expect(mocks.toast.info).toHaveBeenCalledWith("Your settings already match class.json."));
  });

  it("imports the valid settings from Dropbox and records the string stamp", async () => {
    connectedCloud();
    mocks.cloudSettingsDownload.mockResolvedValue({
      values: {
        appearance: { app: { fontSize: 18 }, editor: { lineWrap: "maybe" } },
        experimentation: { webBrowser: true },
      },
      stamp: "18446744073709551615",
    });
    render(<SettingsFileCard />);
    await chooseCloudImport();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Settings from your Dropbox will replace yours.");
    expect(dialog).toHaveTextContent("Settings that will change: 1");
    await userEvent.click(within(dialog).getByRole("button", { name: /^Import/ }));
    await waitFor(() => expect(useSettingsStore.getState().appFontSize).toBe(18));
    await waitFor(() => expect(mocks.cloudSettingsApplied).toHaveBeenCalledTimes(1));
    const [stamp, values] = mocks.cloudSettingsApplied.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(stamp).toBe("18446744073709551615");
    expect(values).toMatchObject({ appearance: { app: { fontSize: 18 } } });
    expect(values).not.toHaveProperty("experimentation.webBrowser");
    expect(useSettingsStore.getState()).not.toHaveProperty("webBrowser");
    expect(useCloudStore.getState().applyingSettings).toBe(false);
    expect(mocks.toast.success).toHaveBeenCalledWith("Settings imported.");
  });

  it("names your Dropbox when its settings already match", async () => {
    connectedCloud();
    mocks.cloudSettingsDownload.mockResolvedValue({ values: { appearance: { app: { fontSize: 16 } } }, stamp: "7" });
    render(<SettingsFileCard />);
    await chooseCloudImport();
    await waitFor(() => expect(mocks.toast.info).toHaveBeenCalledWith("Your settings already match your Dropbox."));
    expect(mocks.cloudSettingsApplied).toHaveBeenCalledWith("7", expect.any(Object));
  });

  it("says so when Dropbox has no settings yet", async () => {
    connectedCloud();
    mocks.cloudSettingsDownload.mockResolvedValue({ values: null, stamp: "0" });
    render(<SettingsFileCard />);
    await chooseCloudImport();
    await waitFor(() =>
      expect(mocks.toast.info).toHaveBeenCalledWith(
        "Your Dropbox has no Oleafly settings yet. Turn on cloud sync on another computer first.",
      ),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("names the connected provider when importing from the cloud", async () => {
    connectedCloud("google_drive");
    mocks.cloudSettingsDownload.mockResolvedValue({ values: { appearance: { app: { fontSize: 18 } } }, stamp: "4" });
    render(<SettingsFileCard />);
    await chooseCloudImport();
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Settings from your Google Drive will replace yours.");
  });

  it("routes to Cloud sync when cloud import is chosen while disconnected", async () => {
    mocks.cloudState.mockResolvedValue({ status: "disconnected", projects: [] });
    render(<SettingsFileCard />);
    await chooseCloudImport();
    await waitFor(() => expect(useCloudStore.getState().navRequest).toBe("data-cloud"));
    expect(useCloudStore.getState().settingsImport).toBe("awaitingConnect");
    expect(mocks.cloudSettingsDownload).not.toHaveBeenCalled();
  });

  it("resumes the import once the connect flow it waited for succeeds", async () => {
    connectedCloud();
    useCloudStore.setState({ settingsImport: "resume" });
    mocks.cloudSettingsDownload.mockResolvedValue({ values: { appearance: { app: { fontSize: 18 } } }, stamp: "9" });
    render(<SettingsFileCard />);
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Settings from your Dropbox will replace yours.");
    expect(mocks.cloudSettingsDownload).toHaveBeenCalledTimes(1);
    expect(useCloudStore.getState().settingsImport).toBeNull();
  });

  it("never runs a pending import after the connect flow is cancelled", async () => {
    useCloudStore.getState().requestSettingsImport();
    useCloudStore.setState({ connectFlow: { flowId: "f1", authUrl: "https://a", paste: false } });
    useCloudStore.getState().cancelConnect();
    expect(useCloudStore.getState().settingsImport).toBeNull();
    expect(mocks.cloudConnectCancel).toHaveBeenCalledWith("f1");
    useCloudStore.setState({ status: "connected" });
    render(<SettingsFileCard />);
    await act(async () => {});
    expect(mocks.cloudSettingsDownload).not.toHaveBeenCalled();
  });

  it("names a file that isn't JSON at all", async () => {
    mocks.pickSettingsFile.mockResolvedValue({ name: "notes.txt", text: "theme: dark" });
    render(<SettingsFileCard />);
    await chooseLocalImport();
    const problem = await screen.findByTestId("settings-file-problem");
    expect(problem).toHaveTextContent("notes.txt wasn't imported");
    expect(problem).toHaveTextContent("The file isn't valid JSON.");
    expect(within(problem).queryAllByRole("listitem")).toHaveLength(0);
  });

  it("does nothing when the file picker is closed without a choice", async () => {
    mocks.pickSettingsFile.mockResolvedValue(null);
    render(<SettingsFileCard />);
    await chooseLocalImport();
    await waitFor(() => expect(screen.getByTestId("settings-file-import")).toBeEnabled());
    expect(screen.queryByTestId("settings-file-problem")).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mocks.toast.info).not.toHaveBeenCalled();
  });

  const REJECTED: [SettingsFileProblem, string][] = [
    [{ path: "a.oneOf", issue: { kind: "oneOf", values: ["light", 2] } }, 'must be one of: "light", 2'],
    [{ path: "a.whole", issue: { kind: "wholeRange", min: 1, max: 9, step: 1 } }, "must be a whole number from 1 to 9"],
    [
      { path: "a.stepped", issue: { kind: "wholeRange", min: 0, max: 100, step: 5 } },
      "must be a whole number from 0 to 100, in steps of 5",
    ],
    [{ path: "a.hex", issue: { kind: "hexColor" } }, "must be a color like #2563eb"],
    [{ path: "a.hexOrEmpty", issue: { kind: "hexColorOrEmpty" } }, "must be a color like #2563eb, or \"\" to use the theme's color"],
    [{ path: "a.text", issue: { kind: "text", max: 40 } }, "must be text, at most 40 characters"],
    [{ path: "b.list", issue: { kind: "list", max: 3 } }, "must be a list of at most 3 entries"],
    [{ path: "b.item", issue: { kind: "listItem" } }, "isn't an allowed entry"],
    [{ path: "b.twice", issue: { kind: "duplicate" } }, "is listed twice"],
    [{ path: "b.group", issue: { kind: "object" } }, "must be a group of settings in braces"],
    [{ path: "b.unknown", issue: { kind: "unknownKey" } }, "isn't a setting Oleafly knows"],
    [{ path: "b.locale", issue: { kind: "dictionaryLocale" } }, "must be a dictionary code like en_US"],
    [{ path: "c.shortcut", issue: { kind: "shortcut" } }, 'must be a shortcut like Mod-Shift-k, or "default"'],
    [{ path: "c.key", issue: { kind: "editorKey" } }, 'must be a key like Mod-d, "" for none, or "default"'],
    [{ path: "c.detail", issue: { kind: "detail", message: "The custom theme has no name." } }, "The custom theme has no name."],
  ];

  it.each([
    [0, 7, "+9 more"],
    [6, 7, "+3 more"],
    [12, 3, null],
  ])("explains six rejected values from entry %i on and counts the rest", async (start, items, more) => {
    vi.mocked(readSettingsFile).mockReturnValueOnce({
      ok: false,
      reason: "invalid",
      problems: REJECTED.slice(start).map(([problem]) => problem),
    });
    mocks.pickSettingsFile.mockResolvedValue(settingsFile({}));
    render(<SettingsFileCard />);
    await chooseLocalImport();
    const notice = await screen.findByTestId("settings-file-problem");
    for (const [problem, text] of REJECTED.slice(start, start + 6)) {
      expect(notice).toHaveTextContent(`${problem.path} ${text}`);
    }
    expect(within(notice).getAllByRole("listitem")).toHaveLength(items);
    expect(within(notice).queryByText(/^\+\d+ more$/)?.textContent ?? null).toBe(more);
  });

  it("counts the unrecognized settings it doesn't list by name", async () => {
    mocks.pickSettingsFile.mockResolvedValue(
      settingsFile({ appearance: { app: { fontSize: 18 } }, k1: 1, k2: 1, k3: 1, k4: 1, k5: 1, k6: 1, k7: 1 }),
    );
    render(<SettingsFileCard />);
    await chooseLocalImport();
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Not recognized, so they'll be skipped: k1, k2, k3, k4, k5 +2 more",
    );
  });

  it("imports a theme choice and the open settings view shows it", async () => {
    mocks.pickSettingsFile.mockResolvedValue(settingsFile({ appearance: { app: { theme: "dark" } } }));
    render(<SettingsFileCard />);
    await userEvent.click(screen.getByTestId("settings-file-view"));
    expect(await screen.findByTestId("settings-file-json")).toHaveTextContent('"theme": "system"');
    await chooseLocalImport();
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /^Import/ }));
    await waitFor(() => expect(screen.getByTestId("settings-file-json")).toHaveTextContent('"theme": "dark"'));
    expect(document.documentElement).toHaveClass("dark");
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Settings imported."));
  });

  it("shows the toggled theme in the open settings view", async () => {
    localStorage.setItem("oleafly.theme", "light");
    render(<SettingsFileCard />);
    await userEvent.click(screen.getByTestId("settings-file-view"));
    expect(await screen.findByTestId("settings-file-json")).toHaveTextContent('"theme": "light"');
    act(() => requestThemeToggle());
    await waitFor(() => expect(screen.getByTestId("settings-file-json")).toHaveTextContent('"theme": "dark"'));
  });

  it("says so when the settings can't be shown", async () => {
    vi.mocked(serializeSettingsDocument).mockImplementationOnce(() => {
      throw new Error("unserializable");
    });
    render(<SettingsFileCard />);
    await userEvent.click(screen.getByTestId("settings-file-view"));
    expect(await screen.findByText("Couldn't read your settings.")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-file-json")).not.toBeInTheDocument();
  });

  it("reports imported settings that couldn't be saved", async () => {
    mocks.setConfig.mockRejectedValue(new Error("read-only config"));
    mocks.pickSettingsFile.mockResolvedValue(settingsFile({ data: { checkpoints: { afterCompile: false } } }));
    render(<SettingsFileCard />);
    await chooseLocalImport();
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /^Import/ }));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("Some settings couldn't be saved. Try the import again."),
    );
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it("names your Dropbox when its settings can't be read", async () => {
    connectedCloud();
    mocks.cloudSettingsDownload.mockResolvedValue({ values: { appearance: { app: { fontSize: 18 } } }, stamp: "3" });
    vi.mocked(readSettingsFile).mockReturnValueOnce({ ok: false, reason: "notSettings" });
    render(<SettingsFileCard />);
    await chooseCloudImport();
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("The settings in your Dropbox couldn't be read."),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it.each([
    ["a plain error", new Error("socket closed"), "Couldn't load settings from your Dropbox."],
    [
      "a coded error",
      `${APP_ERROR_PREFIX}${JSON.stringify({ code: "cloud.not_connected", params: {} })}`,
      "Cloud sync isn't connected.",
    ],
  ])("reports a cloud download that fails with %s", async (_label, failure, message) => {
    await loadNamespace("cloud");
    connectedCloud();
    mocks.cloudSettingsDownload.mockRejectedValue(failure);
    render(<SettingsFileCard />);
    await chooseCloudImport();
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith(message));
    expect(screen.getByTestId("settings-file-import")).toBeEnabled();
  });
});
