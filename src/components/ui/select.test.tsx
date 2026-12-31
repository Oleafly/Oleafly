// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { confirmWord } from "@/lib/test-utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
});

const FRUITS = ["Apple", "Banana", "Cherry"];
const LABEL = "Fruit";

function Fruits({ onEnter, onQuery }: Readonly<{ onEnter: () => void; onQuery: (query: string) => void }>) {
  const [query, setQuery] = useState("");
  const change = (next: string) => {
    onQuery(next);
    setQuery(next);
  };
  return (
    <Select defaultValue="Apple">
      <SelectTrigger aria-label={LABEL}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent search={{ value: query, onChange: change, label: "Search fruit", onEnter }}>
        {FRUITS.filter((fruit) => fruit.toLowerCase().includes(query.toLowerCase())).map((fruit) => (
          <SelectItem key={fruit} value={fruit}>
            {fruit}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

async function open() {
  const trigger = screen.getByRole("combobox", { name: LABEL });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.findByRole("listbox");
}

describe("Select", () => {
  it("marks the chosen item with a dot instead of a check when asked", async () => {
    render(
      <Select value="b" onValueChange={vi.fn()}>
        <SelectTrigger aria-label={LABEL}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {["a", "b"].map((value) => (
            <SelectItem key={value} indicator="dot" value={value}>
              {value.toUpperCase()}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>,
    );
    const list = await open();
    const chosen = list.querySelector("[role='option'][data-state='checked']");
    expect(chosen?.querySelector("svg.lucide-circle")).not.toBeNull();
    expect(chosen).toHaveClass("pl-8");
  });

  it("opens above every dialog layer", async () => {
    render(<Fruits onEnter={vi.fn()} onQuery={vi.fn()} />);
    expect(await open()).toHaveClass("z-[130]");
  });

  it("sends letters typed on the list to the search field, and Backspace too", async () => {
    const onQuery = vi.fn();
    render(<Fruits onEnter={vi.fn()} onQuery={onQuery} />);
    const list = await open();
    fireEvent.keyDown(list, { key: "b" });
    expect(onQuery).toHaveBeenLastCalledWith("b");
    expect(screen.getByRole("searchbox")).toHaveFocus();
    fireEvent.keyDown(list, { key: "a" });
    expect(onQuery).toHaveBeenLastCalledWith("ba");
    fireEvent.keyDown(list, { key: "Backspace" });
    expect(onQuery).toHaveBeenLastCalledWith("b");
    onQuery.mockClear();
    fireEvent.keyDown(list, { key: "Shift" });
    fireEvent.keyDown(list, { key: "a", metaKey: true });
    expect(onQuery).not.toHaveBeenCalled();
  });

  it("keeps typing in the field, picks on Enter and clears the query on Escape", async () => {
    const onEnter = vi.fn();
    const onQuery = vi.fn();
    render(<Fruits onEnter={onEnter} onQuery={onQuery} />);
    await open();
    const field = screen.getByRole("searchbox");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "ch" } });
    expect(onQuery).toHaveBeenLastCalledWith("ch");
    for (const key of ["c", "Backspace", " ", "ArrowLeft"]) fireEvent.keyDown(field, { key });
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Cherry"]);
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "Tab" });
    confirmWord(field);
    expect(onEnter).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onEnter).toHaveBeenCalledOnce();
    fireEvent.pointerMove(screen.getByRole("listbox"));
    fireEvent.focus(screen.getByRole("option", { name: "Cherry" }));
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
    expect(onQuery).toHaveBeenLastCalledWith("");
  });

  it.each([
    ["a letter", { key: "c" }],
    ["a word of an input method", { key: "Process", keyCode: 229 }],
  ])("brings focus back to the field when the list takes it while %s is typed", async (_, press) => {
    render(<Fruits onEnter={vi.fn()} onQuery={vi.fn()} />);
    const list = await open();
    const field = screen.getByRole("searchbox");
    const option = screen.getByRole("option", { name: "Cherry" });
    act(() => field.focus());
    fireEvent.pointerMove(list);
    act(() => option.focus());
    expect(option).toHaveFocus();
    act(() => field.focus());
    fireEvent.pointerMove(list);
    fireEvent.keyDown(field, press);
    act(() => option.focus());
    expect(field).toHaveFocus();
  });
});
