const PANE_SELECTOR = "[data-pane]";
const PREFERRED_TARGET =
  '.cm-content, .ProseMirror, .xterm-helper-textarea, [data-pane-focus], [role="tree"] [tabindex="0"], [data-pdf-scroll-root]';
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function shownPanes(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(PANE_SELECTOR)].filter(
    (pane) => pane.isConnected && pane.getClientRects().length > 0 && !pane.closest("[inert]"),
  );
}

function firstLive(pane: HTMLElement, selector: string): HTMLElement | undefined {
  return [...pane.querySelectorAll<HTMLElement>(selector)].find((element) => element.closest("[inert]") === null);
}

function focusInside(pane: HTMLElement): void {
  const target = firstLive(pane, PREFERRED_TARGET) ?? firstLive(pane, FOCUSABLE);
  if (target) {
    target.focus({ preventScroll: true });
    return;
  }
  if (pane.tabIndex < 0) pane.tabIndex = -1;
  pane.focus({ preventScroll: true });
}

export function cyclePaneFocus(backwards: boolean): boolean {
  const panes = shownPanes();
  if (panes.length === 0) return false;
  const active = document.activeElement;
  const current = panes.findIndex((pane) => active instanceof Node && pane.contains(active));
  const step = backwards ? -1 : 1;
  let start = current;
  if (start < 0) start = backwards ? 0 : -1;
  focusInside(panes[(start + step + panes.length) % panes.length]);
  return true;
}

export function focusFallbackPane(): void {
  const panes = shownPanes();
  const pane = panes.find((candidate) => candidate.dataset.pane === "editor") ?? panes[0];
  if (pane) focusInside(pane);
}
