import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { assistantPanelLayout } from "@/components/ai/AssistantPanel";
import { useAcpPanelParts, type AcpWorkspaceAssistantProps } from "./acp-panel-parts";

export type { AcpWorkspaceAssistantProps } from "./acp-panel-parts";

export function AcpWorkspaceAssistant(props: Readonly<AcpWorkspaceAssistantProps>) {
  const { t } = useTranslation(["ai"]);
  const parts = useAcpPanelParts(props);
  const label = t(($) => $.ai.acp.assistantAriaLabel);
  const layout = useMemo(() => props.layout ?? assistantPanelLayout(label), [label, props.layout]);
  return layout.render(parts);
}
