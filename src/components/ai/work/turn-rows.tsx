import type { ReactNode } from "react";
import { ToolPicture } from "@/components/ai/activity/ToolPicture";
import type { ResearchChatActions } from "@/lib/chat-activity";
import type { AgentTodo } from "@/store/agent-todos";
import { ApprovalResolvedRow } from "./ApprovalResolvedRow";
import { CompactionRow } from "./CompactionRow";
import { LiveToolRow } from "./LiveToolRow";
import { InterimTextRow, ReasoningRow } from "./reasoning-rows";
import { SubagentCard } from "./subagent-rows";
import { TodoRows } from "./TodoRows";
import { ToolBadge } from "./tool-rows";
import type { StretchItem, WorkRowPlan } from "./work-groups";
import { WorkGroupRow } from "./WorkGroupRow";

export type TurnWorkSegment = "all" | "beforeAnswer" | "afterAnswer";

const NO_ITEMS: readonly StretchItem[] = [];

export interface WorkRowItem {
  readonly key: string;
  readonly node: ReactNode;
  readonly kept: boolean;
}

export interface WorkRowContext {
  readonly working: boolean;
  readonly actions?: ResearchChatActions;
  readonly expansionScope?: string;
  readonly todos?: readonly AgentTodo[];
  readonly renderItem: (item: StretchItem) => ReactNode;
}

export function scopedExpansionKey(scope: string | undefined, suffix: string): string | undefined {
  return scope ? `${scope}:${suffix}` : undefined;
}

export function stretchItemNode(
  item: StretchItem,
  context: Pick<WorkRowContext, "working" | "actions" | "expansionScope">,
): ReactNode {
  if (item.type === "thought") {
    return (
      <ReasoningRow
        key={item.key}
        text={item.block.text}
        active={item.active}
        durationMs={item.block.ms}
        expansionKey={scopedExpansionKey(context.expansionScope, `reasoning:${item.block.id ?? item.index}`)}
      />
    );
  }
  return (
    <ToolBadge
      key={item.key}
      tc={item.entry}
      model={item.model}
      actions={context.actions}
      live={context.working}
      expansionKey={scopedExpansionKey(context.expansionScope, item.key)}
    />
  );
}

function planNode(plan: WorkRowPlan, context: WorkRowContext): ReactNode {
  const { actions, expansionScope, working } = context;
  switch (plan.type) {
    case "todo":
      return context.todos?.length ? <TodoRows todos={context.todos} /> : null;
    case "tool":
      return (
        <ToolBadge
          tc={plan.entry}
          model={plan.model}
          waiting={plan.waiting}
          actions={actions}
          live={working}
          expansionKey={scopedExpansionKey(expansionScope, plan.key)}
        />
      );
    case "group":
      return (
        <WorkGroupRow
          summary={plan.summary}
          glyph={plan.glyph}
          items={plan.items}
          expansionKey={scopedExpansionKey(expansionScope, plan.key)}
          renderItem={context.renderItem}
        />
      );
    case "live":
      return (
        <LiveToolRow
          label={plan.label}
          kind={plan.labelled.model.kind}
          thinking={plan.thinking}
          thought={plan.thought}
          shining={plan.shining}
          items={plan.items}
          expansionKey={scopedExpansionKey(expansionScope, plan.key)}
          renderItem={context.renderItem}
        />
      );
    case "thought":
      return stretchItemNode(plan, context);
    case "interim":
      return <InterimTextRow text={plan.run.text} />;
    case "approval":
      return <ApprovalResolvedRow outcome={plan.outcome} />;
    case "notice":
      return <CompactionRow entry={plan.entry} live={working} expansionKey={scopedExpansionKey(expansionScope, plan.key)} />;
    case "subagent":
      return <SubagentCard entry={plan.subagent} actions={actions} />;
    case "picture":
      return (
        <div data-testid="tool-picture" className="mt-1 w-fit max-w-[85%] overflow-hidden rounded-md border bg-muted text-xs">
          <ToolPicture tc={plan.entry} />
        </div>
      );
    case "thinking":
      return (
        <LiveToolRow
          label={plan.label}
          kind="thought"
          thinking
          thought={null}
          shining
          items={NO_ITEMS}
          expansionKey={scopedExpansionKey(expansionScope, plan.key)}
          renderItem={context.renderItem}
        />
      );
  }
}

export function workRowItems(plans: readonly WorkRowPlan[], context: WorkRowContext): WorkRowItem[] {
  return plans.map((plan) => ({ key: plan.key, kept: plan.kept, node: planNode(plan, context) }));
}
