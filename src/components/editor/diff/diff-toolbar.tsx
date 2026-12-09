import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, Columns2, FoldVertical, GitCompare, Rows3, UnfoldVertical } from "lucide-react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { ICON_BUTTON_WIDTH, ToolbarMenuItem, ToolbarOverflow, type ToolbarControl } from "@/components/ui/toolbar-overflow";
import type { DiffMode } from "@/store/diff";
import type { ChunkDirection } from "./chunk-navigation";

const LAYOUT_WIDTH = 2 * 24 + 2 + 4;

export function useDiffLayoutControl(mode: DiffMode, onMode: (mode: DiffMode) => void, foldOrder?: number): ToolbarControl {
  const { t } = useTranslation(["editor"]);
  const unified = t(($) => $.editor.diff.unifiedView);
  const split = t(($) => $.editor.diff.splitView);
  return {
    id: "layout",
    width: LAYOUT_WIDTH,
    foldOrder,
    render: () => (
      <SegmentedControl
        value={mode}
        onValueChange={onMode}
        ariaLabel={t(($) => $.editor.diff.layout)}
        iconOnly
        size="sm"
        options={[
          { value: "unified", label: unified, icon: <Rows3 aria-hidden /> },
          { value: "split", label: split, icon: <Columns2 aria-hidden /> },
        ]}
      />
    ),
    renderMenu: () => (
      <>
        <ToolbarMenuItem icon={Rows3} label={unified} checked={mode === "unified"} onSelect={() => onMode("unified")} />
        <ToolbarMenuItem icon={Columns2} label={split} checked={mode === "split"} onSelect={() => onMode("split")} />
      </>
    ),
  };
}

export function DiffToolbar({
  heading,
  mode,
  onMode,
  showUnchanged,
  onShowUnchanged,
  onStep,
}: Readonly<{
  heading: string;
  mode: DiffMode;
  onMode: (mode: DiffMode) => void;
  showUnchanged: boolean;
  onShowUnchanged: (show: boolean) => void;
  onStep: (direction: ChunkDirection) => void;
}>) {
  const { t } = useTranslation(["editor", "shell"]);
  const previous = t(($) => $.editor.diff.previousChange);
  const next = t(($) => $.editor.diff.nextChange);
  const unchanged = showUnchanged ? t(($) => $.editor.diff.hideUnchanged) : t(($) => $.editor.diff.showUnchanged);
  const UnchangedIcon = showUnchanged ? FoldVertical : UnfoldVertical;
  const layout = useDiffLayoutControl(mode, onMode);
  const controls: ToolbarControl[] = [
    {
      id: "previous",
      width: ICON_BUTTON_WIDTH,
      render: () => (
        <TooltipIconButton label={previous} onClick={() => onStep("prev")}>
          <ChevronUp aria-hidden />
        </TooltipIconButton>
      ),
      renderMenu: () => (
        <ToolbarMenuItem icon={ChevronUp} label={previous} onSelect={() => onStep("prev")} />
      ),
    },
    {
      id: "next",
      width: ICON_BUTTON_WIDTH,
      render: () => (
        <TooltipIconButton label={next} onClick={() => onStep("next")}>
          <ChevronDown aria-hidden />
        </TooltipIconButton>
      ),
      renderMenu: () => (
        <ToolbarMenuItem icon={ChevronDown} label={next} onSelect={() => onStep("next")} />
      ),
    },
    {
      id: "unchanged",
      width: ICON_BUTTON_WIDTH,
      render: () => (
        <TooltipIconButton label={unchanged} onClick={() => onShowUnchanged(!showUnchanged)}>
          <UnchangedIcon aria-hidden />
        </TooltipIconButton>
      ),
      renderMenu: () => (
        <ToolbarMenuItem icon={UnchangedIcon} label={unchanged} onSelect={() => onShowUnchanged(!showUnchanged)} />
      ),
    },
    layout,
  ];
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b px-2">
      <GitCompare aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate text-[0.6875rem] text-muted-foreground">{heading}</span>
      <ToolbarOverflow
        controls={controls}
        label={t(($) => $.shell.toolbar.moreActions)}
        showAllUntilMeasured
        className="justify-end"
      />
    </div>
  );
}
