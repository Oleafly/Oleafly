interface MenuKeyEvent {
  key: string;
  shiftKey: boolean;
  preventDefault(): void;
}

interface Point {
  x: number;
  y: number;
}

function isMenuKey(event: MenuKeyEvent): boolean {
  return event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
}

function caretPoint(target: HTMLElement): Point | null {
  if (!target.isContentEditable) return null;
  const selection = target.ownerDocument.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!target.contains(range.endContainer) || typeof range.getClientRects !== "function") return null;
  const rects = range.getClientRects();
  const last = rects[rects.length - 1];
  return last ? { x: Math.round(last.right), y: Math.round(last.top + last.height / 2) } : null;
}

function belowMiddle(target: HTMLElement): Point {
  const rect = target.getBoundingClientRect();
  return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.bottom) };
}

function openContextMenuFromKey(event: MenuKeyEvent, target: HTMLElement | null): void {
  if (!isMenuKey(event)) return;
  event.preventDefault();
  if (!target) return;
  const point = caretPoint(target) ?? belowMiddle(target);
  target.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y }),
  );
}

export function installContextMenuKey(windowObject: Window = window): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const target = windowObject.document.activeElement;
    openContextMenuFromKey(event, target instanceof HTMLElement ? target : null);
  };
  windowObject.addEventListener("keydown", onKeyDown);
  return () => windowObject.removeEventListener("keydown", onKeyDown);
}
