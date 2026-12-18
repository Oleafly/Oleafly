// @vitest-environment jsdom

import { mergeHistory } from "@/components/ai/history/conversation-history";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SkillEntry } from "@/lib/skills";
import type { StoredChat } from "@/store/chats";
import { AssistantHome } from "./AssistantHome";
import { RecentChats } from "./RecentChats";

function skill(id: string, overrides: Partial<SkillEntry> = {}): SkillEntry {
  return {
    id,
    name: id.replace(/-/g, " "),
    description: `What ${id} does.`,
    instructions: "",
    dir: `/skills/${id}`,
    files: [],
    allowedTools: [],
    tier: "native",
    phase: "research",
    tools: [],
    source: "bundled",
    updateAvailable: false,
    projectEnabled: false,
    enabled: true,
    removable: false,
    validation: { status: "valid" },
    ...overrides,
  };
}

function chat(id: string, overrides: Partial<StoredChat> = {}): StoredChat {
  return {
    id,
    projectId: "paper",
    title: `Chat ${id}`,
    createdAt: 1,
    updatedAt: Date.UTC(2026, 8, 5),
    messages: [
      { role: "user", content: "one" },
      { role: "assistant", content: "two" },
    ],
    headOid: "head",
    ...overrides,
  } as StoredChat;
}

describe("AssistantHome", () => {
  it("groups skills into category tabs and runs the picked skill", () => {
    const onPickSkill = vi.fn();
    render(
      <AssistantHome
        skills={[
          skill("brainstorming"),
          skill("systematic-debugging"),
          skill("writing-skills"),
          skill("receiving-code-review"),
          skill("finish-branch", { phase: "review" }),
        ]}
        onPickSkill={onPickSkill}
      />,
    );

    expect(screen.getByTestId("assistant-home")).toHaveTextContent("What would you like to do today?");
    expect(screen.getByTestId("assistant-home-tab-research")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("assistant-home-cards").children).toHaveLength(4);
    expect(screen.getByTestId("assistant-home-cards").children[3]?.className).toContain("@2xl:hidden");
    expect(screen.getByTestId("assistant-home-chip-writing-skills")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("assistant-home-card-brainstorming"));
    expect(onPickSkill).toHaveBeenCalledWith(expect.objectContaining({ id: "brainstorming" }));

    fireEvent.click(screen.getByTestId("assistant-home-tab-review"));
    expect(screen.getByTestId("assistant-home-card-finish-branch")).toBeInTheDocument();
    expect(screen.queryByTestId("assistant-home-card-brainstorming")).not.toBeInTheDocument();
  });

  it("sends a skill turned off for this project to settings instead of running it", () => {
    const onPickSkill = vi.fn();
    const onOpenSkills = vi.fn();
    render(
      <AssistantHome
        skills={[skill("locked-skill", { enabled: false, projectDisabled: true })]}
        onPickSkill={onPickSkill}
        onOpenSkills={onOpenSkills}
      />,
    );
    const card = screen.getByTestId("assistant-home-card-locked-skill");
    expect(card).toHaveAttribute("data-locked", "true");
    fireEvent.click(card);
    expect(onOpenSkills).toHaveBeenCalledOnce();
    expect(onPickSkill).not.toHaveBeenCalled();
  });

  it("locks an overflow skill chip that is turned off and sends it to settings", () => {
    const onPickSkill = vi.fn();
    const onOpenSkills = vi.fn();
    render(
      <AssistantHome
        skills={[
          skill("brainstorming"),
          skill("systematic-debugging"),
          skill("writing-skills"),
          skill("zz-quiet-skill", { enabled: false }),
        ]}
        onPickSkill={onPickSkill}
        onOpenSkills={onOpenSkills}
      />,
    );

    const chip = screen.getByTestId("assistant-home-chip-zz-quiet-skill");
    expect(chip).toHaveAttribute("data-locked", "true");
    expect(chip).toHaveAttribute("data-tooltip", "zz quiet skill is turned off for this project");
    expect(chip).not.toHaveAttribute("title");
    fireEvent.click(chip);
    expect(onOpenSkills).toHaveBeenCalledOnce();
    expect(onPickSkill).not.toHaveBeenCalled();
  });

  it("writes a custom heading plainly when its accent is not part of it", () => {
    render(<AssistantHome skills={[]} onPickSkill={vi.fn()} heading="Pick an agent" accent="missing" />);

    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading).toHaveTextContent("Pick an agent");
    expect(heading.querySelector("span")).toBeNull();
  });

  it("puts the accent at the end of a custom heading", () => {
    render(<AssistantHome skills={[]} onPickSkill={vi.fn()} heading="Start a review" accent="review" />);

    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading).toHaveTextContent("Start a review");
    expect(heading.querySelector("span")).toHaveTextContent("review");
  });

  it("hides invalid skills and drops the tab strip when one category remains", () => {
    render(
      <AssistantHome
        skills={[
          skill("good"),
          skill("broken", {
            validation: { status: "invalid", code: "missing-name", message: "no name" },
          }),
        ]}
        onPickSkill={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("assistant-home-card-broken")).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("puts the quick starts in the same slider as the overflow skills", () => {
    const onSelect = vi.fn();
    render(
      <AssistantHome
        skills={[
          skill("alpha"),
          skill("beta"),
          skill("gamma"),
          skill("delta"),
        ]}
        onPickSkill={vi.fn()}
        quickStarts={[{ id: "recompile", label: "Recompile and check for errors", onSelect }]}
      />,
    );
    const slider = screen.getByTestId("assistant-home-chips");
    const labels = [...slider.querySelectorAll("button")].map((node) => node.textContent);
    expect(labels).toEqual(["gamma", "Recompile and check for errors"]);
    fireEvent.click(screen.getByTestId("chat-suggestion"));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("shows quick starts before skills are available when asked to", () => {
    const onSelect = vi.fn();
    render(
      <AssistantHome
        skills={[skill("alpha"), skill("beta"), skill("gamma"), skill("delta")]}
        onPickSkill={vi.fn()}
        showSkills={false}
        showQuickStarts
        quickStartTestId="acp-quick-start"
        quickStarts={[
          { id: "sweep", label: "Literature sweep", onSelect },
          { id: "figures", label: "Figure audit", onSelect: vi.fn() },
        ]}
      />,
    );
    expect(screen.queryByTestId("assistant-home-cards")).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    const labels = [...screen.getByTestId("assistant-home-chips").querySelectorAll("button")].map(
      (node) => node.textContent,
    );
    expect(labels).toEqual(["Literature sweep", "Figure audit"]);
    fireEvent.click(screen.getAllByTestId("acp-quick-start")[0]);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("keeps quick starts hidden with the skills by default", () => {
    render(
      <AssistantHome
        skills={[]}
        onPickSkill={vi.fn()}
        showSkills={false}
        quickStarts={[{ id: "sweep", label: "Literature sweep", onSelect: vi.fn() }]}
      />,
    );
    expect(screen.queryByTestId("assistant-home-chips")).not.toBeInTheDocument();
  });

  it("fades the slider's edges only where chips run past them", () => {
    render(
      <AssistantHome
        skills={[skill("alpha"), skill("beta"), skill("gamma"), skill("delta"), skill("epsilon")]}
        onPickSkill={vi.fn()}
      />,
    );
    const slider = screen.getByTestId("assistant-home-chips");
    expect(slider).not.toHaveAttribute("data-overflow-start");
    expect(slider).not.toHaveAttribute("data-overflow-end");

    Object.defineProperty(slider, "scrollWidth", { configurable: true, value: 400 });
    Object.defineProperty(slider, "clientWidth", { configurable: true, value: 200 });
    act(() => {
      fireEvent.scroll(slider);
    });
    expect(slider).toHaveAttribute("data-overflow-end");
    expect(slider).not.toHaveAttribute("data-overflow-start");

    slider.scrollLeft = 200;
    act(() => {
      fireEvent.scroll(slider);
    });
    expect(slider).toHaveAttribute("data-overflow-start");
    expect(slider).not.toHaveAttribute("data-overflow-end");
  });

  it("drifts the slider on its own and holds still while the pointer is on it", () => {
    const frames: FrameRequestCallback[] = [];
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    try {
      render(
        <AssistantHome
          skills={[skill("alpha"), skill("beta"), skill("gamma"), skill("delta"), skill("epsilon")]}
          onPickSkill={vi.fn()}
        />,
      );
      const slider = screen.getByTestId("assistant-home-chips");
      Object.defineProperty(slider, "scrollWidth", { configurable: true, value: 400 });
      Object.defineProperty(slider, "clientWidth", { configurable: true, value: 200 });
      let rounded = 0;
      Object.defineProperty(slider, "scrollLeft", {
        configurable: true,
        get: () => rounded,
        set: (value: number) => {
          rounded = Math.round(value);
        },
      });
      expect(slider).toHaveAttribute("data-marquee", "running");
      expect(raf).toHaveBeenCalled();

      act(() => frames.at(-1)?.(0));
      for (let step = 1; step <= 6; step++) {
        act(() => frames.at(-1)?.(step * 16));
      }
      expect(slider.scrollLeft).toBeGreaterThan(0);

      cancel.mockClear();
      fireEvent.mouseEnter(slider);
      expect(slider).toHaveAttribute("data-marquee", "paused");
      expect(cancel).toHaveBeenCalled();
      const scheduled = frames.length;
      expect(frames).toHaveLength(scheduled);

      fireEvent.mouseLeave(slider);
      expect(slider).toHaveAttribute("data-marquee", "running");
      expect(frames.length).toBeGreaterThan(scheduled);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("colors cards and slider entries from one rotating palette", () => {
    render(
      <AssistantHome
        skills={[skill("alpha"), skill("beta"), skill("gamma"), skill("delta")]}
        onPickSkill={vi.fn()}
        quickStarts={[{ id: "recompile", label: "Recompile", onSelect: vi.fn() }]}
      />,
    );
    expect(screen.getByTestId("assistant-home-card-alpha").className).toContain("border-amber-500/60");
    expect(screen.getByTestId("assistant-home-card-beta").className).toContain("border-rose-500/60");
    expect(screen.getByTestId("assistant-home-card-delta").className).toContain("border-violet-500/60");
    expect(screen.getByTestId("assistant-home-chip-gamma").className).toContain("border-sky-500/60");
    expect(screen.getByTestId("chat-suggestion").className).toContain("border-emerald-500/60");
    expect(screen.getByTestId("chat-suggestion").className).not.toContain("text-primary");
  });
});

describe("AssistantHome sections", () => {
  const skills = [skill("alpha"), skill("beta"), skill("gamma"), skill("delta"), skill("finish", { phase: "review" })];

  it("draws the mascot, headline and subtitle as the lead, without the shelf", () => {
    render(
      <AssistantHome
        section="lead"
        before={<span data-testid="mascot" />}
        subtitle="Working on the thesis"
        skills={skills}
        onPickSkill={vi.fn()}
      >
        <span data-testid="recent" />
      </AssistantHome>,
    );

    const lead = screen.getByTestId("assistant-home");
    expect(lead).toContainElement(screen.getByTestId("mascot"));
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("What would you like to do today?");
    expect(screen.getByText("Working on the thesis")).toBeInTheDocument();
    expect(screen.queryByTestId("assistant-home-shelf")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByTestId("assistant-home-cards")).toBeNull();
    expect(screen.queryByTestId("recent")).toBeNull();
  });

  it("draws the skill tabs, cards, chips and extras as the shelf, without the headline", () => {
    render(
      <AssistantHome section="shelf" before={<span data-testid="mascot" />} skills={skills} onPickSkill={vi.fn()}>
        <span data-testid="recent" />
      </AssistantHome>,
    );

    const shelf = screen.getByTestId("assistant-home-shelf");
    expect(screen.queryByTestId("assistant-home")).toBeNull();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(screen.queryByTestId("mascot")).toBeNull();
    expect(shelf).toContainElement(screen.getByRole("tablist"));
    expect(shelf).toContainElement(screen.getByTestId("assistant-home-cards"));
    expect(shelf).toContainElement(screen.getByTestId("assistant-home-chips"));
    expect(shelf).toContainElement(screen.getByTestId("recent"));
    expect(shelf).not.toHaveClass("py-6");
  });

  it("draws both halves in one column by default", () => {
    render(
      <AssistantHome before={<span data-testid="mascot" />} skills={skills} onPickSkill={vi.fn()}>
        <span data-testid="recent" />
      </AssistantHome>,
    );

    const home = screen.getByTestId("assistant-home");
    expect(home).toHaveClass("py-6");
    expect(home).toContainElement(screen.getByTestId("mascot"));
    expect(home).toContainElement(screen.getByTestId("assistant-home-cards"));
    expect(home).toContainElement(screen.getByTestId("recent"));
    expect(screen.queryByTestId("assistant-home-shelf")).toBeNull();
  });

  it("shows a skill's description in the app tooltip, and no tooltip that repeats a quick start's label", () => {
    vi.useFakeTimers();
    try {
      render(
        <AssistantHome
          skills={skills}
          onPickSkill={vi.fn()}
          quickStarts={[{ id: "recompile", label: "Recompile", onSelect: vi.fn() }]}
        />,
      );
      expect(screen.getByTestId("assistant-home-card-alpha")).toHaveAttribute("data-tooltip", "What alpha does.");
      expect(screen.getByTestId("chat-suggestion")).not.toHaveAttribute("data-tooltip");
      expect(document.querySelector("[title]")).toBeNull();

      fireEvent.pointerOver(screen.getByTestId("assistant-home-chip-gamma"));
      act(() => vi.advanceTimersByTime(400));
      expect(screen.getByRole("tooltip")).toHaveTextContent("What gamma does.");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("RecentChats", () => {
  it("lists the newest chats with counts and marks a stale one", () => {
    const onOpen = vi.fn();
    const onShowAll = vi.fn();
    render(
      <RecentChats
        entries={mergeHistory([chat("a"), chat("b", { headOid: "older" }), chat("c"), chat("d")], [])}
        currentHead="head"
        onOpen={onOpen}
        onShowAll={onShowAll}
      />,
    );
    expect(screen.getByTestId("recent-chats-count")).toHaveTextContent("4");
    expect(screen.getByTestId("recent-chats-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Chat a")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("recent-chats-toggle"));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Chat a")).toBeInTheDocument();
    expect(screen.queryByText("Chat d")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Older version")).toBeInTheDocument();
    expect(screen.getAllByText("2 messages")).toHaveLength(3);
    expect(screen.getAllByText("2", { selector: "[aria-hidden]" })).toHaveLength(3);

    fireEvent.click(screen.getByText("Chat a"));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: "builtin", chat: expect.objectContaining({ id: "a" }) }));
    fireEvent.click(screen.getByText("Show all history (4)"));
    expect(onShowAll).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByTestId("recent-chats-toggle"));
    expect(screen.getByTestId("recent-chats-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Chat a")).not.toBeInTheDocument();
    expect(screen.getByTestId("recent-chats-count")).toHaveTextContent("4");
  });

  it("renders nothing without chats", () => {
    const { container } = render(
      <RecentChats entries={mergeHistory([], [])} currentHead={null} onOpen={vi.fn()} onShowAll={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("RecentChats tooltips", () => {
  it("shows a row's title, or why it is stale, in the home's one app tooltip", () => {
    vi.useFakeTimers();
    try {
      render(
        <AssistantHome section="shelf" skills={[]} onPickSkill={vi.fn()}>
          <RecentChats
            entries={mergeHistory([chat("a"), chat("b", { headOid: "older" })], [])}
            currentHead="head"
            defaultOpen
            onOpen={vi.fn()}
            onShowAll={vi.fn()}
          />
        </AssistantHome>,
      );

      const stale = screen.getByText("Chat b").closest("button") as HTMLElement;
      expect(stale).toHaveAttribute("data-tooltip", "Started from an older version of the project");
      fireEvent.pointerOver(stale);
      act(() => vi.advanceTimersByTime(400));
      expect(screen.getAllByRole("tooltip")).toHaveLength(1);
      expect(screen.getByRole("tooltip")).toHaveTextContent("Started from an older version of the project");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("RecentChats fallbacks", () => {
  it("calls an untitled chat a new chat in its row and tooltip", () => {
    render(<RecentChats entries={mergeHistory([chat("x", { title: "" })], [])} currentHead="head" onOpen={vi.fn()} onShowAll={vi.fn()} />);

    fireEvent.click(screen.getByTestId("recent-chats-toggle"));

    expect(screen.getByRole("button", { name: /^New chat/u })).toHaveAttribute("data-tooltip", "New chat");
    expect(screen.getByRole("button", { name: /^New chat/u })).not.toHaveAttribute("title");
  });
});
