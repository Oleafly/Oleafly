// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantHeaderModel } from "@/components/ai/assistant-contracts";
import { agentTabChrome, stopAgentTab, useAgentTabChrome, usePublishedAgentTabChrome } from "./agent-tab-frame";

const HEADER: AssistantHeaderModel = { title: "Draft", untitledLabel: "Untitled", menu: [], actions: [] };

function Publisher({
  tabId,
  working = false,
  stop = () => {},
}: Readonly<{ tabId: string | null; working?: boolean; stop?: () => void }>) {
  usePublishedAgentTabChrome(tabId, { header: HEADER, logo: null, working }, stop);
  return null;
}

beforeEach(() => {
  useAgentTabChrome.setState({ byTab: {} });
});

describe("agent tab chrome", () => {
  it("publishes nothing outside a tab", () => {
    const stop = vi.fn();
    render(<Publisher tabId={null} stop={stop} />);

    expect(useAgentTabChrome.getState().byTab).toEqual({});
    stopAgentTab("t1");
    expect(stop).not.toHaveBeenCalled();
  });

  it("updates only when something changes and keeps a newer panel's chrome when an older one leaves", () => {
    const first = render(<Publisher tabId="t1" />);
    const published = useAgentTabChrome.getState().byTab;
    first.rerender(<Publisher tabId="t1" />);
    expect(useAgentTabChrome.getState().byTab).toBe(published);

    first.rerender(<Publisher tabId="t1" working />);
    expect(agentTabChrome(useAgentTabChrome.getState(), "t1")?.working).toBe(true);

    const stop = vi.fn();
    const second = render(<Publisher tabId="t1" stop={stop} />);
    first.unmount();
    expect(agentTabChrome(useAgentTabChrome.getState(), "t1")?.working).toBe(false);
    stopAgentTab("t1");
    expect(stop).toHaveBeenCalledOnce();

    second.unmount();
    expect(agentTabChrome(useAgentTabChrome.getState(), "t1")).toBeNull();
    stopAgentTab("t1");
    expect(stop).toHaveBeenCalledOnce();
  });
});
