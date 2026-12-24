// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };

const mocks = vi.hoisted(() => ({
  pdfSyncProjects: vi.fn(),
  pdfSyncApplyToProjects: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/tauri", () => ({
  pdfSyncProjects: mocks.pdfSyncProjects,
  pdfSyncApplyToProjects: mocks.pdfSyncApplyToProjects,
}));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

import { useSettingsStore } from "@/store/settings";
import { PdfSyncSettings } from "./PdfSyncSettings";

const text = enSettings.appearance.preview.sync;
const some = (enabled: number, total: number) =>
  text.existing.some.replace("{{enabled}}", String(enabled)).replace("{{total}}", String(total));
const existing = () => screen.getByTestId("settings-pdf-sync-existing");
const applyButton = () => screen.queryByTestId("settings-pdf-sync-apply");

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useSettingsStore.setState({ pdfSyncByDefault: true });
  mocks.pdfSyncProjects.mockResolvedValue({ total: 5, enabled: 2 });
});

describe("PdfSyncSettings", () => {
  it("is on until turned off, and remembers the choice", async () => {
    const user = userEvent.setup();
    render(<PdfSyncSettings />);
    const toggle = screen.getByRole("switch", { name: text.byDefault.label });
    expect(toggle).toHaveAttribute("aria-checked", "true");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(localStorage.getItem("oleafly.pdfSyncByDefault")).toBe("0");
    expect(mocks.pdfSyncApplyToProjects).not.toHaveBeenCalled();
  });

  it("changes existing projects only after a confirmation, then says they all agree", async () => {
    mocks.pdfSyncApplyToProjects.mockResolvedValue({ total: 5, enabled: 5, failed: [] });
    const user = userEvent.setup();
    render(<PdfSyncSettings />);
    expect(await within(existing()).findByText(some(2, 5))).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: text.existing.turnOn }));
    const dialog = screen.getByRole("alertdialog", { name: text.confirmOn.title });
    expect(within(dialog).getByText(text.confirmOn.description)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Cancel/ }));
    expect(mocks.pdfSyncApplyToProjects).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: text.existing.turnOn }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: text.existing.turnOn }));
    expect(mocks.pdfSyncApplyToProjects).toHaveBeenCalledExactlyOnceWith(true);
    expect(await within(existing()).findByText(text.existing.allOn)).toBeInTheDocument();
    expect(applyButton()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it("offers to turn sync off everywhere once the default is off", async () => {
    mocks.pdfSyncApplyToProjects.mockResolvedValue({ total: 5, enabled: 0, failed: [] });
    useSettingsStore.setState({ pdfSyncByDefault: false });
    const user = userEvent.setup();
    render(<PdfSyncSettings />);

    await user.click(await screen.findByRole("button", { name: text.existing.turnOff }));
    const dialog = screen.getByRole("alertdialog", { name: text.confirmOff.title });
    await user.click(within(dialog).getByRole("button", { name: text.existing.turnOff }));
    expect(mocks.pdfSyncApplyToProjects).toHaveBeenCalledExactlyOnceWith(false);
    expect(await within(existing()).findByText(text.existing.allOff)).toBeInTheDocument();
    expect(applyButton()).toBeNull();
  });

  it.each([
    [{ total: 0, enabled: 0 }, text.existing.none],
    [{ total: 3, enabled: 3 }, text.existing.allOn],
  ])("has no button when nothing would change (%o)", async (projects, summary) => {
    mocks.pdfSyncProjects.mockResolvedValue(projects);
    render(<PdfSyncSettings />);
    expect(await within(existing()).findByText(summary)).toBeInTheDocument();
    expect(applyButton()).toBeNull();
  });

  it("can't be started twice while projects are changing", async () => {
    let finish: (value: { total: number; enabled: number; failed: string[] }) => void = () => {};
    mocks.pdfSyncApplyToProjects.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const user = userEvent.setup();
    render(<PdfSyncSettings />);
    await user.click(await screen.findByRole("button", { name: text.existing.turnOn }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: text.existing.turnOn }));

    expect(applyButton()).toBeDisabled();
    finish({ total: 5, enabled: 5, failed: [] });
    await waitFor(() => expect(applyButton()).toBeNull());
  });

  it("names the projects that weren't changed and lets you try them again", async () => {
    mocks.pdfSyncApplyToProjects.mockResolvedValueOnce({ total: 5, enabled: 3, failed: ["Thesis", "Grant"] });
    const user = userEvent.setup();
    render(<PdfSyncSettings />);
    await user.click(await screen.findByRole("button", { name: text.existing.turnOn }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: text.existing.turnOn }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      text.existing.failed.replace("{{names}}", "Thesis and Grant"),
    );
    expect(within(existing()).getByText(some(3, 5))).toBeInTheDocument();
    expect(applyButton()).toBeEnabled();
  });

  it("reports a change that failed outright and keeps the button", async () => {
    mocks.pdfSyncApplyToProjects.mockRejectedValue(new Error("no library"));
    const user = userEvent.setup();
    render(<PdfSyncSettings />);
    await user.click(await screen.findByRole("button", { name: text.existing.turnOn }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: text.existing.turnOn }));

    expect(await screen.findByRole("alert")).toHaveTextContent(text.existing.saveFailed);
    expect(applyButton()).toBeEnabled();
  });

  it("can check the projects again when the first try fails", async () => {
    mocks.pdfSyncProjects.mockRejectedValueOnce(new Error("busy"));
    const user = userEvent.setup();
    render(<PdfSyncSettings />);
    expect(await screen.findByRole("alert")).toHaveTextContent(text.existing.loadFailed);

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await within(existing()).findByText(some(2, 5))).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
