import * as React from "react";
import { flushSync } from "react-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { InsideModal, useInsideModalShell } from "@/components/ui/modal-shell-context";
import { initialFocusTarget, useModalLayer } from "@/components/ui/use-modal-accessibility";
import { i18n } from "@/i18n";
import { cn } from "@/lib/utils";

const DialogLayerContext = React.createContext<(() => boolean) | null>(null);

function Dialog({
  open,
  modal = true,
  ...props
}: Readonly<React.ComponentProps<typeof DialogPrimitive.Root> & { open: boolean }>) {
  const covered = useModalLayer(open && modal, true);
  return (
    <DialogLayerContext.Provider value={covered}>
      <DialogPrimitive.Root open={open} modal={modal} {...props} />
    </DialogLayerContext.Provider>
  );
}

function closeDialogThen(close: () => void, then: () => void): void {
  flushSync(close);
  then();
}

const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-black/55 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      // A closed dialog is still mounted while it animates out, and this
      // webview does not always deliver the animationend that unmounts it.
      // Whatever is left behind must not swallow clicks or hit tests.
      "data-[state=closed]:pointer-events-none",
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    overlayClassName?: string;
    closeDisabled?: boolean;
  }
>(({ className, overlayClassName, closeDisabled, children, onEscapeKeyDown, onInteractOutside, onOpenAutoFocus, onCloseAutoFocus, ...props }, ref) => {
  const covered = React.useContext(DialogLayerContext);
  const aboveShell = useInsideModalShell() && "z-[120]";
  return (
    <DialogPortal>
      <DialogOverlay className={cn(aboveShell, overlayClassName)} />
      <DialogPrimitive.Content
        ref={ref}
        onOpenAutoFocus={(event) => {
          onOpenAutoFocus?.(event);
          if (event.defaultPrevented || !(event.currentTarget instanceof HTMLElement)) return;
          event.preventDefault();
          initialFocusTarget(event.currentTarget).focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          const active = document.activeElement;
          if (active instanceof HTMLElement && active !== document.body && active.isConnected) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event);
          const inner = event.target instanceof Element && event.target.closest("[data-modal-escape-inner]") !== null;
          if (inner || covered?.()) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          onInteractOutside?.(event);
          if (covered?.()) event.preventDefault();
        }}
        className={cn(
          "fixed left-1/2 top-1/2 z-50 grid w-[calc(100%-2rem)] max-w-lg grid-cols-[minmax(0,1fr)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl border bg-background p-6 text-foreground shadow-2xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
          "data-[state=closed]:pointer-events-none",
          aboveShell,
          className,
        )}
        data-modal-surface=""
        {...props}
      >
        <InsideModal.Provider value>{children}</InsideModal.Provider>
        <DialogPrimitive.Close
          disabled={closeDisabled}
          className="absolute right-4 top-4 rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50 focus-visible:bg-focus focus-visible:text-focus-foreground"
        >
          <X aria-hidden="true" className="size-4" />
          <span className="sr-only">{i18n.t(($) => $.common.actions.close)}</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
});
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div className={cn("flex flex-col gap-1.5 text-left", className)} {...props} />
);
DialogHeader.displayName = "DialogHeader";

const DialogFooter = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("text-lg font-semibold leading-none", className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("select-text text-sm text-muted-foreground", className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  closeDialogThen,
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
