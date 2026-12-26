import { type ComponentProps, Fragment, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import {
  COMPACT_TOOLBAR_BUTTON,
  CONTROL_GAP,
  type ToolbarControl,
  ToolbarMenuItem,
  type ToolbarMetrics,
  ToolbarMore,
  toolbarUnits,
  useAvailableWidth,
  useToolbarFit,
} from "@/components/ui/toolbar-overflow";
import { cn } from "@/lib/utils";

export const GROUP_BUTTON_WIDTH = 22;
export const GROUP_METRICS: ToolbarMetrics = { gap: 5, more: GROUP_BUTTON_WIDTH, frame: 6 };
export const GROUP_BUTTON = `${COMPACT_TOOLBAR_BUTTON} aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-transparent`;

export interface GroupAction {
  id: string;
  icon: LucideIcon;
  label: string;
  keys?: string;
  /** Why it can't be used now. The button stays, and its tooltip says so. */
  refusal?: string | null;
  foldOrder?: number;
  run: () => void;
}

function ActionButton({ action, testId }: Readonly<{ action: GroupAction; testId: string }>) {
  const refused = Boolean(action.refusal);
  return (
    <TooltipIconButton
      label={action.label}
      tooltip={action.refusal ?? action.label}
      keys={refused ? undefined : action.keys}
      aria-disabled={refused || undefined}
      data-testid={testId}
      onClick={() => {
        if (!refused) action.run();
      }}
      className={GROUP_BUTTON}
    >
      <action.icon aria-hidden />
    </TooltipIconButton>
  );
}

/** An icon button of a `ToolbarGroup`, and its row in the More menu. */
export const groupControl = (action: GroupAction, testId: string): ToolbarControl => ({
  id: action.id,
  width: GROUP_BUTTON_WIDTH,
  foldOrder: action.foldOrder,
  render: () => <ActionButton action={action} testId={testId} />,
  renderMenu: () => (
    <ToolbarMenuItem
      key={action.id}
      icon={action.icon}
      label={action.label}
      keys={action.keys}
      disabled={Boolean(action.refusal)}
      onSelect={action.run}
    />
  ),
});

function GroupRule() {
  return <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />;
}

export function ToolbarGroup({
  controls,
  label,
  lead,
  showAllUntilMeasured,
  className,
  ...rest
}: Readonly<
  {
    controls: readonly ToolbarControl[];
    label: string;
    lead?: ReactNode;
    showAllUntilMeasured?: boolean;
  } & Omit<ComponentProps<"div">, "ref" | "children">
>) {
  const leadBox = useAvailableWidth();
  const leadWidth = lead === undefined ? 0 : leadBox.availableWidth;
  const metrics =
    leadWidth > 0 && Number.isFinite(leadWidth)
      ? { ...GROUP_METRICS, frame: GROUP_METRICS.frame + toolbarUnits(leadWidth) + CONTROL_GAP }
      : GROUP_METRICS;
  const { containerRef, shown, hidden, collapsed } = useToolbarFit(controls, { metrics, showAllUntilMeasured });
  return (
    <div
      ref={containerRef}
      {...rest}
      className={cn(
        "flex min-w-0 flex-1 flex-nowrap items-center gap-0.5 overflow-hidden supports-[overflow:clip]:overflow-x-clip supports-[overflow:clip]:overflow-y-visible",
        className,
      )}
    >
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {lead !== undefined && (
          <div ref={leadBox.containerRef} className="flex shrink-0 items-center empty:hidden">
            {lead}
          </div>
        )}
        <div className="mx-0.5 flex shrink-0 items-center rounded-sm border border-border/80 bg-background shadow-xs">
          {shown.map((control, index) => (
            <Fragment key={control.id}>
              {index > 0 && <GroupRule />}
              {collapsed && control.collapsed ? control.collapsed.render() : control.render()}
            </Fragment>
          ))}
          {hidden.length > 0 && (
            <>
              {shown.length > 0 && <GroupRule />}
              <ToolbarMore label={label} hidden={hidden} compact />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
