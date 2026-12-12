import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AI_TOOLS } from "@/components/ai/AiToolsList";
import { useToolCount } from "@/components/ai/header/tools-count";
import { Button } from "@/components/ui/button";
import { ModalShell } from "@/components/ui/modal-shell";
import { Switch } from "@/components/ui/switch";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { i18n } from "@/i18n";
import type { AvailableToolGroup } from "@/lib/ai-tool-availability";
import { isToolEnabled, useAiToolSettingsStore } from "@/store/ai-tool-settings";

const nativeDescriptions = new Map(AI_TOOLS.map((tool) => [tool.name, tool.desc]));

function toolDescription(group: AvailableToolGroup, name: string, description: string): string {
  const nativeDescription = group.kind === "project" ? nativeDescriptions.get(name)?.() : undefined;
  return (nativeDescription ?? description.split("\n", 1)[0]?.trim()) || i18n.t(($) => $.ai.tools.noDescription);
}

function groupLabel(group: AvailableToolGroup): string {
  return i18n.t(($) => $.ai.tools.sourceGroups[group.kind]);
}

function groupHeading(group: AvailableToolGroup): string {
  const label = groupLabel(group);
  return group.server ? i18n.t(($) => $.ai.tools.groupHeading, { label, server: group.server }) : label;
}

function ToolsPanel({
  groups,
  headingId,
  close,
}: Readonly<{
  groups: readonly AvailableToolGroup[];
  headingId: string;
  close: ReactNode;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const enabledByName = useAiToolSettingsStore((state) => state.enabledByName);
  const setToolEnabled = useAiToolSettingsStore((state) => state.setToolEnabled);
  const setToolsEnabled = useAiToolSettingsStore((state) => state.setToolsEnabled);
  const { names, enabled, total } = useToolCount(groups);

  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b px-3 py-2.5">
        <div className="min-w-0">
          <h2 id={headingId} className="text-sm font-medium">
            {t(($) => $.ai.tools.managerHeading)}
          </h2>
          <p aria-atomic="true" aria-live="polite" className="text-[0.6875rem] text-muted-foreground">
            {t(($) => $.ai.tools.enabledCount, { enabled, total })}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={total === 0 || enabled === total}
            onClick={() => setToolsEnabled(names, true)}
          >
            {t(($) => $.ai.tools.enableAll)}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={total === 0 || enabled === 0}
            onClick={() => setToolsEnabled(names, false)}
          >
            {t(($) => $.ai.tools.disableAll)}
          </Button>
          {close}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {groups.length === 0 ? (
          <p className="px-3 py-8 text-center text-xs text-muted-foreground">{t(($) => $.ai.tools.emptyContext)}</p>
        ) : (
          groups.map((group) => {
            const heading = groupHeading(group);
            return (
              <section key={group.id} aria-label={heading} className="border-b last:border-b-0">
                <h3
                  aria-label={heading}
                  className="flex items-baseline gap-1.5 bg-muted/40 px-3 py-1.5 text-[0.625rem] font-semibold uppercase tracking-wide text-muted-foreground"
                >
                  <span>{groupLabel(group)}</span>
                  {group.server && <span className="normal-case tracking-normal text-foreground/70">{group.server}</span>}
                </h3>
                <div className="divide-y">
                  {group.tools.map((tool) => (
                    <div key={tool.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5">
                      <div className="min-w-0">
                        <code className="block break-all font-mono text-[0.6875rem] font-medium text-foreground">
                          {tool.name}
                        </code>
                        <p className="mt-0.5 line-clamp-2 text-[0.6875rem] leading-relaxed text-muted-foreground">
                          {toolDescription(group, tool.name, tool.description)}
                        </p>
                      </div>
                      <Switch
                        aria-label={t(($) => $.ai.tools.enableTool, { name: tool.name })}
                        checked={isToolEnabled(enabledByName, tool.name)}
                        onCheckedChange={(checked) => setToolEnabled(tool.name, checked)}
                      />
                    </div>
                  ))}
                </div>
              </section>
            );
          })
        )}
      </div>
    </>
  );
}

export interface AiToolsDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly groups: readonly AvailableToolGroup[];
  readonly onOpen?: () => void;
}

export function AiToolsDialog({ open, onOpenChange, groups, onOpen }: AiToolsDialogProps) {
  const { t } = useTranslation(["common", "ai"]);
  const headingId = useId();
  const opened = useRef(onOpen);
  opened.current = onOpen;
  useEffect(() => {
    if (open) opened.current?.();
  }, [open]);
  const close = () => onOpenChange(false);
  return (
    <ModalShell
      open={open}
      onClose={close}
      closeLabel={t(($) => $.common.actions.close)}
      portal
      animated
      width="lg"
      labelledBy={headingId}
      testId="ai-tools-dialog"
      className="flex max-h-[min(36rem,85vh)] flex-col overflow-hidden"
    >
      <div data-testid="ai-tool-manager" className="flex min-h-0 flex-1 flex-col">
        <ToolsPanel
          groups={groups}
          headingId={headingId}
          close={
            <TooltipIconButton label={t(($) => $.common.actions.close)} tone="muted" data-modal-initial-focus onClick={close}>
              <X />
            </TooltipIconButton>
          }
        />
      </div>
    </ModalShell>
  );
}
