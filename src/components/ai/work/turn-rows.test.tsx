// @vitest-environment jsdom

import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import enWorklog from "@/i18n/locales/en/worklog.json" with { type: "json" };
import { clearExpansionState } from "@/components/ai/activity/expansion-state";
import type { AgentTodo } from "@/store/agent-todos";
import type { ChatMessage, ToolEntry } from "@/store/chats";
import { scopedExpansionKey, stretchItemNode, workRowItems, type WorkRowContext } from "./turn-rows";
import { planWorkRows, type WorkPlanInput } from "./work-groups";

afterEach(clearExpansionState);

const png = "data:image/png;base64,iVBORw0KGgo=";

function read(id: string, path: string, extra: Partial<ToolEntry> = {}): ToolEntry {
  return { id, name: "read_file", status: "done", input: JSON.stringify({ path }), output: "contents", ...extra };
}

function message(toolCalls: ToolEntry[], extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id: "m1", role: "assistant", content: "", toolCalls, ...extra };
}

function showRows(
  msg: ChatMessage,
  input: Partial<Omit<WorkPlanInput, "msg">> = {},
  context: Partial<Omit<WorkRowContext, "renderItem">> = {},
) {
  const live = input.live ?? false;
  const scope = context.expansionScope;
  const plans = planWorkRows({ msg, live, activity: undefined, approvalWaiting: false, hasTodos: false, ...input });
  const items = workRowItems(plans, {
    working: live,
    ...context,
    renderItem: (item) => stretchItemNode(item, { working: live, expansionScope: scope }),
  });
  const view = render(
    <div>
      {items.map((item) => (
        <div key={item.key} data-row={item.key} data-kept={item.kept ? "true" : "false"}>
          {item.node}
        </div>
      ))}
    </div>,
  );
  return { items, view };
}

describe("scopedExpansionKey", () => {
  it("keys a row inside its conversation, and leaves an unscoped row unkeyed", () => {
    expect(scopedExpansionKey("chat:1", "tool:a")).toBe("chat:1:tool:a");
    expect(scopedExpansionKey(undefined, "tool:a")).toBeUndefined();
    expect(scopedExpansionKey("", "tool:a")).toBeUndefined();
  });
});

describe("workRowItems", () => {
  it("draws a settled stretch as a group that opens to its tools and thoughts", () => {
    const msg = message([read("t1", "a.tex"), read("t2", "b.tex")], {
      reasoningBlocks: [{ text: "Check the intro", ms: 400, beforeTool: 1 }],
    });
    const { view } = showRows(msg);
    const group = screen.getByTestId("exploration-group");
    expect(view.container.querySelector("[data-tool-name]")).toBeNull();

    fireEvent.click(within(group).getAllByRole("button")[0]);

    expect(group.querySelectorAll('[data-tool-name="read_file"]')).toHaveLength(2);
    expect(group.querySelector("[data-reasoning-block]")).toHaveTextContent("Check the intro");
  });

  it("draws a lone thought, commentary and a resolved approval as rows of their own", () => {
    const declined: ToolEntry = { id: "approval:p1", name: "Allow edits", kind: "approval", status: "done", approvalOutcome: "declined" };
    const msg = message([read("t1", "a.tex"), declined], {
      reasoningBlocks: [{ id: "r1", text: "Plan the edit", ms: 100, beforeTool: 0 }],
      interimText: [{ id: "i1", text: "Now the bibliography.", beforeTool: 0 }],
    });
    const { view } = showRows(msg);

    expect(view.container.querySelector('[data-row="reasoning:r1"] [data-reasoning-block]')).toHaveTextContent("Plan the edit");
    expect(view.container.querySelector('[data-row="interim:i1"] [data-interim-text]')).toHaveTextContent("Now the bibliography.");
    expect(screen.getByTestId("approval-resolved")).toHaveTextContent(
      `${enWorklog.approval.resolved}${enWorklog.approval.outcome.declined}`,
    );
  });

  it("draws a compaction notice, a spawned agent's card and the last picture of a settled turn", () => {
    const compaction: ToolEntry = { id: "c1", name: "compact", kind: "compaction", status: "done", output: "Earlier turns" };
    const spawn: ToolEntry = {
      id: "s1",
      name: "spawn_agent",
      status: "done",
      input: JSON.stringify({ task_name: "review" }),
      output: JSON.stringify({ id: "agent-1", status: "running" }),
    };
    const picture: ToolEntry = { id: "f1", name: "preview_figure", status: "done", image: png };
    const msg = message([compaction, spawn, picture], { subagents: [{ id: "agent-1", label: "Reviewer", state: "done" }] });
    const { view } = showRows(msg);

    expect(screen.getByTestId("compaction-row")).toHaveTextContent(enWorklog.compaction.done);
    expect(view.container.querySelector('[data-row="notice:c1"]')).toHaveAttribute("data-kept", "true");
    expect(screen.getByTestId("subagent-card")).toHaveTextContent("Reviewer");
    expect(view.container.querySelector('[data-row="picture:f1"] [data-testid="tool-picture"]')).not.toBeNull();
  });

  it("lists the todos only while there are some", () => {
    const todos: AgentTodo[] = [{ id: "a", content: "Read the intro", status: "in_progress" }];
    const { view } = showRows(message([]), { hasTodos: true }, { todos });
    expect(screen.getByTestId("todo-rows")).toHaveTextContent("Read the intro");
    view.unmount();

    const empty = showRows(message([]), { hasTodos: true }, { todos: [] });
    expect(empty.items.map((item) => item.key)).toEqual(["todos"]);
    expect(empty.view.container.querySelector('[data-row="todos"]')).toBeEmptyDOMElement();
    empty.view.unmount();

    const none = showRows(message([]), { hasTodos: true });
    expect(none.view.container.querySelector('[data-row="todos"]')).toBeEmptyDOMElement();
  });

  it("draws the live row of a running stretch and the thinking row of a turn with nothing else to show", () => {
    const running = showRows(message([read("t1", "a.tex", { status: "running" })]), { live: true, activity: "Thinking" });
    expect(screen.getByTestId("live-tool-row")).toBeInTheDocument();
    running.view.unmount();

    showRows(message([]), { live: true, activity: "Retrying (2/3)" });
    expect(screen.getByTestId("thinking-row")).toHaveTextContent("Retrying (2/3)");
  });

  it("keeps a row open across redraws of the same conversation", () => {
    const msg = message([read("t1", "a.tex"), read("t2", "b.tex")]);
    const first = showRows(msg, {}, { expansionScope: "chat:1" });
    fireEvent.click(within(screen.getByTestId("exploration-group")).getAllByRole("button")[0]);
    first.view.unmount();

    const again = showRows(msg, {}, { expansionScope: "chat:1" });
    expect(again.view.container.querySelectorAll("[data-tool-name]")).toHaveLength(2);
    again.view.unmount();

    const unscoped = showRows(msg);
    expect(unscoped.view.container.querySelector("[data-tool-name]")).toBeNull();
  });
});
