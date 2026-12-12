import { Columns2, Rows2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { HeaderMenuItem } from "@/components/ai/assistant-contracts";
import { ConversationMenu } from "@/components/ai/header/ConversationMenu";
import { type SplitZone, useSplitChoices } from "@/components/layout/tab-group-room";
import { DropdownMenuItem, DropdownMenuItemText } from "@/components/ui/dropdown-menu";
import { MENU_ICON } from "@/components/ui/toolbar-overflow";
import type { AgentTab } from "./agent-tabs";
import { loadAgentTabGroups } from "./load-agent-tab-groups";

export function AgentTabMenu({
  tab,
  menu,
  onRename,
  onCloseAutoFocus,
  onClose,
}: Readonly<{
  tab: AgentTab;
  menu: readonly HeaderMenuItem[];
  onRename: (() => void) | null;
  onCloseAutoFocus: (event: Event) => void;
  onClose: () => void;
}>) {
  const { t } = useTranslation(["ai"]);
  const choices = useSplitChoices(tab.id);
  const split = (zone: SplitZone) => {
    void loadAgentTabGroups().then((groups) => groups.splitAgentTab(tab.projectId, tab.id, zone));
  };
  return (
    <ConversationMenu menu={menu} onRename={onRename} onCloseAutoFocus={onCloseAutoFocus}>
      {choices ? (
        <>
          <DropdownMenuItem data-testid="agent-tab-split-right" disabled={choices.right.disabled} onSelect={() => split("right")}>
            <Columns2 className={MENU_ICON} />
            <DropdownMenuItemText label={t(($) => $.ai.tabs.splitRight)} detail={choices.right.reason} />
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="agent-tab-split-down" disabled={choices.bottom.disabled} onSelect={() => split("bottom")}>
            <Rows2 className={MENU_ICON} />
            <DropdownMenuItemText label={t(($) => $.ai.tabs.splitDown)} detail={choices.bottom.reason} />
          </DropdownMenuItem>
        </>
      ) : null}
      <DropdownMenuItem data-testid="agent-tab-close-item" onSelect={onClose}>
        <X className={MENU_ICON} />
        {t(($) => $.ai.tabs.closeTab)}
      </DropdownMenuItem>
    </ConversationMenu>
  );
}
