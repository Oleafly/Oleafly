import { hiddenViewClass } from "@oleafly/workspace/retention";
import { BotMessageSquare, Columns2, FileDiff } from "lucide-react";
import { Suspense, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { rootFontSize } from "@/components/ui/text-width";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { AgentTabFrameContext, agentTabChrome, useAgentTabChrome } from "./agent-tab-frame";
import { type AgentTab, type AgentTabPatch, useAgentTabs } from "./agent-tabs";
import { AgentTabContent } from "./AgentTabContent";
import { useTabHasChanges } from "./use-tab-changes";
import { OpeningIndicator } from "@/components/ui/opening-indicator";

const AgentTabDiff = lazy(() => import("./AgentTabDiff").then((module) => ({ default: module.AgentTabDiff })), {
  warm: true,
});

export const SPLIT_MIN_REM = 40;

type ViewChoice = AgentTab["view"] | "both";

const VIEW_PATCH: Readonly<Record<ViewChoice, AgentTabPatch>> = {
  chat: { view: "chat", split: false },
  diff: { view: "diff", split: false },
  both: { split: true },
};

function useWide(element: HTMLElement | null): boolean {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => setWide(element.getBoundingClientRect().width >= SPLIT_MIN_REM * rootFontSize());
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return wide;
}

function viewChoice(split: boolean, diffView: boolean): ViewChoice {
  if (split) return "both";
  return diffView ? "diff" : "chat";
}

function panelClass(shown: boolean, split: boolean): string {
  if (split) return "relative flex min-h-0 min-w-0 flex-col";
  return cn("absolute inset-0 min-h-0 min-w-0 flex-col", shown ? "flex" : hiddenViewClass());
}

export function AgentTabView({ tab, shown }: Readonly<{ tab: AgentTab; shown: boolean }>) {
  const { t } = useTranslation(["ai"]);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const wide = useWide(area);
  const hasChanges = useTabHasChanges(tab);
  const split = tab.split && wide && hasChanges;
  const diffView = tab.view === "diff" && hasChanges;
  const chatShown = split || !diffView;
  const diffShown = split || diffView;
  const choice = viewChoice(split, diffView);
  const [diffKept, setDiffKept] = useState(diffShown);
  if (diffShown && !diffKept) setDiffKept(true);
  const frame = useMemo(() => ({ tabId: tab.id, shown: shown && chatShown }), [chatShown, shown, tab.id]);
  const badge = useAgentTabChrome((state) => agentTabChrome(state, tab.id)?.header.badge ?? null);
  const update = (patch: AgentTabPatch) => useAgentTabs.getState().updateTab(tab.projectId, tab.id, patch);
  const noChanges = t(($) => $.ai.tabs.view.noChanges);
  const views = useMemo(
    () =>
      [
        { value: "chat", label: t(($) => $.ai.tabs.view.chat), icon: <BotMessageSquare aria-hidden />, testId: "agent-tab-view-chat" },
        {
          value: "diff",
          label: t(($) => $.ai.tabs.view.diff),
          icon: <FileDiff aria-hidden />,
          testId: "agent-tab-view-diff",
          disabled: !hasChanges,
          disabledReason: noChanges,
        },
        {
          value: "both",
          label: t(($) => $.ai.tabs.view.both),
          icon: <Columns2 aria-hidden />,
          testId: "agent-tab-view-both",
          disabled: !hasChanges || !wide,
          disabledReason: hasChanges ? t(($) => $.ai.tabs.sideBySideNarrow) : noChanges,
        },
      ] as const,
    [hasChanges, noChanges, t, wide],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1.5 px-2">
        <SegmentedControl<ViewChoice>
          size="sm"
          ariaLabel={t(($) => $.ai.tabs.view.label)}
          value={choice}
          options={views}
          onValueChange={(value) => update(VIEW_PATCH[value])}
        />
        {badge ? <div className="ml-auto flex min-w-0 shrink items-center">{badge}</div> : null}
      </div>
      <div
        ref={setArea}
        data-agent-tab-area=""
        data-split={split ? "" : undefined}
        className={cn("relative min-h-0 flex-1", split && "grid grid-cols-2 grid-rows-1")}
      >
        <div
          data-agent-tab-view="chat"
          inert={!chatShown}
          aria-hidden={chatShown ? undefined : true}
          className={panelClass(chatShown, split)}
        >
          <AgentTabFrameContext.Provider value={frame}>
            <AgentTabContent tab={tab} visible={shown && chatShown} />
          </AgentTabFrameContext.Provider>
        </div>
        <div
          data-agent-tab-view="diff"
          inert={!diffShown}
          aria-hidden={diffShown ? undefined : true}
          className={cn(panelClass(diffShown, split), split && "border-l")}
        >
          {diffKept ? (
            <Suspense fallback={<OpeningIndicator />}>
              <AgentTabDiff tab={tab} />
            </Suspense>
          ) : null}
        </div>
      </div>
    </div>
  );
}
