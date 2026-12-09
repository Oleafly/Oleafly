import { Shield } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { AttachedNoticeStack, type AttachedNoticeItem } from "@/components/ui/attached-notice";
import { useFilesStore } from "@/store/files";
import { agentTabChrome, useAgentTabChrome } from "./agent-tab-frame";
import {
  agentTabStatus,
  selectAgentTabs,
  selectShownAgentTabIds,
  useAgentTabs,
  useAgentTabStatus,
} from "./agent-tabs";
import { revealAgentTab, useAssistantShown } from "./reveal-agent-tab";

function chatOnScreen(tabId: string, shown: readonly string[], paneShown: boolean, chatHidden?: boolean): boolean {
  return paneShown && shown.includes(tabId) && !chatHidden;
}

export function AgentTabApprovalNotice() {
  const { t } = useTranslation(["common", "ai"]);
  const projectId = useFilesStore((state) => state.projectId);
  const tabs = useAgentTabs(selectAgentTabs(projectId));
  const shown = useAgentTabs(selectShownAgentTabIds(projectId));
  const paneShown = useAssistantShown();
  const waiting = useAgentTabStatus(
    useShallow((state) =>
      tabs
        .filter((tab) => {
          const status = agentTabStatus(state, tab.id);
          return status.approval && !chatOnScreen(tab.id, shown, paneShown, status.chatHidden);
        })
        .map((tab) => tab.id),
    ),
  );
  const titles = useAgentTabChrome(
    useShallow((state) => waiting.map((id) => agentTabChrome(state, id)?.header.title ?? null)),
  );
  if (waiting.length === 0) return null;
  const items = waiting.map((id, index): AttachedNoticeItem => {
    const title = titles[index] ?? tabs.find((tab) => tab.id === id)?.title ?? t(($) => $.ai.tabs.untitled);
    return {
      id: `agent-tab-approval:${id}`,
      group: "attention",
      tone: "warning",
      icon: Shield,
      title: t(($) => $.ai.tabs.approvalNotice, { title }),
      actions: [
        {
          id: "show",
          label: t(($) => $.ai.approvalRow.show),
          variant: "outline",
          onSelect: () => revealAgentTab(projectId, id),
          testId: "agent-tab-approval-show",
        },
      ],
      testId: "agent-tab-approval-notice",
    };
  });
  return (
    <div className="w-[22rem] max-w-full rounded-2xl shadow-lg">
      <AttachedNoticeStack items={items} placement="separate" />
    </div>
  );
}
