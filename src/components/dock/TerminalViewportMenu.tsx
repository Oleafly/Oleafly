import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDownToLine, ClipboardPaste, Copy, Eraser, MessageSquarePlus, Search, TextSelect } from "lucide-react";
import { ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import type { TerminalPlatform } from "@/lib/terminal-keys";

export interface TerminalViewportActions {
  addToChat(): void;
  copy(): void;
  paste(): void;
  selectAll(): void;
  find(): void;
  clear(): void;
  scrollToBottom(): void;
}

const MENU_ICON = "mr-2 size-4";

function terminalMenuKeys(platform: TerminalPlatform) {
  const mac = platform === "mac";
  return {
    copy: mac ? "Mod-c" : "Ctrl-Shift-c",
    paste: mac ? "Mod-v" : "Ctrl-Shift-v",
    selectAll: mac ? "Mod-a" : undefined,
    find: mac ? "Mod-f" : "Ctrl-Shift-f",
    clear: mac ? "Mod-k" : undefined,
  };
}

export function TerminalViewportMenu({
  selection,
  platform,
  actions,
  refocus,
}: Readonly<{
  selection: string;
  platform: TerminalPlatform;
  actions: TerminalViewportActions;
  refocus: () => void;
}>) {
  const { t } = useTranslation(["common", "editor", "workspace"]);
  const keepFocus = useRef(true);
  const keys = terminalMenuKeys(platform);
  const empty = selection.trim().length === 0;
  const item = (run: () => void, refocusAfter = true) => () => {
    keepFocus.current = refocusAfter;
    run();
  };
  return (
    <ContextMenuContent
      className="w-56"
      data-testid="dock-terminal-viewport-menu"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (keepFocus.current) refocus();
        keepFocus.current = true;
      }}
    >
      <ContextMenuItem disabled={empty} onSelect={item(actions.addToChat, false)}>
        <MessageSquarePlus aria-hidden className={MENU_ICON} /> {t(($) => $.workspace.terminal.menu.addToChat)}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem disabled={empty} keys={keys.copy} onSelect={item(actions.copy)}>
        <Copy aria-hidden className={MENU_ICON} /> {t(($) => $.editor.contextMenu.copy)}
      </ContextMenuItem>
      <ContextMenuItem keys={keys.paste} onSelect={item(actions.paste)}>
        <ClipboardPaste aria-hidden className={MENU_ICON} /> {t(($) => $.editor.contextMenu.paste)}
      </ContextMenuItem>
      <ContextMenuItem keys={keys.selectAll} onSelect={item(actions.selectAll)}>
        <TextSelect aria-hidden className={MENU_ICON} /> {t(($) => $.editor.contextMenu.selectAll)}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem keys={keys.find} onSelect={item(actions.find, false)}>
        <Search aria-hidden className={MENU_ICON} /> {t(($) => $.workspace.terminal.find.label)}
      </ContextMenuItem>
      <ContextMenuItem keys={keys.clear} onSelect={item(actions.clear)}>
        <Eraser aria-hidden className={MENU_ICON} /> {t(($) => $.common.actions.clear)}
      </ContextMenuItem>
      <ContextMenuItem onSelect={item(actions.scrollToBottom)}>
        <ArrowDownToLine aria-hidden className={MENU_ICON} /> {t(($) => $.editor.log.scrollToBottom)}
      </ContextMenuItem>
    </ContextMenuContent>
  );
}
