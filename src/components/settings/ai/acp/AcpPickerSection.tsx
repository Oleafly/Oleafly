import type { KeyboardEvent, ReactNode } from "react";
import { GripVertical } from "lucide-react";
import { useTranslation } from "react-i18next";
import { orderSections } from "@/components/layout/section-order";
import { SectionReorderArea, useSectionReorder } from "@/components/layout/section-reorder";
import { Switch } from "@/components/ui/switch";
import { acpUsable, type AcpAgentStatus } from "@/lib/acp";
import { cn } from "@/lib/utils";
import { useAcpPreferences } from "./agent-preferences";

const ROW = "acp-picker-";

export interface AgentRowControls {
  readonly nameId: string;
  readonly handle: ReactNode;
  readonly toggle: ReactNode;
}

type RenderAgent = (agent: AcpAgentStatus, controls: AgentRowControls) => ReactNode;

function PickerRow({
  agent,
  shown,
  disabled,
  onShow,
  children,
}: Readonly<{
  agent: AcpAgentStatus;
  shown: boolean;
  disabled: boolean;
  onShow: (shown: boolean) => void;
  children: RenderAgent;
}>) {
  const { t } = useTranslation(["settings"]);
  const reorder = useSectionReorder();
  const rowId = `${ROW}${agent.definition.id}`;
  const nameId = `${rowId}-name`;
  const switchId = `${rowId}-show`;
  const step = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!reorder || !event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    reorder.step(rowId, event.key === "ArrowUp" ? -1 : 1, event.currentTarget);
  };
  return (
    <div
      id={rowId}
      data-section-header={rowId}
      data-testid={rowId}
      className={cn("transition-opacity", reorder?.dragging === rowId && "opacity-60")}
    >
      {children(agent, {
        nameId,
        handle: (
          <button
            type="button"
            aria-label={t(($) => $.settings.ai.agents.picker.reorder, { agent: agent.definition.name })}
            aria-keyshortcuts={reorder ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
            disabled={!reorder}
            onPointerDown={(event) => reorder?.begin(rowId, event)}
            onKeyDown={step}
            className="relative z-10 -mx-1 flex h-5 shrink-0 items-center rounded-md px-0.5 text-muted-foreground enabled:cursor-grab focus-visible:bg-focus focus-visible:text-focus-foreground"
          >
            <GripVertical aria-hidden className="size-3.5" />
          </button>
        ),
        toggle: (
          <label htmlFor={switchId} className="relative z-10 flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            {t(($) => $.settings.ai.agents.picker.show)}
            <Switch id={switchId} checked={shown} disabled={disabled} aria-describedby={nameId} onCheckedChange={onShow} />
          </label>
        ),
      })}
    </div>
  );
}

export function AcpPickerSection({
  catalog,
  children,
}: Readonly<{ catalog: readonly AcpAgentStatus[]; children: RenderAgent }>) {
  const { t } = useTranslation(["settings"]);
  const { prefs, error, change } = useAcpPreferences();
  const byId = new Map(catalog.map((agent) => [agent.definition.id, agent]));
  const order = orderSections(prefs?.agentOrder ?? null, [...byId.keys()]);
  const hidden = prefs?.hiddenAgents ?? [];
  const show = (id: string, visible: boolean) =>
    change({ hiddenAgents: visible ? hidden.filter((item) => item !== id) : [...hidden.filter((item) => item !== id), id] });
  return (
    <section aria-label={t(($) => $.settings.ai.agents.picker.title)} data-testid="acp-picker" className="space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs leading-relaxed text-muted-foreground">
        <p>{t(($) => $.settings.ai.agents.picker.description)}</p>
        <p>{t(($) => $.settings.ai.agents.picker.installed, { count: catalog.filter(acpUsable).length })}</p>
      </div>
      <SectionReorderArea
        ids={order.map((id) => `${ROW}${id}`)}
        onReorder={prefs ? (ids) => change({ agentOrder: ids.map((id) => id.slice(ROW.length)) }) : undefined}
      >
        <div className="space-y-2.5">
          {order.map((id) => (
            <PickerRow
              key={id}
              agent={byId.get(id) as AcpAgentStatus}
              shown={!hidden.includes(id)}
              disabled={!prefs}
              onShow={(visible) => show(id, visible)}
            >
              {children}
            </PickerRow>
          ))}
        </div>
      </SectionReorderArea>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}
