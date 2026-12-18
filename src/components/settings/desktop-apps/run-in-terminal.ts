import { DESKTOP_APPS_TARGET } from "@/components/settings/ai-settings-navigation";
import type { TerminalCommand } from "@/lib/desktop-apps";
import { useSettingsStore } from "@/store/settings";

export async function runInTerminal(title: string, command: TerminalCommand, confirmText?: string): Promise<void> {
  const { openTerminalWith, reportLaunchFailure } = await import("@/lib/terminal-launch");
  try {
    await openTerminalWith({ title, command: command.program, args: command.args, confirmText });
    const settings = useSettingsStore.getState();
    settings.setSettingsOpen(false);
    settings.setSettingsInitialSection("ai");
    settings.setSettingsScrollTarget(DESKTOP_APPS_TARGET);
  } catch (error) {
    reportLaunchFailure(error);
  }
}
