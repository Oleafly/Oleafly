const TRIGGER = 'button, [role="button"], [aria-haspopup]';
const FOCUS_HISTORY = 12;
let lastInput: "keys" | "pointer" = "pointer";
let focusHistory: HTMLElement[] = [];
let inputWatched = false;

export function watchFocusHistory(): void {
  if (inputWatched) return;
  inputWatched = true;
  window.addEventListener("keydown", () => { lastInput = "keys"; }, true);
  window.addEventListener("pointerdown", () => { lastInput = "pointer"; }, true);
  window.addEventListener("focusin", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    focusHistory = [...focusHistory.filter((element) => element !== target && element.isConnected), target].slice(-FOCUS_HISTORY);
  }, true);
}

export function lastInputWasKeys(): boolean {
  return lastInput === "keys";
}

export function isFocusTrigger(element: Element): boolean {
  return element.matches(TRIGGER);
}

export function lastConnectedFocus(skipTriggers = false): HTMLElement | undefined {
  for (let index = focusHistory.length - 1; index >= 0; index -= 1) {
    const element = focusHistory[index];
    if (element.isConnected && !(skipTriggers && isFocusTrigger(element))) return element;
  }
  return undefined;
}
