import { registerActionCommands } from "@/contributions/action-commands";
import { registerRailTabs } from "@/contributions/tabs";
import { registerOmnibarCommands, registerPaletteCommands } from "@/contributions/commands";
import { registerContextProviders } from "@/contributions/context-providers";
import { registerPresentationCommands } from "@/contributions/presentation-commands";
import { registerLibraryCommands } from "@/contributions/library-commands";
import { registerQuickCommands } from "@/contributions/quick-commands";

let registered = false;

export function registerContributions() {
  if (registered) return;
  registered = true;
  registerRailTabs();
  registerOmnibarCommands();
  registerPaletteCommands();
  registerPresentationCommands();
  registerActionCommands();
  registerLibraryCommands();
  registerQuickCommands();
  registerContextProviders();
}
