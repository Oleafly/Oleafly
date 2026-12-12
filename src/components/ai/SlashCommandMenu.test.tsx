// @vitest-environment jsdom

import { createRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Circle } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import type { ComposerCommand } from "./composer-command-registry";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { filterSlashCommands, SlashCommandMenu, type SlashCommandMenuHandle } from "./SlashCommandMenu";

function command(id: string, label: string, description: string, action: () => void): ComposerCommand {
  return { id, label, description, icon: Circle, action };
}

const keyEvent = (key: string) => ({ key, preventDefault: () => {} });

describe("SlashCommandMenu", () => {
  it("filters commands by their label and description", () => {
    render(
      <SlashCommandMenu
        commands={[
          command("goal", "Goal", "Set a persistent target", () => {}),
          command("model", "Model", "Choose the model for this chat", () => {}),
          command("plan", "Plan mode", "Turn structured planning on or off", () => {}),
        ]}
        query="choose model"
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByRole("option", { name: /Model/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Goal/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Plan mode/ })).not.toBeInTheDocument();
  });

  it("finds a skill by its id and heads its group once", () => {
    const skillCommand: ComposerCommand = {
      id: "skill:paper-lookup",
      label: "Paper Lookup",
      description: "Search literature APIs.",
      icon: Circle,
      kind: "insert",
      insertText: "/paper-lookup ",
      group: "Skills",
      keywords: "paper-lookup",
      action: () => {},
    };
    render(
      <SlashCommandMenu
        commands={[
          command("model", "Model", "Choose the model for this chat", () => {}),
          skillCommand,
          { ...skillCommand, id: "skill:peer-review", label: "Peer Review", keywords: "peer-review" },
        ]}
        query=""
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getAllByText("Skills")).toHaveLength(1);
    expect(screen.getByRole("option", { name: /Paper Lookup/ })).toBeInTheDocument();
  });

  it("matches a skill typed by id rather than by name", () => {
    const skillCommand: ComposerCommand = {
      id: "skill:paper-lookup",
      label: "Paper Lookup",
      description: "Search literature APIs.",
      icon: Circle,
      kind: "insert",
      insertText: "/paper-lookup ",
      group: "Skills",
      keywords: "paper-lookup",
      action: () => {},
    };
    const selected: ComposerCommand[] = [];
    const ref = createRef<SlashCommandMenuHandle>();
    render(
      <SlashCommandMenu
        ref={ref}
        commands={[command("model", "Model", "Choose a model", () => {}), skillCommand]}
        query="paper-look"
        onSelect={(item) => selected.push(item)}
        onClose={() => {}}
      />,
    );

    expect(screen.queryByRole("option", { name: /Model/ })).not.toBeInTheDocument();
    act(() => ref.current?.handleKeyDown(keyEvent("Enter")));

    expect(selected).toHaveLength(1);
    expect(selected[0]).toMatchObject({ kind: "insert", insertText: "/paper-lookup " });
  });

  it("moves the active command with arrow keys and selects it with Enter", () => {
    const selected: string[] = [];
    const ref = createRef<SlashCommandMenuHandle>();
    render(
      <SlashCommandMenu
        ref={ref}
        commands={[
          command("goal", "Goal", "Set a goal", () => selected.push("goal-action")),
          command("model", "Model", "Choose a model", () => selected.push("model-action")),
        ]}
        query=""
        onSelect={(item) => selected.push(item.id)}
        onClose={() => {}}
      />,
    );

    expect(screen.getByRole("option", { name: /Goal/ })).toHaveAttribute("aria-selected", "true");
    act(() => ref.current?.handleKeyDown(keyEvent("ArrowDown")));
    expect(screen.getByRole("option", { name: /Model/ })).toHaveAttribute("aria-selected", "true");
    act(() => ref.current?.handleKeyDown(keyEvent("Enter")));

    expect(selected).toEqual(["model-action", "model"]);
  });

  it("wraps to the last command with ArrowUp", () => {
    const ref = createRef<SlashCommandMenuHandle>();
    render(
      <SlashCommandMenu
        ref={ref}
        commands={[
          command("goal", "Goal", "Set a goal", () => {}),
          command("model", "Model", "Choose a model", () => {}),
        ]}
        query=""
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    act(() => ref.current?.handleKeyDown(keyEvent("ArrowUp")));

    expect(screen.getByRole("option", { name: /Model/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("lets Enter send the message when no command matches", () => {
    const action = vi.fn();
    const preventDefault = vi.fn();
    const ref = createRef<SlashCommandMenuHandle>();
    render(
      <SlashCommandMenu
        ref={ref}
        commands={[command("goal", "Goal", "Set a goal", action)]}
        query="nothing-matches"
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    expect(ref.current?.handleKeyDown({ key: "Enter", preventDefault })).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  });

  it("renders nothing at all when no command matches", () => {
    const { container } = render(
      <SlashCommandMenu
        commands={[command("goal", "Goal", "Set a goal", () => {})]}
        query="nothing-matches"
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByText("No matching commands")).toBeNull();
  });

  it("leaves the arrow and escape keys to the composer when nothing matches", () => {
    const onClose = vi.fn();
    const ref = createRef<SlashCommandMenuHandle>();
    render(
      <SlashCommandMenu
        ref={ref}
        commands={[command("goal", "Goal", "Set a goal", () => {})]}
        query="nothing-matches"
        onSelect={() => {}}
        onClose={onClose}
      />,
    );

    expect(ref.current?.handleKeyDown(keyEvent("ArrowDown"))).toBe(false);
    expect(ref.current?.handleKeyDown(keyEvent("Escape"))).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows a new search's results from the top of the list", () => {
    const commands = [
      command("goal", "Goal", "Set a persistent target", () => {}),
      command("model", "Model", "Choose the model for this chat", () => {}),
      command("plan", "Plan mode", "Turn structured planning on or off", () => {}),
    ];
    const view = render(
      <SlashCommandMenu commands={commands} query="" onSelect={() => {}} onClose={() => {}} />,
    );
    const list = screen.getByRole("listbox");
    list.scrollTop = 240;

    view.rerender(
      <SlashCommandMenu commands={commands} query="mo" onSelect={() => {}} onClose={() => {}} />,
    );

    expect(screen.getByRole("option", { name: /Model/ })).toBeInTheDocument();
    expect(list.scrollTop).toBe(0);
  });

  it("filters a command list the same way the menu does", () => {
    const commands = [
      command("goal", "Goal", "Set a persistent target", () => {}),
      command("model", "Model", "Choose the model for this chat", () => {}),
    ];

    expect(filterSlashCommands(commands, "")).toHaveLength(2);
    expect(filterSlashCommands(commands, "model").map((item) => item.id)).toEqual(["model"]);
    expect(filterSlashCommands(commands, "nothing-matches")).toEqual([]);
  });

  it("keeps virtual-focus options out of the tab order", () => {
    const ref = createRef<SlashCommandMenuHandle>();
    render(
      <SlashCommandMenu
        ref={ref}
        commands={[
          command("goal", "Goal", "Set a goal", () => {}),
          command("model", "Model", "Choose a model", () => {}),
        ]}
        query=""
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    for (const option of screen.getAllByRole("option")) {
      expect(option).toHaveAttribute("tabindex", "-1");
    }
    act(() => ref.current?.handleKeyDown(keyEvent("ArrowDown")));
    for (const option of screen.getAllByRole("option")) {
      expect(option).toHaveAttribute("tabindex", "-1");
    }
  });

  it.each([
    {
      label: "IME composition",
      event: {
        key: "Enter",
        shiftKey: false,
        nativeEvent: { isComposing: true },
        preventDefault: vi.fn(),
      },
    },
    {
      label: "Shift+Enter",
      event: {
        key: "Enter",
        shiftKey: true,
        nativeEvent: { isComposing: false },
        preventDefault: vi.fn(),
      },
    },
  ])("does not select a command during $label", ({ event }) => {
    const action = vi.fn();
    const ref = createRef<SlashCommandMenuHandle>();
    render(
      <SlashCommandMenu
        ref={ref}
        commands={[command("goal", "Goal", "Set a goal", action)]}
        query=""
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );

    expect(ref.current?.handleKeyDown(event)).toBe(false);
    expect(action).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("closes on Escape and selects a clicked command", () => {
    const events: string[] = [];
    const ref = createRef<SlashCommandMenuHandle>();
    render(
      <SlashCommandMenu
        ref={ref}
        commands={[command("goal", "Goal", "Set a goal", () => events.push("action"))]}
        query=""
        onSelect={(item) => events.push(item.id)}
        onClose={() => events.push("close")}
      />,
    );

    act(() => ref.current?.handleKeyDown(keyEvent("Escape")));
    fireEvent.click(screen.getByRole("option", { name: /Goal/ }));

    expect(events).toEqual(["close", "action", "goal"]);
  });
});

describe("SlashCommandMenu pointer and stray input", () => {
  it("follows the pointer, keeps focus in the composer, and leaves other keys alone", () => {
    const ref = createRef<SlashCommandMenuHandle>();
    const onSelect = vi.fn();
    render(
      <SlashCommandMenu
        ref={ref}
        commands={[command("goal", "Goal", "Set a goal", () => {}), command("model", "Model", "Choose a model", () => {})]}
        query=""
        onSelect={onSelect}
        onClose={() => {}}
      />,
    );
    const model = screen.getByRole("option", { name: /Model/ });

    fireEvent.mouseEnter(model);
    expect(model).toHaveAttribute("aria-selected", "true");
    expect(fireEvent.mouseDown(model)).toBe(false);
    let handled = true;
    act(() => {
      handled = ref.current?.handleKeyDown(keyEvent("x")) ?? true;
    });
    expect(handled).toBe(false);
    act(() => void ref.current?.handleKeyDown(keyEvent("Enter")));

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "model" }));
  });
});


function skill(id: string, label: string, description: string): ComposerCommand {
  return {
    id: `skill:${id}`,
    label,
    description,
    icon: Circle,
    kind: "insert",
    insertText: `/${id} `,
    group: "Skills",
    keywords: id,
    action: () => {},
  };
}

const SKILLS = [
  skill("peer-review", "Peer Review", "Review a manuscript like a referee."),
  skill("lit-sweep", "Literature sweep", "Find related work for a section."),
  skill("review-reply", "Reply to reviewers", "Draft a response letter."),
  skill("proof", "Proofread", "Check spelling in the review draft."),
];

describe("SlashCommandMenu in skills mode", () => {
  it("names the list Skills, drops the group heading and gives its options their own ids", () => {
    render(<SlashCommandMenu mode="skills" commands={SKILLS} query="" onSelect={() => {}} onClose={() => {}} />);

    const list = screen.getByRole("listbox", { name: enAi.commands.groups.skills });
    expect(list).toHaveAttribute("id", "ai-skill-menu");
    expect(screen.queryByText("Skills")).toBeNull();
    expect(screen.getByRole("option", { name: /Peer Review/ })).toHaveAttribute("id", "ai-skill-skill:peer-review");
  });

  it("ranks an exact name, then a prefix, a word start, a substring and a fuzzy match, then the description", () => {
    const ranked = [
      skill("a", "views", "x"),
      skill("b", "Review", "x"),
      skill("c", "Peer review", "x"),
      skill("d", "Preview", "x"),
      skill("e", "Re-vi-ew", "x"),
      skill("f", "Notes", "Has a review step"),
      skill("g", "Other", "Nothing here"),
      skill("h", "Reviewer", "x"),
    ];
    render(<SlashCommandMenu mode="skills" commands={ranked} query="review" onSelect={() => {}} onClose={() => {}} />);

    expect(screen.getAllByRole("option").map((option) => option.id)).toEqual([
      "ai-skill-skill:b",
      "ai-skill-skill:h",
      "ai-skill-skill:c",
      "ai-skill-skill:d",
      "ai-skill-skill:e",
      "ai-skill-skill:f",
    ]);
  });

  it("finds a skill by its id", () => {
    const ref = createRef<SlashCommandMenuHandle>();
    const selected: ComposerCommand[] = [];
    render(
      <SlashCommandMenu
        ref={ref}
        mode="skills"
        commands={SKILLS}
        query="lit-sw"
        onSelect={(item) => selected.push(item)}
        onClose={() => {}}
      />,
    );

    act(() => ref.current?.handleKeyDown(keyEvent("Enter")));
    expect(selected.map((item) => item.id)).toEqual(["skill:lit-sweep"]);
  });

  it("says when no skill matches and closes that line on Escape, leaving Enter to the composer", () => {
    const ref = createRef<SlashCommandMenuHandle>();
    const onClose = vi.fn();
    render(
      <SlashCommandMenu ref={ref} mode="skills" commands={SKILLS} query="zzzz" onSelect={() => {}} onClose={onClose} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(enAi.composer.noSkills);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(ref.current?.handleKeyDown(keyEvent("Enter"))).toBe(false);
    expect(ref.current?.handleKeyDown(keyEvent("Escape"))).toBe(true);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
