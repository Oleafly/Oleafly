// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Bold, Italic, Type } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Popover } from "./popover";
import { TooltipIconButton } from "./tooltip-icon-button";
import {
  CONTROL_GAP,
  ICON_BUTTON_WIDTH,
  MORE_BUTTON_WIDTH,
  type ToolbarControl,
  ToolbarDropdown,
  ToolbarMenuButton,
  ToolbarMenuItem,
  ToolbarOverflow,
  toolbarPicker,
} from "./toolbar-overflow";

const MORE = "More options";
const HEADING = "Heading";
const HEADING_LEVEL = "Heading level";
const BOLD = "Bold";
const ITALIC = "Italic";

function control(id: string, label: string, onSelect: () => void): ToolbarControl {
  return {
    id,
    width: ICON_BUTTON_WIDTH,
    render: () => <button type="button">{label}</button>,
    renderMenu: () => <ToolbarMenuItem key={id} icon={id === "bold" ? Bold : Italic} label={label} onSelect={onSelect} />,
  };
}

describe("ToolbarOverflow", () => {
  it("moves controls that do not fit into one More menu that closes after a pick", () => {
    const bold = vi.fn();
    render(<ToolbarOverflow label={MORE} controls={[control("bold", "Bold", bold), control("italic", "Italic", vi.fn())]} />);
    expect(screen.queryByRole("button", { name: "Bold" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: MORE }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Bold" }));
    expect(bold).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("puts the More button before the shown controls when asked to lead with it", () => {
    const { container } = render(
      <ToolbarOverflow
        moreFirst
        showAllUntilMeasured
        label={MORE}
        menuTail={<ToolbarMenuItem icon={Type} label={HEADING} onSelect={vi.fn()} />}
        controls={[control("bold", BOLD, vi.fn())]}
      />,
    );
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons[0]).toHaveAccessibleName(MORE);
    expect(buttons.at(-1)).toHaveTextContent(BOLD);
  });

  it("greys out a disabled menu item and ignores picking it", () => {
    const bold = vi.fn();
    const italic = vi.fn();
    const items: ToolbarControl = {
      id: "items",
      width: ICON_BUTTON_WIDTH,
      render: () => null,
      renderMenu: () => (
        <>
          <ToolbarMenuItem icon={Bold} label={BOLD} disabled onSelect={bold} />
          <ToolbarMenuItem icon={Italic} label={ITALIC} checked={false} disabled onSelect={italic} />
        </>
      ),
    };
    render(<ToolbarOverflow label={MORE} controls={[items]} />);
    fireEvent.click(screen.getByRole("button", { name: MORE }));
    const plain = screen.getByRole("menuitem", { name: BOLD });
    const check = screen.getByRole("menuitemcheckbox", { name: ITALIC });
    expect(plain).toHaveAttribute("aria-disabled", "true");
    expect(check).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(plain);
    fireEvent.click(check);
    expect(bold).not.toHaveBeenCalled();
    expect(italic).not.toHaveBeenCalled();
  });

  it("opens a dropdown's items as a submenu", () => {
    const pick = vi.fn();
    const heading: ToolbarControl = {
      id: "heading",
      width: ICON_BUTTON_WIDTH,
      render: () => null,
      renderMenu: () => (
        <ToolbarDropdown
          key="heading"
          variant="menu"
          icon={Type}
          label={HEADING}
          ariaLabel={HEADING_LEVEL}
          items={[{ key: "h1", content: "Title", onSelect: pick }]}
        />
      ),
    };
    render(<ToolbarOverflow label={MORE} controls={[heading]} />);
    fireEvent.click(screen.getByRole("button", { name: MORE }));
    fireEvent.click(screen.getByRole("menuitem", { name: HEADING_LEVEL }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Title" }));
    expect(pick).toHaveBeenCalledOnce();
  });

  function levels(pick: (key: string) => void) {
    return [
      { key: "h1", content: "Title", checked: false },
      { key: "h2", content: "Section", checked: true },
      { key: "h3", content: "Subsection", checked: false },
    ].map((level) => ({ ...level, onSelect: () => pick(level.key) }));
  }

  function checkedRows(): [string, string | null, boolean][] {
    return screen
      .getAllByRole("menuitemcheckbox")
      .map((row) => [row.textContent ?? "", row.getAttribute("aria-checked"), row.querySelector('[data-slot="check-badge"]') !== null]);
  }

  it("checks the current choice in the bar dropdown, draws its trigger like its neighbours, and picks from it", () => {
    const pick = vi.fn();
    render(<ToolbarDropdown variant="bar" icon={Type} label={HEADING} ariaLabel={HEADING_LEVEL} items={levels(pick)} active />);
    const trigger = screen.getByRole("button", { name: HEADING_LEVEL });
    for (const name of ["h-7", "rounded", "px-1.5", "gap-0.5", "bg-primary/10"]) expect(trigger.className.split(/\s+/u)).toContain(name);
    fireEvent.click(trigger);
    expect(checkedRows()).toEqual([
      ["Title", "false", false],
      ["Section", "true", true],
      ["Subsection", "false", false],
    ]);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Subsection" }));
    expect(pick).toHaveBeenCalledWith("h3");
  });

  it("checks the current choice in the dropdown's More submenu too", () => {
    const pick = vi.fn();
    const heading: ToolbarControl = {
      id: "heading",
      width: ICON_BUTTON_WIDTH,
      active: true,
      render: () => null,
      renderMenu: () => <ToolbarDropdown key="heading" variant="menu" icon={Type} label={HEADING} ariaLabel={HEADING_LEVEL} items={levels(pick)} active />,
    };
    render(<ToolbarOverflow label={MORE} controls={[heading]} />);
    fireEvent.click(screen.getByRole("button", { name: MORE }));
    fireEvent.click(screen.getByRole("menuitem", { name: HEADING_LEVEL }));
    expect(checkedRows()).toEqual([
      ["Title", "false", false],
      ["Section", "true", true],
      ["Subsection", "false", false],
    ]);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Title" }));
    expect(pick).toHaveBeenCalledWith("h1");
  });

  it("hosts a popover picker as a menu row that opens it from the keyboard and keeps the menu open", () => {
    const picker = toolbarPicker("table", ICON_BUTTON_WIDTH, (menuRow) => (
      <Popover ariaLabel="Insert table" trigger={menuRow ? "Table" : "T"}>
        <p>{"Grid"}</p>
      </Popover>
    ));
    render(<ToolbarOverflow label={MORE} controls={[picker]} />);
    fireEvent.click(screen.getByRole("button", { name: MORE }));

    const row = screen.getByRole("menuitem", { name: "Table" });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(screen.getByText("Grid")).toBeInTheDocument();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });
});

describe("focus after a ToolbarMenuButton closes", () => {
  const frames: FrameRequestCallback[] = [];
  const nextFrame = () => {
    for (const frame of frames.splice(0)) frame(0);
  };
  const timers = () => new Promise((resolve) => setTimeout(resolve, 0));

  afterEach(() => {
    frames.length = 0;
    vi.unstubAllGlobals();
    for (const editor of document.querySelectorAll("textarea")) editor.remove();
  });

  function setup(pick: (editor: HTMLElement) => void) {
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    const editor = document.createElement("textarea");
    document.body.append(editor);
    render(
      <ToolbarMenuButton label={HEADING_LEVEL} icon={<Type aria-hidden className="size-4" />}>
        <ToolbarMenuItem icon={Bold} label={BOLD} onSelect={() => pick(editor)} />
      </ToolbarMenuButton>,
    );
    fireEvent.click(screen.getByRole("button", { name: HEADING_LEVEL }));
    return { editor, trigger: screen.getByRole("button", { name: HEADING_LEVEL }) };
  }

  it("leaves focus in the editor a pick focuses one frame late, as Tiptap does in Chromium", async () => {
    const { editor } = setup((target) => requestAnimationFrame(() => target.focus()));
    fireEvent.click(screen.getByRole("menuitem", { name: BOLD }));
    nextFrame();
    await timers();
    nextFrame();
    expect(document.activeElement).toBe(editor);
  });

  it("leaves focus in the editor when the late focus lands after the menu has let go", async () => {
    const { editor } = setup((target) => requestAnimationFrame(() => target.focus()));
    fireEvent.click(screen.getByRole("menuitem", { name: BOLD }));
    await timers();
    nextFrame();
    expect(document.activeElement).toBe(editor);
  });

  it("returns focus to the bar button after a pick that focuses nothing, and after Escape", async () => {
    const { trigger } = setup(() => {});
    fireEvent.click(screen.getByRole("menuitem", { name: BOLD }));
    await timers();
    nextFrame();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await timers();
    nextFrame();
    expect(document.activeElement).toBe(trigger);
  });
});

describe("ToolbarOverflow layout", () => {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");

  function measure(bar: number) {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset.testid === "bar" ? bar : 0;
      },
    });
  }

  afterEach(() => {
    if (original) Object.defineProperty(HTMLElement.prototype, "clientWidth", original);
    else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  });

  function button(id: string, foldOrder?: number): ToolbarControl {
    return {
      id,
      width: ICON_BUTTON_WIDTH,
      foldOrder,
      render: () => (
        <TooltipIconButton label={id} onClick={() => {}}>
          <Bold aria-hidden />
        </TooltipIconButton>
      ),
      renderMenu: () => <ToolbarMenuItem key={id} icon={Bold} label={id} onSelect={() => {}} />,
    };
  }

  const ROW = [button("a", 3), button("b", 2), button("c"), button("d"), button("e", 1)];
  const children = () => [...(screen.getByTestId("bar").children as HTMLCollectionOf<HTMLElement>)];
  const names = () =>
    children().map((child) => child.querySelector("button")?.getAttribute("aria-label") ?? child.dataset.testid);
  const room = (count: number) => count * ICON_BUTTON_WIDTH + count * CONTROL_GAP + MORE_BUTTON_WIDTH;

  it("folds the controls with the lowest fold order first and keeps the rest in display order", () => {
    measure(room(3));
    render(<ToolbarOverflow label={MORE} controls={ROW} data-testid="bar" />);

    expect(names()).toEqual(["a", "c", "d", MORE]);
    fireEvent.click(screen.getByRole("button", { name: MORE }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["b", "e"]);
  });

  it("folds from the end when no control has a fold order", () => {
    measure(room(3));
    render(<ToolbarOverflow label={MORE} controls={ROW.map((control) => ({ ...control, foldOrder: undefined }))} data-testid="bar" />);

    expect(names()).toEqual(["a", "b", "c", MORE]);
  });

  it("opens More above the row when asked", () => {
    measure(room(1));
    render(<ToolbarOverflow label={MORE} controls={ROW} side="top" data-testid="bar" />);

    fireEvent.click(screen.getByRole("button", { name: MORE }));
    expect(screen.getByRole("menu")).toHaveAttribute("data-side", "top");
  });

  it("opens More below the row by default", () => {
    measure(room(1));
    render(<ToolbarOverflow label={MORE} controls={ROW} data-testid="bar" />);

    fireEvent.click(screen.getByRole("button", { name: MORE }));
    expect(screen.getByRole("menu")).toHaveAttribute("data-side", "bottom");
  });
});

describe("a menu item that waits for something", () => {
  const WAIT = "wait-reason";
  const REASON = "Wait for the agent to finish";

  function setup(checked?: boolean) {
    const revert = vi.fn();
    const items: ToolbarControl = {
      id: "revert",
      width: ICON_BUTTON_WIDTH,
      render: () => null,
      renderMenu: () => <ToolbarMenuItem icon={Bold} label={BOLD} checked={checked} waiting describedBy={WAIT} onSelect={revert} />,
    };
    render(
      <>
        <span id={WAIT}>{REASON}</span>
        <ToolbarOverflow label={MORE} controls={[items]} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: MORE }));
    return revert;
  }

  it("stays focusable, says it is unavailable and why, and keeps the menu open without running", () => {
    const revert = setup();
    const item = screen.getByRole("menuitem", { name: BOLD });

    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).not.toHaveAttribute("data-disabled");
    expect(item).toHaveAccessibleDescription(REASON);
    item.focus();
    expect(document.activeElement).toBe(item);
    fireEvent.click(item);
    fireEvent.keyDown(item, { key: "Enter" });
    expect(revert).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("does the same for a check item", () => {
    const revert = setup(false);
    const item = screen.getByRole("menuitemcheckbox", { name: BOLD });

    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).not.toHaveAttribute("data-disabled");
    fireEvent.click(item);
    expect(revert).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("shows the reason in a tooltip to someone pointing at it", () => {
    vi.useFakeTimers();
    try {
      setup();
      fireEvent.mouseEnter(screen.getByRole("menuitem", { name: BOLD }).parentElement as HTMLElement);
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(screen.getByRole("tooltip")).toHaveTextContent(REASON);
      expect(screen.getByRole("menuitem", { name: BOLD }).parentElement).toHaveClass("block");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the reason once while its tooltip shows", () => {
    vi.useFakeTimers();
    try {
      setup();
      const item = screen.getByRole("menuitem", { name: BOLD });
      fireEvent.mouseEnter(item.parentElement as HTMLElement);
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(screen.getByRole("tooltip")).toHaveTextContent(REASON);
      expect(item).toHaveAttribute("aria-describedby", WAIT);
      expect(item).toHaveAccessibleDescription(REASON);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the same item, with focus on it, when it stops waiting, and then runs", () => {
    const pick = vi.fn();
    function Row({ waiting }: Readonly<{ waiting: boolean }>) {
      const items: ToolbarControl = {
        id: "revert",
        width: ICON_BUTTON_WIDTH,
        render: () => null,
        renderMenu: () => (
          <ToolbarMenuItem
            icon={Bold}
            label={BOLD}
            waiting={waiting}
            describedBy={waiting ? WAIT : undefined}
            onSelect={pick}
          />
        ),
      };
      return (
        <>
          {waiting && <span id={WAIT}>{REASON}</span>}
          <ToolbarOverflow label={MORE} controls={[items]} />
        </>
      );
    }
    const { rerender } = render(<Row waiting />);
    fireEvent.click(screen.getByRole("button", { name: MORE }));
    const item = screen.getByRole("menuitem", { name: BOLD });
    item.focus();

    rerender(<Row waiting={false} />);

    expect(screen.getByRole("menuitem", { name: BOLD })).toBe(item);
    expect(document.activeElement).toBe(item);
    expect(item).not.toHaveAttribute("aria-disabled");
    expect(item).not.toHaveAttribute("aria-describedby");
    fireEvent.click(item);
    expect(pick).toHaveBeenCalledOnce();
  });

  it("draws a plain item when it never waits", () => {
    const plain: ToolbarControl = {
      id: "bold",
      width: ICON_BUTTON_WIDTH,
      render: () => null,
      renderMenu: () => <ToolbarMenuItem icon={Bold} label={BOLD} onSelect={() => {}} />,
    };
    render(<ToolbarOverflow label={MORE} controls={[plain]} />);
    fireEvent.click(screen.getByRole("button", { name: MORE }));
    expect(screen.getByRole("menuitem", { name: BOLD }).parentElement).toHaveAttribute("role", "menu");
  });
});
