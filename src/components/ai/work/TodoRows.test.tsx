// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import { TodoRows } from "./TodoRows";

const todos = enAi.chat.todos;

afterEach(() => resetDisplayHomes());

describe("TodoRows", () => {
  it("lists each step with its status in words and a quieter look once done", () => {
    setDisplayHomes(["/Users/ada"]);
    render(
      <TodoRows
        todos={[
          { id: "1", content: "Read /Users/ada/paper/main.tex", status: "completed" },
          { id: "2", content: "Fix the label", status: "in_progress" },
          { id: "3", content: "Compile", status: "pending" },
          { id: "4", content: "Email the group", status: "cancelled" },
        ]}
      />,
    );

    const items = within(screen.getByTestId("todo-rows")).getAllByRole("listitem");
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual([
      todos.ariaLabel.replace("{{status}}", todos.status.completed).replace("{{content}}", "Read ~/paper/main.tex"),
      todos.ariaLabel.replace("{{status}}", todos.status.inProgress).replace("{{content}}", "Fix the label"),
      todos.ariaLabel.replace("{{status}}", todos.status.pending).replace("{{content}}", "Compile"),
      todos.ariaLabel.replace("{{status}}", todos.status.cancelled).replace("{{content}}", "Email the group"),
    ]);
    expect(screen.getByText("Read ~/paper/main.tex")).toHaveClass("text-muted-foreground");
    expect(screen.getByText("Fix the label")).toHaveClass("text-foreground");
    expect(screen.getByText("Email the group")).toHaveClass("line-through");
    expect(items.map((item) => item.querySelector("svg")?.getAttribute("class")?.match(/lucide-([a-z-]+)/)?.[1])).toEqual([
      "circle-check",
      "circle-dot",
      "circle",
      "circle-x",
    ]);
  });

  it("renders nothing without steps", () => {
    const { container } = render(<TodoRows todos={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
