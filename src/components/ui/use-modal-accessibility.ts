import { useCallback, useEffect, useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { modalCoordinator, visibleFocusable } from "@oleafly/templates/modal-coordinator";
import { isFocusTrigger, lastConnectedFocus, lastInputWasKeys, watchFocusHistory } from "@/components/ui/focus-history";

export { modalCoordinator as appModalCoordinator } from "@oleafly/templates/modal-coordinator";

/** The command palette and other searches are on the modal stack without `aria-modal`. */
export function isDialogOpen(): boolean {
  return modalCoordinator.size() > 0 || document.querySelector('[aria-modal="true"]') !== null;
}

export function useModalLayer(open: boolean, restoreFocus = false): () => boolean {
  const idRef = useRef<symbol | null>(null);
  useEffect(() => {
    if (!open) return;
    const opener = restoreFocus && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const id = modalCoordinator.add(opener);
    idRef.current = id;
    return () => {
      if (idRef.current === id) idRef.current = null;
      const restore = modalCoordinator.remove(id);
      if (restoreFocus) restore?.focus({ preventScroll: true });
    };
  }, [open, restoreFocus]);
  return useCallback(() => idRef.current !== null && !modalCoordinator.isTop(idRef.current), []);
}

const TEXT_FIELD = [
  "input:not([disabled]):not([type='hidden']):not([type='checkbox']):not([type='radio']):not([type='range'])",
  "textarea:not([disabled])",
  "select:not([disabled])",
  "[contenteditable='true']",
].join(",");

export function initialFocusTarget(container: HTMLElement): HTMLElement {
  if (container.matches("[data-modal-initial-focus]")) return container;
  return (
    container.querySelector<HTMLElement>("[data-modal-initial-focus]") ??
    container.querySelector<HTMLElement>(TEXT_FIELD) ??
    container
  );
}

const FOCUSABLE = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function workedInBeforeOpening(): HTMLElement | undefined {
  return lastInputWasKeys() ? undefined : lastConnectedFocus(true);
}

/**
 * `focusNow` moves the focus in the same moment the dialog appears, not a
 * frame later, for dialogs where a key pressed too early would reach the
 * document behind them.
 */
export function useModalAccessibility<T extends HTMLElement>(
  open: boolean,
  onClose: () => void,
  { focusNow = false }: { focusNow?: boolean } = {},
): {
  dialogRef: RefObject<T | null>;
  onBackdropMouseDown: (event: ReactMouseEvent<HTMLElement>) => void;
} {
  const dialogRef = useRef<T>(null);
  const closeRef = useRef(onClose);
  const modalIdRef = useRef<symbol | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const workedInRef = useRef<HTMLElement | undefined>(undefined);
  closeRef.current = onClose;

  useEffect(watchFocusHistory, []);

  useLayoutEffect(() => {
    if (!open || !focusNow || !dialogRef.current) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    workedInRef.current = workedInBeforeOpening();
    initialFocusTarget(dialogRef.current).focus({ preventScroll: true });
  }, [focusNow, open]);

  useEffect(() => {
    if (!open) return;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previouslyFocused = focusNow ? openerRef.current : active;
    const workedIn = focusNow ? workedInRef.current : workedInBeforeOpening();
    const modalId = modalCoordinator.add(previouslyFocused);
    modalIdRef.current = modalId;
    const frame = requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (document.activeElement !== previouslyFocused && dialog.contains(document.activeElement)) return;
      initialFocusTarget(dialog).focus({ preventScroll: true });
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (!modalCoordinator.isTop(modalId)) return;
      if (event.key === "Escape") {
        if (event.target instanceof Element && event.target.closest("[data-modal-escape-inner]")) {
          return;
        }
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = visibleFocusable([...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)]);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!dialog.contains(document.activeElement) || document.activeElement === dialog) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown, true);
      const wasTop = modalCoordinator.isTop(modalId);
      const restore = modalCoordinator.remove(modalId);
      if (modalIdRef.current === modalId) modalIdRef.current = null;
      const backToWork = wasTop && workedIn?.isConnected && (!restore || isFocusTrigger(restore));
      (backToWork ? workedIn : restore)?.focus({ preventScroll: true });
    };
  }, [focusNow, open]);

  return {
    dialogRef,
    onBackdropMouseDown: (event) => {
      const id = modalIdRef.current;
      if (id !== null && modalCoordinator.isTop(id) && event.target === event.currentTarget) {
        closeRef.current();
      }
    },
  };
}
