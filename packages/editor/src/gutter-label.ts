const GAP = 6;
const EDGE = 4;

let label: HTMLElement | null = null;

export function hideGutterLabel(): void {
  label?.remove();
  label = null;
}

export function showGutterLabel(text: string, right: number, middle: number): void {
  if (label?.textContent !== text) {
    hideGutterLabel();
    label = document.createElement("div");
    label.className = "cm-fold-label";
    label.textContent = text;
    label.setAttribute("role", "tooltip");
    document.body.append(label);
  }
  if (!label) return;
  label.style.left = `${Math.max(EDGE, Math.round(right + GAP))}px`;
  label.style.top = `${Math.round(middle - label.getBoundingClientRect().height / 2)}px`;
}
