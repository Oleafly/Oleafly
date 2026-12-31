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
  const rect = label.getBoundingClientRect();
  const maxLeft = Math.max(EDGE, window.innerWidth - rect.width - EDGE);
  const maxTop = Math.max(EDGE, window.innerHeight - rect.height - EDGE);
  label.style.left = `${Math.min(maxLeft, Math.max(EDGE, Math.round(right + GAP)))}px`;
  label.style.top = `${Math.min(maxTop, Math.max(EDGE, Math.round(middle - rect.height / 2)))}px`;
}
