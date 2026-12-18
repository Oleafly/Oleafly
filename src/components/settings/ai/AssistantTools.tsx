import {
  Bot,
  FileText,
  GraduationCap,
  Hammer,
  Image as ImageIcon,
  LibraryBig,
  ListTodo,
  SquareTerminal,
} from "lucide-react";
import { type ComponentType, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toolRisk, type ToolRisk } from "@oleafly/ai-tools/approval-risk";
import { McpBrandIcon } from "@/components/ai/McpBrandIcon";
import {
  AI_TOOL_GROUPS,
  AI_TOOLS,
  type AiToolGroup,
  aiToolGroupLabel,
  approvalLabel,
  RISK_VARIANT,
} from "@/components/ai/AiToolsList";
import { Badge } from "@/components/ui/badge";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { EmptyArt } from "@/components/ui/empty-art";
import { SearchField } from "@/components/ui/search-field";
import { SectionHeading } from "@/components/ui/section-heading";
import { Switch } from "@/components/ui/switch";
import { useMcpAgentTools } from "@/lib/mcp-agent-tools";
import { cn } from "@/lib/utils";
import { isToolEnabled, useAiToolSettingsStore } from "@/store/ai-tool-settings";

interface ToolRow {
  readonly name: string;
  readonly description: string;
  readonly note?: string;
  readonly risk?: ToolRisk;
}

interface ToolGroup {
  readonly id: string;
  readonly label: string;
  readonly icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  readonly tools: readonly ToolRow[];
}

const GROUP_ICON: Record<AiToolGroup, ToolGroup["icon"]> = {
  Files: FileText,
  "Build and PDF": Hammer,
  Research: LibraryBig,
  Figures: ImageIcon,
  "Plan and memory": ListTodo,
  Skills: GraduationCap,
  Agents: Bot,
  System: SquareTerminal,
};

function matches(tool: ToolRow, needle: string): boolean {
  return `${tool.name} ${tool.description} ${tool.note ?? ""}`.toLocaleLowerCase().includes(needle);
}

function ToolLine({ tool }: Readonly<{ tool: ToolRow }>) {
  const { t } = useTranslation(["common", "ai"]);
  const enabled = useAiToolSettingsStore((state) => isToolEnabled(state.enabledByName, tool.name));
  const setToolEnabled = useAiToolSettingsStore((state) => state.setToolEnabled);
  return (
    <li
      data-testid={`assistant-tool-${tool.name}`}
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 border-t py-2 pl-9 pr-3",
        "@min-[42rem]/tools:grid-cols-[12rem_minmax(0,1fr)_auto_auto]",
      )}
    >
      <code
        className={cn(
          "justify-self-start break-all rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[0.625rem] text-primary",
          !enabled && "opacity-60",
        )}
      >
        {tool.name}
      </code>
      <span
        className={cn(
          "col-start-1 row-start-2 min-w-0 text-[0.6875rem] leading-relaxed",
          "@min-[42rem]/tools:col-start-2 @min-[42rem]/tools:row-start-1",
          enabled ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {tool.description}
        {tool.note ? <span className="block text-[0.625rem] text-muted-foreground">{tool.note}</span> : null}
      </span>
      <span
        className={cn(
          "col-start-2 row-span-2 row-start-1 flex justify-end",
          "@min-[42rem]/tools:col-start-3 @min-[42rem]/tools:row-span-1",
          !enabled && "opacity-60",
        )}
      >
        {tool.risk ? (
          <Badge variant={RISK_VARIANT[tool.risk]} size="sm">
            {approvalLabel(tool.risk)}
          </Badge>
        ) : null}
      </span>
      <Switch
        className="col-start-3 row-span-2 row-start-1 @min-[42rem]/tools:col-start-4 @min-[42rem]/tools:row-span-1"
        aria-label={t(($) => $.ai.tools.enableTool, { name: tool.name })}
        checked={enabled}
        onCheckedChange={(checked) => setToolEnabled(tool.name, checked)}
      />
    </li>
  );
}

function GroupRows({
  group,
  open,
  onOpenChange,
}: Readonly<{ group: ToolGroup; open: boolean; onOpenChange: (open: boolean) => void }>) {
  const { t } = useTranslation(["common", "ai", "settings"]);
  const enabledByName = useAiToolSettingsStore((state) => state.enabledByName);
  const setToolsEnabled = useAiToolSettingsStore((state) => state.setToolsEnabled);
  const names = group.tools.map((tool) => tool.name);
  const enabled = names.filter((name) => isToolEnabled(enabledByName, name)).length;
  const Icon = group.icon;
  return (
    <CollapsibleSection
      id={`assistant-tools-${group.id}`}
      variant="row"
      headingLevel="h4"
      title={group.label}
      leading={<Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
      open={open}
      onOpenChange={onOpenChange}
      trailing={
        <>
          <span className="text-xs tabular-nums text-muted-foreground">
            {t(($) => $.ai.tools.enabledCount, { enabled, total: names.length })}
          </span>
          <Switch
            aria-label={t(($) => $.settings.ai.tools.assistant.groupSwitch, { group: group.label })}
            checked={enabled === names.length}
            onCheckedChange={(checked) => setToolsEnabled(names, checked)}
          />
        </>
      }
    >
      <ul className="m-0 list-none bg-muted/30 p-0">
        {group.tools.map((tool) => (
          <ToolLine key={tool.name} tool={tool} />
        ))}
      </ul>
    </CollapsibleSection>
  );
}

export function AssistantTools() {
  const { t } = useTranslation(["common", "ai", "settings"]);
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<Readonly<Record<string, boolean>>>({});
  const servers = useMcpAgentTools().data;
  const enabledByName = useAiToolSettingsStore((state) => state.enabledByName);
  const setToolsEnabled = useAiToolSettingsStore((state) => state.setToolsEnabled);

  const groups = useMemo<ToolGroup[]>(() => {
    const native = AI_TOOL_GROUPS.map((group) => ({
      id: group,
      label: aiToolGroupLabel(group),
      icon: GROUP_ICON[group],
      tools: AI_TOOLS.filter((tool) => tool.group === group).map((tool) => ({
        name: tool.name,
        description: tool.desc(),
        note: tool.note?.(),
        risk: toolRisk(tool.name),
      })),
    }));
    const mcp = (servers ?? [])
      .filter((server) => server.tools.length > 0)
      .map((server) => ({
        id: `mcp:${server.name}`,
        label: t(($) => $.ai.tools.groupHeading, { label: t(($) => $.ai.tools.sourceGroups.mcp), server: server.name }),
        icon: McpBrandIcon,
        tools: server.tools.map((tool) => ({
          name: tool.name,
          description: tool.description?.split("\n", 1)[0]?.trim() || t(($) => $.ai.tools.noDescription),
        })),
      }));
    return [...native, ...mcp];
  }, [servers, t]);

  const names = useMemo(() => Array.from(new Set(groups.flatMap((group) => group.tools.map((tool) => tool.name)))), [groups]);
  const enabled = names.filter((name) => isToolEnabled(enabledByName, name)).length;
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle
    ? groups
        .map((group) => ({ ...group, tools: group.tools.filter((tool) => matches(tool, needle)) }))
        .filter((group) => group.tools.length > 0)
    : groups;

  return (
    <section className="space-y-2" data-testid="assistant-tools" aria-labelledby="assistant-tools-title">
      <SectionHeading id="assistant-tools-title">{t(($) => $.settings.ai.tools.assistant.title)}</SectionHeading>
      <p className="text-xs text-muted-foreground">{t(($) => $.settings.ai.tools.assistant.description)}</p>
      <div className="flex items-center gap-3">
        <SearchField
          value={query}
          onChange={setQuery}
          clearOnEscape
          label={t(($) => $.settings.ai.tools.assistant.filter)}
          placeholder={t(($) => $.settings.ai.tools.assistant.filter)}
          className="min-w-0 flex-1"
        />
        <span className="grid shrink-0 text-xs tabular-nums text-muted-foreground">
          <span aria-hidden className="invisible col-start-1 row-start-1">
            {t(($) => $.ai.tools.enabledCount, { enabled: names.length, total: names.length })}
          </span>
          <span aria-live="polite" aria-atomic="true" className="col-start-1 row-start-1 text-right">
            {t(($) => $.ai.tools.enabledCount, { enabled, total: names.length })}
          </span>
        </span>
        <Switch
          className="mr-3"
          aria-label={t(($) => $.ai.tools.enableAll)}
          checked={enabled > 0}
          onCheckedChange={(checked) => setToolsEnabled(names, checked)}
        />
      </div>
      <div className="@container/tools divide-y overflow-hidden rounded-lg border bg-card">
        {shown.map((group) => (
          <GroupRows
            key={group.id}
            group={group}
            open={needle ? true : opened[group.id] === true}
            onOpenChange={(open) => setOpened((current) => ({ ...current, [group.id]: open }))}
          />
        ))}
        {shown.length === 0 ? (
          <output
            data-testid="assistant-tools-no-match"
            className="flex flex-col items-center gap-2 px-3 py-6 text-center text-xs text-muted-foreground"
          >
            <EmptyArt name="tools" className="max-w-[13rem]" />
            <p>{t(($) => $.settings.ai.tools.assistant.noMatch)}</p>
          </output>
        ) : null}
      </div>
    </section>
  );
}
