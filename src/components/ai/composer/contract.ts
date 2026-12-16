import type { ReactNode } from "react";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";

export const COMPOSER_SHELL_ATTRIBUTE = "data-composer-shell";
export const COMPOSER_SHELL_SELECTOR = "[data-composer-shell]";
export const COMPOSER_GROWTH_EVENT = "oleafly:composer-growth";
export const COMPOSER_EXTRA = { "data-composer-extra": "", className: "flow-root" } as const;
export const COMPOSER_ATTACHED = {
  ...COMPOSER_EXTRA,
  className: "flex flex-wrap items-center gap-1.5 pb-2 empty:pb-0",
} as const;

export function composerGrowth(shell: Element): number {
  const input = shell.querySelector("textarea");
  const typed = input ? input.getBoundingClientRect().height - Number.parseFloat(input.style.minHeight) : 0;
  let growth = typed > 0 ? typed : 0;
  for (const extra of shell.querySelectorAll("[data-composer-extra]")) growth += extra.getBoundingClientRect().height;
  return growth;
}

export interface ComposerPrimaryActions {
  busy?: boolean;
  onQueue?(): void;
  onSteer?(): void;
  onStop?(): void;
  stopDisabled?: boolean;
  runKey?: string | number | null;
}

export interface ComposerSlots {
  leading?: ReactNode;
  pickers?: readonly ToolbarControl[];
  moreLabel?: string;
  usage?: ReactNode;
  showAttach?: boolean;
  attachTour?: string;
  cornerAction?: ReactNode;
  contextStrip?: ReactNode;
  cardWrapper?(card: ReactNode): ReactNode;
  validation?: ReactNode;
  onOpenModelPicker?(): void;
}

export interface ComposerHandleContract {
  focus(): void;
  setCaret(position: number): void;
  insertText(text: string): void;
  openFilePicker(): void;
  isEmpty(): boolean;
  shellElement(): HTMLElement | null;
}
