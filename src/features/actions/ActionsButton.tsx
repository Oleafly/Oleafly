import { Workflow } from "lucide-react";
import { Suspense } from "react";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import { focusEditor } from "@/components/editor/cm/controller";
import { Popover } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { loadNamespace } from "@/i18n";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { useShortcutKey } from "@/store/shortcuts";
import { lowerKeyShield, raiseKeyShield } from "./key-shield";
import { useRunning } from "./runs";

const loadMenu = () => Promise.all([import("./ActionsMenu"), loadNamespace("automation")]).then(([module]) => ({ default: module.ActionsMenu }));
const Menu = lazy(loadMenu, { warm: true });

/** `opened` counts the openings. A menu that is still fading out is made anew, or it would come back without the focus. */
export const useActionsMenu = create<{ open: boolean; opened: number }>(() => ({ open: false, opened: 0 }));

const menuHasFocus = () => document.querySelector("[data-actions-menu]")?.closest('[role="dialog"]')?.contains(document.activeElement) ?? false;

let opener: Element | null = null;

function focusOpener(): void {
  if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body && !opener.closest("[data-actions-button]")) opener.focus({ preventScroll: true });
  else focusEditor();
}

function openMenu(open: boolean): void {
  if (open) {
    opener = document.activeElement;
    // The first menu of a session may still have to load. What someone types until then is for its search field.
    if (!Menu.loaded()) raiseKeyShield({ hold: true });
  } else {
    lowerKeyShield();
    // Now, not when the menu has faded out: by then the user may be typing somewhere else.
    if (menuHasFocus()) focusOpener();
  }
  useActionsMenu.setState((state) => ({ open, opened: state.opened + (open && !state.open ? 1 : 0) }));
}

export const toggleActionsMenu = (): void => openMenu(!useActionsMenu.getState().open);

export function ActionsButton() {
  const { t } = useTranslation(["shell"]);
  const projectId = useFilesStore((state) => state.projectId);
  const open = useActionsMenu((state) => state.open);
  const opened = useActionsMenu((state) => state.opened);
  const running = useRunning();
  const keys = useShortcutKey("openActions");
  /** The focus is back where it was before the work starts. */
  const close = (work?: () => void) => {
    openMenu(false);
    if (work) setTimeout(work, 0);
  };
  if (!projectId) return null;
  const label = running ? t(($) => $.shell.actions.running) : t(($) => $.shell.actions.label);
  return (
    <span data-actions-button="" className="contents">
      <Tooltip label={label} keys={keys} suppressed={open}>
        <Popover
          open={open}
          onOpenChange={openMenu}
          align="right"
          closeOnClick={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const active = document.activeElement;
            if (!active || active === document.body || active.closest("[data-actions-button]")) focusOpener();
          }}
          ariaLabel={label}
          contentAriaLabel={t(($) => $.shell.actions.label)}
          triggerClassName={cn(
            "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground",
            open && "bg-accent text-foreground",
          )}
          className="w-[23rem] max-w-[calc(100vw-1rem)] p-0"
          trigger={running ? <Spinner size="sm" /> : <Workflow aria-hidden className="size-4" />}
        >
          <div data-actions-menu="">
            <Suspense fallback={<div className="h-40" />}>
              <Menu key={opened} close={close} />
            </Suspense>
          </div>
        </Popover>
      </Tooltip>
    </span>
  );
}
