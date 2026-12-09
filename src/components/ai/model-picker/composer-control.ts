import type { TFunction } from "i18next";
import { type RefObject, useMemo, useRef } from "react";
import { COMPOSER_SHELL_SELECTOR } from "@/components/ai/composer/contract";
import { textWidth } from "@/components/ui/text-width";

export type PickerT = TFunction<["common", "ai"]>;

export const COMPOSER_CONTROL =
  "inline-flex h-7 min-w-0 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-sm font-medium text-foreground/80 transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-foreground/80";

export const COMPOSER_ICON_CONTROL = "w-7 justify-center px-0";

export const COMPOSER_ICON = "size-4 shrink-0 opacity-70";

export const COMPOSER_CHEVRON = "size-3.5 shrink-0 opacity-60";

export const COMPOSER_ICON_WIDTH = 28;

export const MODEL_POPUP_WIDTH = "w-[min(22.5rem,calc(100vw-1.5rem))]";

export const MODEL_LIST_HEIGHT = "h-[min(var(--model-list-height,21.625rem),21.625rem,calc(100vh-6rem))]";

export const MODEL_POPUP_SIZE = `${MODEL_LIST_HEIGHT} ${MODEL_POPUP_WIDTH}`;

const PADDING = 16;
const GAP = 6;
const ICON = 16;
const CHEVRON = 14;
const LABEL_SCALE = 7 / 6;

export function composerLabelWidth(label: string): number {
  return Math.ceil(textWidth(label) * LABEL_SCALE);
}

export function composerControlWidth({
  label,
  icon = false,
  chevron = true,
  maxLabel = Number.POSITIVE_INFINITY,
}: Readonly<{ label?: string; icon?: boolean; chevron?: boolean; maxLabel?: number }>): number {
  const parts = [
    icon ? ICON : 0,
    label ? Math.min(composerLabelWidth(label), maxLabel) : 0,
    chevron ? CHEVRON : 0,
  ].filter((width) => width > 0);
  if (parts.length === 0) return COMPOSER_ICON_WIDTH;
  return PADDING + parts.reduce((sum, width) => sum + width, 0) + GAP * (parts.length - 1);
}

export function focusComposerPrompt(from: Element | null): boolean {
  const prompt = from?.closest(COMPOSER_SHELL_SELECTOR)?.querySelector("textarea");
  if (!prompt) return false;
  prompt.focus();
  const end = prompt.value.length;
  prompt.setSelectionRange(end, end);
  return true;
}

interface PromptFocusReturn {
  readonly arm: () => void;
  readonly onInteractOutside: (event: { readonly target: EventTarget | null }) => void;
  readonly onCloseAutoFocus: (event: Event) => void;
}

export function usePromptFocusReturn(trigger: RefObject<HTMLElement | null>): PromptFocusReturn {
  const outside = useRef(false);
  return useMemo(
    () => ({
      arm: () => {
        outside.current = false;
      },
      onInteractOutside: (event: { readonly target: EventTarget | null }) => {
        const target = event.target;
        if (target instanceof Node && trigger.current?.contains(target)) return;
        outside.current = true;
      },
      onCloseAutoFocus: (event: Event) => {
        const left = outside.current;
        outside.current = false;
        if (!left && focusComposerPrompt(trigger.current)) event.preventDefault();
      },
    }),
    [trigger],
  );
}
