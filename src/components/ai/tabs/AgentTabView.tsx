import { hiddenViewClass } from "@oleafly/workspace/retention";
import { BotMessageSquare, FileDiff } from "lucide-react";
import { Suspense, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { OpeningIndicator } from "@/components/ui/opening-indicator";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { rootFontSize } from "@/components/ui/text-width";
import { lazy } from "@/lib/preloadable";
import { CHROME_GLASS, cn } from "@/lib/utils";
import { AgentTabFrameContext, agentTabChrome, useAgentTabChrome } from "./agent-tab-frame";
import { type AgentTab, useAgentTabs, useAgentTabStatus } from "./agent-tabs";
import { AgentTabContent } from "./AgentTabContent";
import { useTabHasChanges } from "./use-tab-changes";

const AgentTabDiff = lazy(() => import("./AgentTabDiff").then((module) => ({ default: module.AgentTabDiff })), {
  warm: true,
});

export const SPLIT_MIN_REM = 40;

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

function panelClass(shown: boolean, beside: boolean): string {
  if (beside) return "relative flex min-h-0 min-w-0 flex-col";
  return cn("absolute inset-0 min-h-0 min-w-0 flex-col", shown ? "flex" : hiddenViewClass());
}

export function AgentTabView({ tab, shown }: Readonly<{ tab: AgentTab; shown: boolean }>) {
  const { t } = useTranslation(["common", "ai"]);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const wide = useWide(area);
  const hasChanges = useTabHasChanges(tab);
  const diffOpen = tab.view === "diff" && hasChanges;
  const beside = diffOpen && wide;
  const chatShown = beside || !diffOpen;
  const [diffKept, setDiffKept] = useState(diffOpen);
  if (diffOpen && !diffKept) setDiffKept(true);
  const frame = useMemo(() => ({ tabId: tab.id, shown: shown && chatShown }), [chatShown, shown, tab.id]);
  const badge = useAgentTabChrome((state) => agentTabChrome(state, tab.id)?.header.badge ?? null);
  const pill = hasChanges && !wide;
  const inset = pill || badge !== null;
  const show = (view: AgentTab["view"]) => useAgentTabs.getState().updateTab(tab.projectId, tab.id, { view });
  useLayoutEffect(() => {
    useAgentTabStatus.getState().report(tab.id, { chatHidden: !chatShown });
  }, [chatShown, tab.id]);
  const views = useMemo(
    () =>
      [
        { value: "chat", label: t(($) => $.ai.tabs.view.chat), icon: <BotMessageSquare aria-hidden />, testId: "agent-tab-view-chat" },
        { value: "diff", label: t(($) => $.ai.tabs.view.diff), icon: <FileDiff aria-hidden />, testId: "agent-tab-view-diff" },
      ] as const,
    [t],
  );

  return (
    <div
      ref={setArea}
      data-agent-tab-area=""
      data-split={beside ? "" : undefined}
      className={cn("relative h-full min-h-0", beside && "grid grid-cols-2 grid-rows-1")}
    >
      {inset ? (
        <div
          className={cn("pointer-events-none absolute left-0 top-2 z-20 flex h-9 items-center justify-center px-2", beside ? "w-1/2" : "inset-x-0")}
        >
          {pill ? (
            <div className={cn("pointer-events-auto rounded-full", CHROME_GLASS)}>
              <SegmentedControl<AgentTab["view"]>
                iconOnly
                ariaLabel={t(($) => $.ai.tabs.view.label)}
                value={diffOpen ? "diff" : "chat"}
                options={views}
                onValueChange={show}
                className="flex bg-transparent"
              />
            </div>
          ) : null}
          {badge ? <div className="pointer-events-auto absolute right-2 flex min-w-0 items-center">{badge}</div> : null}
        </div>
      ) : null}
      <div
        data-agent-tab-view="chat"
        inert={!chatShown}
        aria-hidden={chatShown ? undefined : true}
        className={cn(panelClass(chatShown, beside), inset && "[--assistant-top-inset:2.75rem]")}
      >
        <AgentTabFrameContext.Provider value={frame}>
          <AgentTabContent tab={tab} visible={shown && chatShown} />
        </AgentTabFrameContext.Provider>
      </div>
      <div
        data-agent-tab-view="diff"
        inert={!diffOpen}
        aria-hidden={diffOpen ? undefined : true}
        className={cn(panelClass(diffOpen, beside), beside && "border-l", pill && "pt-11")}
      >
        {beside ? (
          <div className="flex h-9 shrink-0 items-center justify-end px-2">
            <Button type="button" variant="ghost" size="compact" onClick={() => show("chat")}>
              {t(($) => $.common.actions.close)}
            </Button>
          </div>
        ) : null}
        {diffKept ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <Suspense fallback={<OpeningIndicator />}>
              <AgentTabDiff tab={tab} />
            </Suspense>
          </div>
        ) : null}
      </div>
    </div>
  );
}
