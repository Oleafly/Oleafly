import type { ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { cn, GLASS_PANEL } from "@/lib/utils";
import { InsideModal, InsideModalShell, useInsideModal } from "@/components/ui/modal-shell-context";
import { useModalAccessibility } from "@/components/ui/use-modal-accessibility";

export type ModalLayer = "dialog" | "raised" | "nested";
export type ModalAlign = "center" | "top";
export type ModalWidth = "sm" | "md" | "lg" | "2xl";

const LAYER_CLASS: Record<ModalLayer, string> = {
  dialog: "z-[80]",
  raised: "z-[90]",
  nested: "z-[120]",
};

const ALIGN_CLASS: Record<ModalAlign, string> = {
  center: "items-center p-4",
  top: "items-start pt-[15vh]",
};

const WIDTH_CLASS: Record<ModalWidth, string> = {
  sm: "w-full max-w-sm",
  md: "w-full max-w-md",
  lg: "w-full max-w-lg",
  "2xl": "w-full max-w-2xl",
};

const OVERLAY_ANIMATION = "animate-in fade-in duration-200 motion-reduce:animate-none";
const PANEL_ANIMATION = "animate-in fade-in zoom-in-95 duration-200 motion-reduce:animate-none";

export const MODAL_PANEL_SURFACE =
  "rounded-xl border bg-background text-foreground shadow-2xl";

export const MODAL_PANEL_GLASS = cn("rounded-xl", GLASS_PANEL, "bg-background/25 backdrop-blur-md dark:bg-background/20");

export function modalOverlayClassName(
  layer: ModalLayer = "dialog",
  align: ModalAlign = "center",
): string {
  return cn(
    "pointer-events-auto fixed inset-0 flex justify-center bg-black/50 backdrop-blur-sm",
    LAYER_CLASS[layer],
    ALIGN_CLASS[align],
  );
}

export interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  closeLabel: string;
  children: ReactNode;
  layer?: ModalLayer;
  align?: ModalAlign;
  width?: ModalWidth;
  role?: "dialog" | "alertdialog";
  as?: "div" | "dialog";
  surface?: boolean;
  glass?: boolean;
  portal?: boolean;
  animated?: boolean;
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  className?: string;
  testId?: string;
  /** Takes the focus as it appears. See `useModalAccessibility`. */
  focusNow?: boolean;
}

export function ModalShell({
  open,
  onClose,
  closeLabel,
  children,
  layer = "dialog",
  align = "center",
  width,
  role = "dialog",
  as = "div",
  surface = true,
  glass = false,
  portal = false,
  animated = false,
  label,
  labelledBy,
  describedBy,
  className,
  testId,
  focusNow,
}: Readonly<ModalShellProps>) {
  const { dialogRef, onBackdropMouseDown } = useModalAccessibility<HTMLElement>(open, onClose, { focusNow });
  const inside = useInsideModal();

  if (!open) return null;

  const panelClassName = cn(
    "relative",
    surface && (glass ? MODAL_PANEL_GLASS : MODAL_PANEL_SURFACE),
    width && WIDTH_CLASS[width],
    animated && PANEL_ANIMATION,
    className,
  );
  const panelProps = {
    "aria-modal": true,
    "aria-label": label,
    "aria-labelledby": labelledBy,
    "aria-describedby": describedBy,
    "data-testid": testId,
    "data-modal-surface": surface && !glass ? "" : undefined,
    "data-glass": surface && glass ? "" : undefined,
    tabIndex: -1,
    className: panelClassName,
  };

  const content = (
    <InsideModal.Provider value>
      <InsideModalShell.Provider value>{children}</InsideModalShell.Provider>
    </InsideModal.Provider>
  );
  const panel =
    as === "dialog" ? (
      <dialog open ref={dialogRef as RefObject<HTMLDialogElement | null>} {...panelProps}>
        {content}
      </dialog>
    ) : (
      <div ref={dialogRef as RefObject<HTMLDivElement | null>} role={role} {...panelProps}>
        {content}
      </div>
    );

  const overlay = (
    <div className={cn(modalOverlayClassName(layer, align), animated && OVERLAY_ANIMATION)}>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        aria-label={closeLabel}
        className="absolute inset-0"
        onMouseDown={onBackdropMouseDown}
      />
      {panel}
    </div>
  );

  return portal || (layer === "nested" && !inside) ? createPortal(overlay, document.body) : overlay;
}
