/** Long enough for a dialog's code to load on a slow disk, and no longer if that fails. */
const LONGEST_MS = 3000;

let lower: (() => void) | null = null;
let held = "";

const isText = (event: KeyboardEvent) => event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;

/**
 * Keeps keys from the document while a dialog is on its way. Someone who
 * presses Enter twice, once to choose an action and once to confirm it, must
 * not get a new line or lose the selected text.
 *
 * With `hold`, what someone types meanwhile waits for a search field.
 */
export function raiseKeyShield({ hold = false } = {}): void {
  if (lower) return;
  held = "";
  const swallow = (event: KeyboardEvent) => {
    if (hold && event.key === "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!hold) return;
    if (isText(event)) held += event.key;
    else if (event.key === "Backspace") held = held.slice(0, -1);
  };
  window.addEventListener("keydown", swallow, true);
  const timer = setTimeout(() => lowerKeyShield(), LONGEST_MS);
  lower = () => {
    clearTimeout(timer);
    window.removeEventListener("keydown", swallow, true);
  };
}

export const heldText = (): string => held;

export function lowerKeyShield(): void {
  lower?.();
  lower = null;
  held = "";
}
