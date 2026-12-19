import { LayoutGrid, Sparkles, SquareTerminal } from "lucide-react";
import { type ComponentType, type ReactNode, type SVGProps, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { DocumentPdf, FileCode2 } from "@/components/ui/extra-icons";
import { ToggleTrack, ToggleTrackDivider, ToggleTrackItem } from "@/components/ui/toggle-track";
import { Tooltip } from "@/components/ui/tooltip";
import { togglePane } from "@/lib/compile-preview";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { type GroupPane, groupPanes, paneVisibility, usePaneLayoutStore } from "@/store/pane-layout";
import { useSavedLayoutState } from "@/store/saved-layouts";
import { useSettingsStore } from "@/store/settings";
import { useShortcutKey } from "@/store/shortcuts";
import { useTerminalsStore } from "@/store/terminals";

const ICONS: Readonly<Record<GroupPane, ComponentType<SVGProps<SVGSVGElement>>>> = {
  editor: FileCode2,
  pdf: DocumentPdf,
  assistant: Sparkles,
  terminal: SquareTerminal,
};

const TEST_IDS: Readonly<Partial<Record<GroupPane, string>>> = {
  assistant: "rail-assistant-toggle",
  terminal: "rail-terminal-toggle",
};

function TerminalMarks() {
  const { t } = useTranslation(["workspace"]);
  const running = useTerminalsStore((s) => s.tabs.filter((tab) => tab.busy).length);
  const activity = useTerminalsStore((s) => s.tabs.some((tab) => tab.bell));
  if (running > 0) {
    return (
      <Badge asChild size="count">
        <output data-testid="rail-terminal-running" aria-label={t(($) => $.workspace.terminal.running, { count: running })}>
          {running > 99 ? "99+" : running}
        </output>
      </Badge>
    );
  }
  if (!activity) return null;
  return (
    <span data-testid="rail-terminal-activity" className="pointer-events-none absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary">
      <span className="sr-only">{t(($) => $.workspace.terminal.activity)}</span>
    </span>
  );
}

export function PaneGroup({ layoutMenu }: Readonly<{ layoutMenu: ReactNode }>) {
  const { t } = useTranslation(["shell"]);
  const layout = usePaneLayoutStore((s) => s.layout);
  const viewMode = useSettingsStore((s) => s.viewMode);
  const showTree = useSettingsStore((s) => s.showTree);
  const assistantOpen = useSettingsStore((s) => s.assistantOpen);
  const workspaceHidden = useSettingsStore((s) => s.workspaceHidden);
  const terminalOpen = useSettingsStore((s) => s.terminalOpen);
  const keys: Readonly<Record<GroupPane, string>> = {
    editor: useShortcutKey("toggleEditor"),
    pdf: useShortcutKey("togglePreview"),
    assistant: useShortcutKey("toggleAssistant"),
    terminal: useShortcutKey("toggleTerminal"),
  };
  const shown = paneVisibility({ viewMode, showTree, assistantOpen, workspaceHidden, terminalOpen });
  const customLayout = useSavedLayoutState().shown !== undefined;
  const names: Readonly<Record<GroupPane, string>> = {
    editor: t(($) => $.shell.regions.editor),
    pdf: t(($) => $.shell.regions.preview),
    assistant: t(($) => $.shell.regions.assistant),
    terminal: t(($) => $.shell.regions.terminal),
  };
  const layoutLabel = t(($) => $.shell.toolbar.layout);
  const [layoutOpen, setLayoutOpen] = useState(false);

  return (
    <ToggleTrack label={t(($) => $.shell.toolbar.views.label)}>
      {groupPanes(layout).map((pane) => {
        const Icon = ICONS[pane];
        return (
          <Tooltip key={pane} label={names[pane]} keys={keys[pane]}>
            <ToggleTrackItem
              pressed={shown[pane]}
              aria-label={names[pane]}
              aria-keyshortcuts={ariaKeyShortcuts(keys[pane])}
              data-testid={TEST_IDS[pane]}
              data-pane={pane}
              onClick={() => togglePane(pane)}
            >
              <Icon aria-hidden />
              {pane === "terminal" && !shown.terminal && <TerminalMarks />}
            </ToggleTrackItem>
          </Tooltip>
        );
      })}
      <ToggleTrackDivider />
      <DropdownMenu open={layoutOpen} onOpenChange={setLayoutOpen}>
        <Tooltip label={layoutLabel}>
          <DropdownMenuTrigger asChild>
            <ToggleTrackItem
              pressed={customLayout}
              toggle={false}
              aria-label={layoutLabel}
              data-testid="toolbar-layout"
              onClick={(event) => {
                if (event.detail === 0) setLayoutOpen((open) => !open);
              }}
            >
              <LayoutGrid aria-hidden />
            </ToggleTrackItem>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent align="center" className="min-w-56 max-w-sm">
          {layoutMenu}
        </DropdownMenuContent>
      </DropdownMenu>
    </ToggleTrack>
  );
}
