import type { ReactNode } from "react";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";

export const COMPOSER_SHELL_ATTRIBUTE = "data-composer-shell";
export const COMPOSER_SHELL_SELECTOR = "[data-composer-shell]";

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
