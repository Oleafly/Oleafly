// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Collapse } from "./collapse";

const DRAFT = "Draft";

let sheet: HTMLStyleElement | null = null;

function slideFor(seconds: string) {
  sheet = document.createElement("style");
  sheet.textContent = `.grid { transition-duration: ${seconds}; }`;
  document.head.append(sheet);
}

function wrapperOf(content: HTMLElement): HTMLElement {
  return content.parentElement?.parentElement as HTMLElement;
}

function finish(wrapper: HTMLElement, propertyName = "grid-template-rows", target: HTMLElement = wrapper) {
  act(() => {
    target.dispatchEvent(Object.assign(new Event("transitionend", { bubbles: true }), { propertyName }));
  });
}

afterEach(() => {
  sheet?.remove();
  sheet = null;
  vi.useRealTimers();
});

describe("Collapse", () => {
  it("leaves nothing in the page while closed and gives the content its id and classes while open", () => {
    const view = render(
      <Collapse open={false} id="details" data-testid="details" className="space-y-2">
        <p>{"Body"}</p>
      </Collapse>,
    );
    expect(view.container).toBeEmptyDOMElement();

    view.rerender(
      <Collapse open id="details" data-testid="details" className="space-y-2" wrapperClassName="basis-full">
        <p>{"Body"}</p>
      </Collapse>,
    );
    const content = screen.getByTestId("details");
    expect(content).toHaveAttribute("id", "details");
    expect(content).toHaveClass("space-y-2");
    expect(content).not.toHaveAttribute("hidden");
    expect(content).toHaveTextContent("Body");
    expect(wrapperOf(content)).toHaveClass("grid", "grid-rows-[1fr]", "basis-full");
    expect(content.parentElement).not.toHaveClass("overflow-hidden");

    view.rerender(
      <Collapse open={false} id="details" data-testid="details" className="space-y-2">
        <p>{"Body"}</p>
      </Collapse>,
    );
    expect(view.container).toBeEmptyDOMElement();
  });

  it("slides open from nothing and settles when the row transition ends", () => {
    slideFor("0.25s");
    const view = render(<Collapse open={false} data-testid="details">{"Body"}</Collapse>);
    view.rerender(<Collapse open data-testid="details">{"Body"}</Collapse>);

    const content = screen.getByTestId("details");
    const wrapper = wrapperOf(content);
    expect(wrapper).toHaveClass("grid-rows-[1fr]");
    expect(content.parentElement).toHaveClass("overflow-hidden", "opacity-100");

    finish(wrapper, "opacity", content.parentElement as HTMLElement);
    expect(content.parentElement).toHaveClass("overflow-hidden");
    finish(wrapper, "opacity");
    expect(content.parentElement).toHaveClass("overflow-hidden");

    finish(wrapper);
    expect(content.parentElement).not.toHaveClass("overflow-hidden");
  });

  it("keeps the content while it slides shut, then takes it out", () => {
    slideFor("0.25s");
    const view = render(<Collapse open data-testid="details">{"Body"}</Collapse>);
    view.rerender(<Collapse open={false} data-testid="details">{"Body"}</Collapse>);

    const content = screen.getByTestId("details");
    const wrapper = wrapperOf(content);
    expect(wrapper).toHaveClass("grid-rows-[0fr]");
    expect(content.parentElement).toHaveClass("overflow-hidden", "opacity-0");
    expect(content).toHaveTextContent("Body");

    finish(wrapper);
    expect(view.container).toBeEmptyDOMElement();
  });

  it("opens again from where it is when asked to while it is still closing", () => {
    slideFor("0.25s");
    const view = render(<Collapse open data-testid="details">{"Body"}</Collapse>);
    view.rerender(<Collapse open={false} data-testid="details">{"Body"}</Collapse>);
    view.rerender(<Collapse open data-testid="details">{"Body"}</Collapse>);

    const content = screen.getByTestId("details");
    expect(wrapperOf(content)).toHaveClass("grid-rows-[1fr]");
    finish(wrapperOf(content));
    expect(screen.getByTestId("details").parentElement).not.toHaveClass("overflow-hidden");
  });

  it("slides a kept region open from closed and hides it again when the slide ends", () => {
    slideFor("0.25s");
    const view = render(<Collapse open={false} keepMounted data-testid="details">{"Body"}</Collapse>);
    const content = screen.getByTestId("details");
    const wrapper = wrapperOf(content);
    expect(wrapper).toHaveAttribute("hidden");

    view.rerender(<Collapse open keepMounted data-testid="details">{"Body"}</Collapse>);
    expect(wrapper).not.toHaveAttribute("hidden");
    expect(wrapper).toHaveClass("grid-rows-[1fr]");
    finish(wrapper);

    view.rerender(<Collapse open={false} keepMounted data-testid="details">{"Body"}</Collapse>);
    expect(wrapper).toHaveClass("grid-rows-[0fr]");
    expect(wrapper).not.toHaveAttribute("hidden");
    finish(wrapper);
    expect(wrapper).toHaveAttribute("hidden");
    expect(content).toHaveAttribute("hidden");
    expect(content).toHaveTextContent("Body");
  });

  it("settles once when the same slide reports its end twice", () => {
    slideFor("0.25s");
    const view = render(<Collapse open data-testid="details">{"Body"}</Collapse>);
    view.rerender(<Collapse open={false} data-testid="details">{"Body"}</Collapse>);
    const wrapper = wrapperOf(screen.getByTestId("details"));
    const ended = () => Object.assign(new Event("transitionend"), { propertyName: "grid-template-rows" });

    act(() => {
      wrapper.dispatchEvent(ended());
      wrapper.dispatchEvent(ended());
    });
    expect(view.container).toBeEmptyDOMElement();
  });

  it("settles by itself when the transition never reports its end", () => {
    vi.useFakeTimers();
    slideFor("0.25s");
    const view = render(<Collapse open data-testid="details">{"Body"}</Collapse>);
    view.rerender(<Collapse open={false} data-testid="details">{"Body"}</Collapse>);
    expect(screen.getByTestId("details")).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(369));
    expect(screen.getByTestId("details")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2));
    expect(view.container).toBeEmptyDOMElement();
  });

  it("keeps the content mounted and hidden while closed when asked to", () => {
    const view = render(
      <Collapse open={false} keepMounted data-testid="details">
        <input aria-label={DRAFT} defaultValue="kept" />
      </Collapse>,
    );
    const content = screen.getByTestId("details");
    expect(content).toHaveAttribute("hidden");
    expect(wrapperOf(content)).toHaveAttribute("hidden");
    expect(content.querySelector("input")).toHaveValue("kept");

    view.rerender(
      <Collapse open keepMounted data-testid="details">
        <input aria-label={DRAFT} defaultValue="kept" />
      </Collapse>,
    );
    expect(screen.getByTestId("details")).toBe(content);
    expect(content).not.toHaveAttribute("hidden");
    expect(wrapperOf(content)).not.toHaveAttribute("hidden");
    expect(screen.getByRole("textbox", { name: DRAFT })).toHaveValue("kept");
  });

  it("keeps only the empty region while closed when asked for the shell", () => {
    const view = render(
      <Collapse open={false} keepMounted="shell" id="region">
        <p>{"Body"}</p>
      </Collapse>,
    );
    const region = document.getElementById("region") as HTMLElement;
    expect(region).toHaveAttribute("hidden");
    expect(region).toBeEmptyDOMElement();

    view.rerender(
      <Collapse open keepMounted="shell" id="region">
        <p>{"Body"}</p>
      </Collapse>,
    );
    expect(document.getElementById("region")).toBe(region);
    expect(region).not.toHaveAttribute("hidden");
    expect(region).toHaveTextContent("Body");
  });
});
