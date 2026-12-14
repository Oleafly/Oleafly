// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };

vi.mock("@/lib/dictation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dictation")>()),
  dictationDevices: vi.fn(async () => [{ id: "usb", name: "USB Microphone" }]),
  dictationModels: vi.fn(async () => [
    { id: "base", bytes: 57 * 1024 * 1024, state: "ready" },
    { id: "small", bytes: 190 * 1024 * 1024, state: "missing" },
    { id: "large-v3-turbo", bytes: 800 * 1024 * 1024, state: "missing" },
  ]),
}));

import { dictationDevices } from "@/lib/dictation";
import { useDictationStore } from "@/store/dictation";
import { useSettingsStore } from "@/store/settings";
import { DictationButton } from "./DictationButton";

beforeEach(() => {
  useDictationStore.setState({ device: "default", hold: false, model: "base", models: null });
});

describe("DictationButton", () => {
  it("is a named microphone icon with no text that starts dictation", () => {
    const start = vi.fn();
    render(<DictationButton label={enAi.composer.dictation.dictate} keys="Mod-Shift- " onStart={start} onRelease={vi.fn()} />);
    const button = screen.getByRole("button", { name: enAi.composer.dictation.dictate });
    expect(button).toHaveTextContent("");
    expect(button).toHaveAttribute("aria-keyshortcuts");
    fireEvent.click(button);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("records while the button is held when hold to record is on, and finishes on release", () => {
    useDictationStore.setState({ hold: true });
    const start = vi.fn();
    const release = vi.fn();
    render(<DictationButton label={enAi.composer.dictation.dictate} keys="" onStart={start} onRelease={release} />);
    const button = screen.getByRole("button", { name: enAi.composer.dictation.dictate });
    button.setPointerCapture = vi.fn();

    fireEvent.click(button);
    expect(start).not.toHaveBeenCalled();
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    expect(start).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    fireEvent.pointerUp(button, { button: 0, pointerId: 1 });
    expect(release).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(button, { key: " " });
    fireEvent.keyDown(button, { key: " ", repeat: true });
    expect(start).toHaveBeenCalledTimes(2);
    fireEvent.keyUp(button, { key: " " });
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("chooses the microphone and turns on hold to record from its menu", async () => {
    const user = userEvent.setup();
    render(<DictationButton label={enAi.composer.dictation.dictate} keys="" onStart={vi.fn()} onRelease={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: enAi.composer.dictation.settingsMenu }));
    await user.click(await screen.findByRole("menuitemradio", { name: "USB Microphone" }));
    expect(useDictationStore.getState().device).toBe("usb");

    await user.click(screen.getByRole("button", { name: enAi.composer.dictation.settingsMenu }));
    await user.click(await screen.findByTestId("composer-dictate-hold"));
    expect(useDictationStore.getState().hold).toBe(true);
    expect(screen.getByRole("menu")).toHaveTextContent(enSettings.ai.dictation.hold.label);
    await waitFor(() => expect(useDictationStore.getState().models).not.toBeNull());
  });

  it("opens the dictation settings from its menu", async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({ settingsOpen: false });
    render(<DictationButton label={enAi.composer.dictation.dictate} keys="" onStart={vi.fn()} onRelease={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: enAi.composer.dictation.settingsMenu }));
    await user.click(await screen.findByRole("menuitem", { name: enAi.composer.dictation.moreSettings }));
    expect(useSettingsStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsInitialSection: "ai",
      settingsScrollTarget: "ai-dictation",
    });
  });

  it("still opens its menu when the microphones cannot be listed", async () => {
    vi.mocked(dictationDevices).mockRejectedValueOnce(new Error("no audio service"));
    const user = userEvent.setup();
    render(<DictationButton label={enAi.composer.dictation.dictate} keys="" onStart={vi.fn()} onRelease={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: enAi.composer.dictation.settingsMenu }));
    expect(await screen.findByTestId("composer-dictate-hold")).toBeInTheDocument();
  });
});
