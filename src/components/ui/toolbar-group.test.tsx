// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { render, screen } from "@testing-library/react";
import { Bold } from "lucide-react";
import { compile } from "tailwindcss";
import { afterEach, describe, expect, it } from "vitest";
import { GROUP_BUTTON, GROUP_BUTTON_WIDTH, GROUP_METRICS, ToolbarGroup } from "./toolbar-group";
import { type ToolbarControl, ToolbarMenuItem } from "./toolbar-overflow";
import { TooltipIconButton } from "./tooltip-icon-button";

const MORE = "More options";
const LEAD_WIDTH = 24;
const LABEL_WIDTH = 60;
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");

function measure(bar: number) {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      if (this.dataset.testid === "bar") return bar;
      return this.querySelector(":scope > [data-testid='lead']") ? LEAD_WIDTH : 0;
    },
  });
}

afterEach(() => {
  if (original) Object.defineProperty(HTMLElement.prototype, "clientWidth", original);
  else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  for (const style of document.head.querySelectorAll("style[data-tailwind]")) style.remove();
});

function iconButton(label: string) {
  return (
    <TooltipIconButton label={label} onClick={() => {}} className={GROUP_BUTTON}>
      <Bold aria-hidden />
    </TooltipIconButton>
  );
}

function button(id: string, foldOrder?: number): ToolbarControl {
  return {
    id,
    width: GROUP_BUTTON_WIDTH,
    foldOrder,
    render: () => iconButton(id),
    renderMenu: () => <ToolbarMenuItem key={id} icon={Bold} label={id} onSelect={() => {}} />,
  };
}

function labelled(id: string): ToolbarControl {
  return {
    ...button(id),
    width: LABEL_WIDTH,
    render: () => iconButton(`${id} with its label`),
    collapsed: { width: GROUP_BUTTON_WIDTH, render: () => iconButton(id) },
  };
}

const ROW = [button("a", 3), button("b", 2), button("c"), button("d"), button("e", 1)];
const shown = () => screen.getAllByRole("button").map((item) => item.getAttribute("aria-label"));
const room = (count: number) =>
  GROUP_METRICS.frame + count * GROUP_BUTTON_WIDTH + count * GROUP_METRICS.gap + GROUP_METRICS.more;
const whole = GROUP_METRICS.frame + ROW.length * GROUP_BUTTON_WIDTH + (ROW.length - 1) * GROUP_METRICS.gap;
const classes = (element: Element | null | undefined) => element?.className.split(/\s+/u) ?? [];

interface Engine {
  readonly clip: boolean;
}

const CLIP: Engine = { clip: true };
const SAFARI_15: Engine = { clip: false };

function engineRules(sheet: CSSStyleSheet, engine: Engine): CSSRule[] {
  return [...sheet.cssRules].flatMap((rule) => {
    if (!(rule instanceof CSSSupportsRule)) return [rule];
    return engine.clip || !rule.conditionText.includes("overflow:clip") ? [...rule.cssRules] : [];
  });
}

function engineText(rule: CSSRule, engine: Engine): string {
  const longhands = rule.cssText.replaceAll(/\boverflow: (\w+);/gu, "overflow-x: $1; overflow-y: $1;");
  return engine.clip ? longhands : longhands.replaceAll(/overflow-[xy]: clip;/gu, "");
}

async function tailwind(element: Element, engine: Engine = CLIP) {
  const theme = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/theme.css"), "utf8");
  const compiler = await compile(`${theme}\n@tailwind utilities;`);
  const style = document.createElement("style");
  style.dataset.tailwind = "";
  style.textContent = compiler.build(classes(element));
  document.head.append(style);
  style.textContent = engineRules(style.sheet as CSSStyleSheet, engine)
    .map((rule) => engineText(rule, engine))
    .join("\n");
}

function overflow(element: Element) {
  const style = getComputedStyle(element);
  return { x: style.overflowX, y: style.overflowY };
}

function pixels(element: Element, property: string): number {
  const style = getComputedStyle(element);
  const value = style
    .getPropertyValue(property)
    .replace(/var\((--[\w-]+)\)/gu, (_match, name: string) => style.getPropertyValue(name).trim());
  const length = /^(?:calc\()?(-?[\d.]+)(px|rem)(?: \* (-?[\d.]+))?\)?$/u.exec(value.trim());
  if (!length) throw new Error(`${property} is ${value}`);
  return Number(length[1]) * (length[2] === "rem" ? 16 : 1) * Number(length[3] ?? 1);
}

describe("ToolbarGroup", () => {
  it("draws one bordered row with a thin rule between buttons and a compact More button, at the group's radius", () => {
    measure(room(2));
    const { container } = render(<ToolbarGroup label={MORE} controls={ROW} data-testid="bar" />);

    const frame = screen.getByRole("button", { name: "c" }).closest(".border");
    expect(classes(frame)).toEqual(expect.arrayContaining(["rounded-sm", "border", "border-border/80", "bg-background", "shadow-xs"]));
    expect(classes(frame)).not.toContain("rounded-md");
    expect(frame?.querySelectorAll(":scope > span.w-px")).toHaveLength(2);
    const more = screen.getByRole("button", { name: MORE });
    expect(frame?.contains(more)).toBe(true);
    for (const name of ["size-5.5", "rounded-sm"]) expect(classes(more)).toContain(name);
    expect(classes(more)).not.toContain("h-7");
    for (const name of ["size-5.5", "rounded-sm"]) expect(classes(screen.getByRole("button", { name: "c" }))).toContain(name);
    expect(classes(screen.getByRole("button", { name: "c" }))).not.toContain("rounded-md");
    expect(container.querySelector("[data-testid='bar']")?.className).not.toContain("justify-end");
  });

  it("shows every button with no More while the whole row fits", () => {
    measure(whole);
    render(<ToolbarGroup label={MORE} controls={ROW} data-testid="bar" />);

    expect(shown()).toEqual(["a", "b", "c", "d", "e"]);
    expect(document.querySelectorAll("[data-testid='bar'] span.w-px")).toHaveLength(4);
  });

  it("draws a control's collapsed form when the fit collapses labels, and its full form when there is room", () => {
    const row = [labelled("a"), button("b"), button("c"), button("d"), button("e")];
    const rest = (row.length - 1) * (GROUP_BUTTON_WIDTH + GROUP_METRICS.gap);
    measure(GROUP_METRICS.frame + GROUP_BUTTON_WIDTH + rest);
    const { unmount } = render(<ToolbarGroup label={MORE} controls={row} data-testid="bar" />);

    expect(shown()).toEqual(["a", "b", "c", "d", "e"]);
    unmount();

    measure(GROUP_METRICS.frame + LABEL_WIDTH + rest);
    render(<ToolbarGroup label={MORE} controls={row} data-testid="bar" />);

    expect(shown()).toEqual(["a with its label", "b", "c", "d", "e"]);
  });

  it("keeps room for a lead that sits before the group and never folds", () => {
    measure(whole);
    render(<ToolbarGroup label={MORE} controls={ROW} lead={<span data-testid="lead" />} data-testid="bar" />);

    expect(shown()).toEqual(["a", "c", "d", MORE]);
    const lead = screen.getByTestId("lead");
    expect(lead.closest(".border")).toBeNull();
    expect(lead.compareDocumentPosition(screen.getByRole("button", { name: "a" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lead.closest("[data-testid='bar']")).not.toBeNull();
  });

  it("takes no room for a lead that renders nothing", () => {
    measure(whole);
    render(<ToolbarGroup label={MORE} controls={ROW} lead={null} data-testid="bar" />);

    expect(shown()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("leaves only the More button when no button fits", () => {
    measure(GROUP_METRICS.frame + GROUP_METRICS.more);
    render(<ToolbarGroup label={MORE} controls={ROW} data-testid="bar" />);

    expect(shown()).toEqual([MORE]);
    expect(document.querySelectorAll("[data-testid='bar'] span.w-px")).toHaveLength(0);
  });

  it("clips only sideways where overflow: clip works, so the frame's shadow shows above and below the row", async () => {
    measure(whole);
    render(<ToolbarGroup label={MORE} controls={ROW} data-testid="bar" />);
    const root = screen.getByTestId("bar");
    await tailwind(root, CLIP);

    expect(overflow(root)).toEqual({ x: "clip", y: "visible" });
  });

  it("still clips the row where overflow: clip is missing, as in Safari 15 on macOS 10.15", async () => {
    measure(whole);
    render(<ToolbarGroup label={MORE} controls={ROW} data-testid="bar" />);
    const root = screen.getByTestId("bar");
    await tailwind(root, SAFARI_15);

    expect(overflow(root)).toEqual({ x: "hidden", y: "hidden" });
  });

  it("keeps the frame's shadow inside the clip at both ends and counts that room in the fit", async () => {
    measure(whole);
    render(<ToolbarGroup label={MORE} controls={ROW} data-testid="bar" />);
    const frame = screen.getByRole("button", { name: "a" }).closest(".border") as HTMLElement;
    await tailwind(frame);

    const shadow = getComputedStyle(frame).getPropertyValue("--tw-shadow");
    const [x, , blur, spread] = shadow.trim().split(/\s+/u).slice(0, 4).map((part) => Number.parseFloat(part));
    const reach = Math.abs(x) + blur + spread;
    expect(reach).toBeGreaterThan(0);
    const room = pixels(frame, "margin-inline");
    expect(room).toBeGreaterThanOrEqual(reach);
    const border = pixels(frame, "border-left-width") + pixels(frame, "border-right-width");
    expect(GROUP_METRICS.frame).toBe(2 * room + border);
  });
});
