import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  FolderTree,
  type LucideIcon,
  Maximize2,
  Minimize2,
  Pilcrow,
  TextWrap,
} from "lucide-react";
import { DiffStat } from "@/components/ui/diff-stat";
import {
  ICON_BUTTON_WIDTH,
  MENU_ACTIVE,
  type ToolbarControl,
  ToolbarMenuItem,
  ToolbarOverflow,
} from "@/components/ui/toolbar-overflow";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { cn } from "@/lib/utils";
import type { DiffMode } from "@/store/diff";
import { useDiffLayoutControl } from "../diff-toolbar";

interface Toggle {
  id: string;
  icon: LucideIcon;
  label: string;
  menuLabel: string;
  pressed: boolean;
  foldOrder: number;
  onPress: () => void;
}

function toggleControl({ id, icon: Icon, label, menuLabel, pressed, foldOrder, onPress }: Toggle): ToolbarControl {
  return {
    id,
    width: ICON_BUTTON_WIDTH,
    foldOrder,
    render: () => (
      <TooltipIconButton
        label={label}
        aria-pressed={pressed}
        data-testid={`diff-${id}`}
        className={cn(pressed && MENU_ACTIVE)}
        onClick={onPress}
      >
        <Icon aria-hidden />
      </TooltipIconButton>
    ),
    renderMenu: () => <ToolbarMenuItem icon={Icon} label={menuLabel} checked={pressed} onSelect={onPress} />,
  };
}

export interface ChangesToolbarProps {
  picker: ReactNode;
  added: number | null;
  removed: number | null;
  allCollapsed: boolean;
  onCollapseAll: (collapse: boolean) => void;
  mode: DiffMode;
  onMode: (mode: DiffMode) => void;
  wrap: boolean;
  onWrap: (wrap: boolean) => void;
  hideWhitespace: boolean;
  onHideWhitespace: (hide: boolean) => void;
  tree: boolean;
  onTree: (tree: boolean) => void;
  maximized?: boolean;
  onMaximize?: () => void;
}

export function ChangesToolbar({
  picker,
  added,
  removed,
  allCollapsed,
  onCollapseAll,
  mode,
  onMode,
  wrap,
  onWrap,
  hideWhitespace,
  onHideWhitespace,
  tree,
  onTree,
  maximized = false,
  onMaximize,
}: Readonly<ChangesToolbarProps>) {
  const { t } = useTranslation(["annotations", "shell"]);
  const collapse = allCollapsed ? t(($) => $.annotations.diff.expandAll) : t(($) => $.annotations.diff.collapseAll);
  const CollapseIcon = allCollapsed ? ChevronsUpDown : ChevronsDownUp;
  const layout = useDiffLayoutControl(mode, onMode, 4);
  const controls: ToolbarControl[] = [
    {
      id: "collapse",
      width: ICON_BUTTON_WIDTH,
      foldOrder: 5,
      render: () => (
        <TooltipIconButton label={collapse} data-testid="diff-collapse" onClick={() => onCollapseAll(!allCollapsed)}>
          <CollapseIcon aria-hidden />
        </TooltipIconButton>
      ),
      renderMenu: () => <ToolbarMenuItem icon={CollapseIcon} label={collapse} onSelect={() => onCollapseAll(!allCollapsed)} />,
    },
    layout,
    toggleControl({
      id: "wrap",
      icon: TextWrap,
      label: wrap ? t(($) => $.annotations.diff.wrapOff) : t(($) => $.annotations.diff.wrapOn),
      menuLabel: t(($) => $.annotations.diff.wrapOn),
      pressed: wrap,
      foldOrder: 3,
      onPress: () => onWrap(!wrap),
    }),
    toggleControl({
      id: "whitespace",
      icon: Pilcrow,
      label: hideWhitespace ? t(($) => $.annotations.diff.showWhitespace) : t(($) => $.annotations.diff.hideWhitespace),
      menuLabel: t(($) => $.annotations.diff.hideWhitespace),
      pressed: hideWhitespace,
      foldOrder: 2,
      onPress: () => onHideWhitespace(!hideWhitespace),
    }),
    toggleControl({
      id: "tree",
      icon: FolderTree,
      label: tree ? t(($) => $.annotations.diff.hideTree) : t(($) => $.annotations.diff.showTree),
      menuLabel: t(($) => $.annotations.diff.showTree),
      pressed: tree,
      foldOrder: 1,
      onPress: () => onTree(!tree),
    }),
  ];
  if (onMaximize) {
    controls.push(
      toggleControl({
        id: "maximize",
        icon: maximized ? Minimize2 : Maximize2,
        label: maximized ? t(($) => $.annotations.diff.restore) : t(($) => $.annotations.diff.maximize),
        menuLabel: t(($) => $.annotations.diff.maximize),
        pressed: maximized,
        foldOrder: 6,
        onPress: onMaximize,
      }),
    );
  }
  return (
    <div data-testid="diff-toolbar" className="flex h-8 shrink-0 items-center gap-2 border-b px-2">
      {picker}
      <DiffStat added={added} removed={removed} className="text-[0.6875rem]" />
      <ToolbarOverflow
        controls={controls}
        label={t(($) => $.shell.toolbar.moreActions)}
        showAllUntilMeasured
        className="justify-end"
      />
    </div>
  );
}
