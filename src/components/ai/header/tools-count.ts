import { useMemo } from "react";
import { i18n } from "@/i18n";
import type { AvailableToolGroup } from "@/lib/ai-tool-availability";
import { isToolEnabled, useAiToolSettingsStore } from "@/store/ai-tool-settings";

interface ToolCount {
  readonly names: readonly string[];
  readonly enabled: number;
  readonly total: number;
}

export function useToolCount(groups: readonly AvailableToolGroup[]): ToolCount {
  const enabledByName = useAiToolSettingsStore((state) => state.enabledByName);
  const names = useMemo(
    () => Array.from(new Set(groups.flatMap((group) => group.tools.map((tool) => tool.name)))),
    [groups],
  );
  const enabled = names.filter((name) => isToolEnabled(enabledByName, name)).length;
  return { names, enabled, total: names.length };
}

export function toolsMenuLabel(enabled: number, total: number): string {
  return i18n.t(($) => $.ai.header.tools, { enabled, total });
}
