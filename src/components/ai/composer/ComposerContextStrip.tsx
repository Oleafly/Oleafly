import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import type { ContextStripItem } from "@/components/ai/assistant-contracts";
import { Button } from "@/components/ui/button";
import { textWidth } from "@/components/ui/text-width";
import { Tooltip } from "@/components/ui/tooltip";
import { toolbarUnits, useAvailableWidth } from "@/components/ui/toolbar-overflow";
import { cn } from "@/lib/utils";
import { cutMiddle } from "./composer-input";
import { useWorkspaceStripItem, type WorkspaceMenuProps } from "./WorkspaceMenu";

const LABEL_CAP = 240;
const MIN_LABEL = 40;
const MIDDLE_CHARS = 36;
const MIDDLE_TAIL = 14;
const STRIP_FRAME = 20;
const ITEM_FRAME = 24;
const LABEL_GAP = 6;
const CHEVRON = 18;
const ITEM_GAP = 8;

function shownLabel(item: ContextStripItem): string {
  return item.truncate === "middle" ? cutMiddle(item.label, MIDDLE_CHARS, MIDDLE_TAIL) : item.label;
}

function naturalLabel(item: ContextStripItem): number {
  return Math.min(LABEL_CAP, textWidth(shownLabel(item)));
}

function labelCap(labels: readonly number[], room: number): number | null {
  const sorted = [...labels].sort((left, right) => left - right);
  let used = 0;
  for (const [index, label] of sorted.entries()) {
    const level = (room - used) / (sorted.length - index);
    if (level < label) return level >= MIN_LABEL ? Math.floor(level) : null;
    used += label;
  }
  return Number.POSITIVE_INFINITY;
}

export function stripLabelWidths(items: readonly ContextStripItem[], width: number): readonly number[] {
  const natural = items.map(naturalLabel);
  if (!Number.isFinite(width) || width <= 0) return natural;
  const room = toolbarUnits(width) - STRIP_FRAME - ITEM_GAP * Math.max(0, items.length - 1);
  for (let kept = items.length; kept > 0; kept--) {
    const frames = items.reduce(
      (sum, item, index) => sum + ITEM_FRAME + (item.menu ? CHEVRON : 0) + (index < kept ? LABEL_GAP : 0),
      0,
    );
    const cap = labelCap(natural.slice(0, kept), room - frames);
    if (cap !== null) return natural.map((label, index) => (index < kept ? Math.min(label, cap) : 0));
  }
  return natural.map(() => 0);
}

function stripLabels(widths: readonly number[]): "shown" | "partial" | "icons" {
  if (widths.every((width) => width > 0)) return "shown";
  return widths.some((width) => width > 0) ? "partial" : "icons";
}

function leading(item: ContextStripItem): ReactNode {
  if (item.mark) return item.mark;
  const Icon = item.icon;
  return Icon ? <Icon className="size-3 shrink-0" /> : null;
}

function StripItem({ item, labelWidth }: Readonly<{ item: ContextStripItem; labelWidth: number }>) {
  const label = shownLabel(item);
  const cut = labelWidth > 0 && labelWidth < naturalLabel(item);
  const text =
    labelWidth > 0 ? (
      <span className="min-w-0 max-w-60 truncate" style={cut ? { maxWidth: `${labelWidth / 16}rem` } : undefined}>
        {label}
      </span>
    ) : (
      <span className="sr-only">{label}</span>
    );
  const body = item.menu ? (
    item.menu(
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={item.ariaLabel}
        data-testid={item.testId}
        disabled={item.disabled}
        className="h-6 min-w-0 gap-1.5 px-1.5 text-xs font-normal text-inherit"
      >
        {leading(item)}
        {text}
        <ChevronDown className="size-3" />
      </Button>,
    )
  ) : (
    <span data-testid={item.testId} className="flex min-w-0 items-center gap-1.5 px-1.5">
      {leading(item)}
      {text}
    </span>
  );
  const tooltip = item.tooltip ?? (cut || labelWidth === 0 ? item.label : undefined);
  if (!tooltip) return body;
  return (
    <Tooltip label={tooltip} side="top" className="min-w-0">
      {body}
    </Tooltip>
  );
}

export function ComposerContextStrip({
  items,
  label,
  workspace,
}: Readonly<{ items: readonly ContextStripItem[]; label: string; workspace?: WorkspaceMenuProps }>) {
  const { containerRef, availableWidth } = useAvailableWidth();
  const workspaceItem = useWorkspaceStripItem(workspace);
  if (items.length === 0) return null;
  const start = items.filter((item) => item.align === "start");
  if (workspaceItem) start.push(workspaceItem);
  const end = items.filter((item) => item.align === "end");
  const shown = [...start, ...end];
  const widths = stripLabelWidths(shown, availableWidth);
  const widthOf = (item: ContextStripItem) => widths[shown.indexOf(item)] ?? 0;
  return (
    // biome-ignore lint/a11y/useSemanticElements: the strip holds no form fields, so a named group fits it better than a fieldset
    <div
      ref={containerRef}
      role="group"
      aria-label={label}
      data-testid="composer-strip"
      data-labels={stripLabels(widths)}
      className={cn(
        "mx-[1.375rem] -mt-4 flex h-12 min-w-0 items-center gap-2 rounded-b-2xl border bg-background px-2.5 pt-4 text-xs text-foreground/70",
      )}
    >
      {start.map((item) => (
        <StripItem key={item.id} item={item} labelWidth={widthOf(item)} />
      ))}
      <span aria-hidden className="flex-1" />
      {end.map((item) => (
        <StripItem key={item.id} item={item} labelWidth={widthOf(item)} />
      ))}
    </div>
  );
}
