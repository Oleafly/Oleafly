const LONGEST_MS = 3000;

let lower: (() => void) | null = null;
let held = "";
let holding = false;

const isText = (event: KeyboardEvent) => event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;

export function raiseKeyShield({ hold = false } = {}): void {
  if (lower) {
    holding ||= hold;
    return;
  }
  held = "";
  holding = hold;
  const swallow = (event: KeyboardEvent) => {
    if (holding && event.key === "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!holding) return;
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
  holding = false;
}

export function lowerRunShield(): void {
  if (!holding) lowerKeyShield();
}
