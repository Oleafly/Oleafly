// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { KeyRound, Shield } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import { AttachedNoticeStack, type AttachedNoticeItem, NoticeBannerLane, type NoticeBannerItem } from "./attached-notice";
import { ALERT_BORDER } from "./inline-alert";

const TRUST = "Trust this folder";
const SIGN_IN = "Sign in to Claude";
const STARTING = "Starting Claude";
const CHANGES = "This agent can change files in the linked project.";
const LONG = "The agent stopped because the provider refused the request after several retries.";
const API_KEY = "API key";
const COMMAND = "cd ~/paper && latexmk -pdf main.tex";

const about = (title: string) => enCommon.labels.about.replace("{{title}}", title);

const originals = {
  clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth"),
  scrollWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth"),
  clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight"),
  scrollHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight"),
};

function geometry(name: keyof typeof originals, read: (element: HTMLElement) => number) {
  Object.defineProperty(HTMLElement.prototype, name, {
    configurable: true,
    get(this: HTMLElement) {
      return read(this);
    },
  });
}

function cutLines() {
  geometry("clientWidth", (element) => (element.tagName === "P" ? 120 : 300));
  geometry("scrollWidth", (element) => (element.tagName === "P" ? 400 : 300));
}

function sizeObserver() {
  const observed: Element[] = [];
  const made: ((entries: { target: Element }[]) => void)[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: (entries: { target: Element }[]) => void) {
        made.push(callback);
      }
      observe(target: Element) {
        observed.push(target);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  return {
    observed,
    made,
    resize: () => {
      for (const callback of made) callback(observed.map((target) => ({ target })));
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const [name, descriptor] of Object.entries(originals)) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
  }
});

function hintSlot(element: HTMLElement): number {
  const row = element.closest("[data-notice-group]");
  return row?.querySelector('[data-notice-hint], [data-testid="info-hint"]') ? 24 : 0;
}

function notice(overrides: Partial<AttachedNoticeItem> & Pick<AttachedNoticeItem, "id">): AttachedNoticeItem {
  return { group: "attention", tone: "neutral", title: overrides.id, ...overrides };
}

function classes(element: Element | null): string[] {
  return element?.getAttribute("class")?.split(/\s+/u) ?? [];
}

function cards(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-notice-group]")];
}

function live(): HTMLElement[] {
  return [...screen.queryAllByRole("alert"), ...screen.queryAllByRole("status")].sort((left, right) =>
    left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
}

const NO_RING = /(^|:)(ring|outline)(-|$)/u;

describe("AttachedNoticeStack", () => {
  it("renders nothing without notices", () => {
    const { container } = render(<AttachedNoticeStack items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("puts environment notices before attention notices whatever order they arrive in", () => {
    const items = [
      notice({ id: SIGN_IN, group: "attention", tone: "warning" }),
      notice({ id: TRUST, group: "environment", tone: "warning" }),
      notice({ id: CHANGES, group: "attention" }),
      notice({ id: STARTING, group: "environment" }),
    ];
    render(<AttachedNoticeStack items={items} />);

    expect(cards().map((card) => card.getAttribute("data-notice-group"))).toEqual(["environment", "environment", "attention", "attention"]);
    expect(cards().map((card) => card.textContent)).toEqual([TRUST, STARTING, SIGN_IN, CHANGES]);
  });

  it("announces warnings and errors as alerts and neutral notices as status", () => {
    render(
      <AttachedNoticeStack
        items={[
          notice({ id: "a", tone: "neutral" }),
          notice({ id: "b", tone: "warning" }),
          notice({ id: "c", tone: "error" }),
        ]}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("a");
    expect(screen.getAllByRole("alert").map((line) => line.textContent)).toEqual(["b", "c"]);
  });

  it("announces only the icon, title and description, and keeps the body, info button and actions out of the live region", () => {
    cutLines();
    const send = vi.fn();
    render(
      <AttachedNoticeStack
        items={[
          notice({
            id: SIGN_IN,
            tone: "warning",
            description: LONG,
            body: <input aria-label={API_KEY} />,
            actions: [{ id: "send", label: "Sign in", onSelect: send, variant: "primary" }],
            onDismiss: vi.fn(),
            testId: "sign-in",
          }),
        ]}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(`${SIGN_IN} ${LONG}`);
    expect(within(alert).queryAllByRole("button")).toEqual([]);
    expect(within(alert).queryByRole("textbox")).toBeNull();
    const card = screen.getByTestId("sign-in");
    expect(card).not.toHaveAttribute("role");
    expect(within(card).getByRole("textbox", { name: API_KEY })).toBeInTheDocument();
    expect(within(card).getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual([
      about(SIGN_IN),
      "Sign in",
      enCommon.actions.close,
    ]);
  });

  it("draws opaque cards with a tone-coloured border and icon, never a see-through tint", () => {
    render(
      <AttachedNoticeStack
        items={[
          notice({ id: "neutral", tone: "neutral" }),
          notice({ id: "warning", tone: "warning" }),
          notice({ id: "error", tone: "error" }),
        ]}
      />,
    );

    const [neutral, warning, error] = cards();
    for (const card of cards()) {
      expect(classes(card)).toContain("bg-surface-raised");
      expect(classes(card).filter((name) => /^bg-.*\//u.test(name))).toEqual([]);
    }
    expect(classes(neutral)).toContain("border-border");
    expect(classes(warning)).toContain(ALERT_BORDER.warning);
    expect(classes(error)).toContain(ALERT_BORDER.destructive);
    expect(classes(warning.querySelector("span"))).toContain("text-amber-600");
    expect(classes(error.querySelector("span"))).toContain("text-destructive");
  });

  it("tucks the attached stack under the composer card, inset from its sides, with rounded top corners", () => {
    render(<AttachedNoticeStack items={[notice({ id: "first" }), notice({ id: "last" })]} />);

    const stack = cards()[0].parentElement;
    expect(stack).toHaveAttribute("data-notice-placement", "attached");
    for (const name of ["mx-5.5", "-mb-4.25", "rounded-t-2xl"]) expect(classes(stack)).toContain(name);
    for (const card of cards()) {
      for (const name of ["border-x-2", "border-t-2", "first:rounded-t-2xl", "last:pb-5.25"]) expect(classes(card)).toContain(name);
      expect(classes(card)).not.toContain("border");
      expect(classes(card)).not.toContain("rounded-2xl");
    }
  });

  it("draws the separate placement as fully rounded cards apart from each other, not tucked", () => {
    render(<AttachedNoticeStack placement="separate" items={[notice({ id: "first" }), notice({ id: "last" })]} />);

    const stack = cards()[0].parentElement;
    expect(stack).toHaveAttribute("data-notice-placement", "separate");
    expect(classes(stack)).toContain("gap-2");
    for (const name of ["mx-5.5", "-mb-4.25", "rounded-t-2xl"]) expect(classes(stack)).not.toContain(name);
    for (const card of cards()) {
      for (const name of ["rounded-2xl", "border-2"]) expect(classes(card)).toContain(name);
      expect(classes(card).some((name) => name.startsWith("last:") || name.startsWith("first:"))).toBe(false);
    }
  });

  it("minimises to its title and keeps what was typed in the body", () => {
    render(
      <AttachedNoticeStack items={[notice({ id: "sign-in", minimizable: true, body: <input aria-label={API_KEY} /> })]} />,
    );
    const field = screen.getByLabelText(API_KEY);
    fireEvent.change(field, { target: { value: "half typed" } });
    fireEvent.click(screen.getByRole("button", { name: enCommon.actions.showLess }));
    expect(field).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: enCommon.actions.showMore }));
    expect(field).toBeVisible();
    expect(field).toHaveValue("half typed");
  });

  it("caps the whole stack and each body so long content scrolls", () => {
    render(<AttachedNoticeStack className="w-80" items={[notice({ id: "with body", body: <p>{LONG}</p> })]} />);

    const stack = cards()[0].parentElement;
    for (const name of ["max-h-[min(32rem,50vh)]", "overflow-y-auto", "w-80"]) expect(classes(stack)).toContain(name);
    const body = screen.getByText(LONG).parentElement;
    for (const name of ["max-h-[min(24rem,40vh)]", "overflow-y-auto"]) expect(classes(body)).toContain(name);
  });

  it("fades notices in over 150 ms, easing out, only when motion is allowed", () => {
    render(<AttachedNoticeStack items={[notice({ id: "fades" })]} />);

    const names = classes(cards()[0]);
    expect(names).toEqual(
      expect.arrayContaining(["motion-safe:animate-in", "motion-safe:fade-in-0", "motion-safe:duration-150", "motion-safe:ease-out"]),
    );
    expect(names.filter((name) => /^(animate-|fade-|ease-|duration-)/u.test(name))).toEqual([]);
  });

  it("shows the given icon, or a spinner while the notice is busy", () => {
    const { rerender } = render(<AttachedNoticeStack items={[notice({ id: "key", icon: KeyRound })]} />);
    expect(live()[0].querySelector(".lucide-key-round")).not.toBeNull();
    expect(live()[0]).not.toHaveAttribute("aria-busy");

    rerender(<AttachedNoticeStack items={[notice({ id: "key", icon: KeyRound, busy: true })]} />);
    expect(live()[0].querySelector(".animate-spin")).not.toBeNull();
    expect(live()[0].querySelector(".lucide-key-round")).toBeNull();
    expect(live()[0]).toHaveAttribute("aria-busy", "true");
  });

  it("puts the actions at the trailing edge, the first primary one as the primary button, and runs them", () => {
    const install = vi.fn();
    const later = vi.fn();
    render(
      <AttachedNoticeStack
        items={[
          notice({
            id: TRUST,
            description: CHANGES,
            actions: [
              { id: "later", label: "Not now", onSelect: later, variant: "ghost", testId: "later" },
              { id: "install", label: "Install bridge", onSelect: install, variant: "primary", testId: "install" },
              { id: "setup", label: "Set up", onSelect: vi.fn(), variant: "primary" },
              { id: "read", label: "Read more", onSelect: vi.fn(), disabled: true },
              { id: "keep", label: "Keep", onSelect: vi.fn(), variant: "secondary" },
            ],
            onDismiss: vi.fn(),
          }),
        ]}
      />,
    );

    const card = cards()[0];
    const buttons = within(card).getAllByRole("button");
    expect(buttons.map((button) => button.textContent || button.getAttribute("aria-label"))).toEqual([
      "Not now",
      "Install bridge",
      "Set up",
      "Read more",
      "Keep",
      enCommon.actions.close,
    ]);
    const text = screen.getByText(TRUST).parentElement as HTMLElement;
    expect(text.compareDocumentPosition(buttons[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(classes(screen.getByTestId("install"))).toContain("bg-primary");
    for (const name of ["Set up", "Read more", "Keep"]) {
      const button = screen.getByRole("button", { name });
      expect(classes(button)).toContain("bg-secondary");
      expect(classes(button)).not.toContain("bg-primary");
    }
    expect(classes(screen.getByTestId("later"))).not.toContain("bg-secondary");
    expect(classes(screen.getByTestId("later"))).not.toContain("bg-primary");
    expect(screen.getByRole("button", { name: "Read more" })).toBeDisabled();
    fireEvent.click(screen.getByTestId("install"));
    fireEvent.click(screen.getByTestId("later"));
    expect(install).toHaveBeenCalledOnce();
    expect(later).toHaveBeenCalledOnce();
  });

  it("names the dismiss button after the notice when asked, Close otherwise, and dismisses", () => {
    const dismiss = vi.fn();
    render(
      <AttachedNoticeStack
        items={[
          notice({ id: "named", dismissLabel: "Dismiss sign-in notice", onDismiss: dismiss, testId: "named" }),
          notice({ id: "plain", onDismiss: vi.fn(), testId: "plain" }),
          notice({ id: "fixed", testId: "fixed" }),
        ]}
      />,
    );

    const named = within(screen.getByTestId("named")).getByRole("button", { name: "Dismiss sign-in notice" });
    expect(classes(named)).toEqual(expect.arrayContaining(["size-6"]));
    expect(within(screen.getByTestId("plain")).getByRole("button", { name: enCommon.actions.close })).toBeInTheDocument();
    expect(within(screen.getByTestId("fixed")).queryByRole("button")).toBeNull();
    fireEvent.click(named);
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("offers the full text behind an info button only when the line is cut", () => {
    cutLines();
    render(<AttachedNoticeStack items={[notice({ id: SIGN_IN, description: LONG })]} />);

    const info = screen.getByRole("button", { name: about(SIGN_IN) });
    expect(info).toHaveAttribute("data-testid", "info-hint");
    vi.useFakeTimers();
    try {
      fireEvent.mouseEnter(info.parentElement as HTMLElement);
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(screen.getByRole("tooltip")).toHaveTextContent(`${SIGN_IN}${LONG}`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("names each info button after its own notice, so stacked ones tell apart and none promises to expand", () => {
    cutLines();
    render(
      <AttachedNoticeStack
        items={[notice({ id: SIGN_IN, tone: "warning", description: LONG }), notice({ id: TRUST, group: "environment", description: CHANGES })]}
      />,
    );

    expect(screen.getAllByTestId("info-hint").map((info) => info.getAttribute("aria-label"))).toEqual([about(TRUST), about(SIGN_IN)]);
    expect(screen.queryByRole("button", { name: enCommon.actions.showMore })).toBeNull();
  });

  it("shows no info button when the whole line fits", () => {
    geometry("clientWidth", () => 300);
    geometry("scrollWidth", () => 300);
    render(<AttachedNoticeStack items={[notice({ id: SIGN_IN, description: CHANGES })]} />);

    expect(screen.queryByTestId("info-hint")).toBeNull();
  });

  it("shows the info button exactly when the line doesn't fit beside it, and follows the card as it resizes", () => {
    const sizes = { card: 320, content: 290 };
    const observer = sizeObserver();
    const info = () => screen.queryByTestId("info-hint");
    geometry("clientWidth", (element) => (element.tagName === "P" ? sizes.card - hintSlot(element) : sizes.card));
    geometry("scrollWidth", (element) => (element.tagName === "P" ? Math.max(sizes.content, element.clientWidth) : sizes.card));
    const settle = (card: number) => {
      sizes.card = card;
      for (let pass = 0; pass < 3; pass++) act(observer.resize);
    };
    render(<AttachedNoticeStack items={[notice({ id: SIGN_IN, description: LONG })]} />);
    expect(info()).toBeNull();

    settle(300);
    expect(info()).not.toBeNull();
    settle(sizes.content + 24);
    expect(info()).toBeNull();
    settle(sizes.content + 22);
    expect(info()).not.toBeNull();
  });

  it("never shows the info button for a line that fits a box with a fractional width, however the engine rounds it", () => {
    const observer = sizeObserver();
    const box = { width: 630.5, text: 174.2, slack: 1 };
    geometry("clientWidth", (element) => (element.tagName === "P" ? Math.floor(box.width - hintSlot(element)) : 900));
    geometry("scrollWidth", (element) =>
      element.tagName === "P" ? Math.ceil(Math.max(box.text, box.width - hintSlot(element))) + (box.text > box.width ? 0 : box.slack - 1) : 900,
    );
    render(<AttachedNoticeStack placement="separate" items={[notice({ id: "Feedback", description: "Your decisions so far" })]} />);
    for (const width of [630.5, 630.2, 806.7, 800.9, 777.39, 641.11]) {
      box.width = width;
      for (let frame = 0; frame < 4; frame++) {
        act(observer.resize);
        expect(screen.queryByTestId("info-hint")).toBeNull();
      }
    }
  });

  it("keeps the info button steadily for a description that really runs past the line", () => {
    const observer = sizeObserver();
    const box = { width: 630.5, text: 900.4 };
    let mounts = 0;
    let shown = false;
    const count = () => {
      const now = screen.queryByTestId("info-hint") !== null;
      if (now && !shown) mounts += 1;
      shown = now;
    };
    geometry("clientWidth", (element) => (element.tagName === "P" ? Math.floor(box.width - hintSlot(element)) : 900));
    geometry("scrollWidth", (element) => (element.tagName === "P" ? Math.ceil(Math.max(box.text, box.width - hintSlot(element))) : 900));
    render(<AttachedNoticeStack placement="separate" items={[notice({ id: "Feedback", description: LONG })]} />);
    count();
    for (const width of [630.5, 630.2, 806.7, 800.9]) {
      box.width = width;
      for (let frame = 0; frame < 4; frame++) {
        act(observer.resize);
        count();
        expect(screen.getByTestId("info-hint")).toBeInTheDocument();
      }
    }
    expect(mounts).toBe(1);
  });

  it("never lets its own info button change the width it measures, so the button can't switch itself off and on", () => {
    const observer = sizeObserver();
    let mounts = 0;
    let shown = false;
    const count = () => {
      const now = screen.queryByTestId("info-hint") !== null;
      if (now && !shown) mounts += 1;
      shown = now;
    };
    geometry("clientWidth", (element) => (element.tagName === "P" ? 1830 - hintSlot(element) : 1900));
    geometry("scrollWidth", (element) => (element.tagName === "P" ? element.clientWidth + (hintSlot(element) === 0 ? 2 : 0) : 1900));
    render(<AttachedNoticeStack placement="separate" items={[notice({ id: "review-feedback", description: "Your decisions so far" })]} />);
    count();
    for (let frame = 0; frame < 12; frame++) {
      act(observer.resize);
      count();
    }
    expect(mounts).toBeLessThanOrEqual(1);
  });

  it("watches every notice and banner through one shared size observer", () => {
    const observer = sizeObserver();
    render(
      <>
        <NoticeBannerLane items={[banner({ id: "quota", tone: "warning" }), banner({ id: "session" })]} />
        <AttachedNoticeStack items={[notice({ id: "a" }), notice({ id: "b", tone: "warning" }), notice({ id: "c", tone: "error" })]} />
      </>,
    );

    expect(observer.observed).toHaveLength(5);
    expect(observer.made).toHaveLength(1);
  });

  it("uses no ring or outline anywhere", () => {
    render(
      <AttachedNoticeStack
        items={[
          notice({ id: "a", tone: "warning", actions: [{ id: "go", label: "Go", onSelect: vi.fn(), variant: "primary" }], onDismiss: vi.fn() }),
          notice({ id: "b", tone: "error", body: <p>{LONG}</p> }),
        ]}
      />,
    );

    const names = [...document.body.querySelectorAll("[class]")].flatMap((element) => classes(element));
    expect(names.filter((name) => NO_RING.test(name))).toEqual([]);
  });
});

function approval(overrides: Partial<AttachedNoticeItem> = {}): AttachedNoticeItem {
  return {
    id: "approval",
    group: "attention",
    tone: "warning",
    layout: "approval",
    icon: Shield,
    title: "Command approval",
    summary: "latexmk -pdf main.tex",
    actions: [
      { id: "decline", label: "Decline", onSelect: vi.fn(), variant: "outline", testId: "decline" },
      { id: "approve", label: "Approve", onSelect: vi.fn(), variant: "primary", testId: "approve" },
    ],
    testId: "strip",
    ...overrides,
  };
}

function openMenu(name: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name }), { button: 0, ctrlKey: false, pointerType: "mouse" });
}

describe("AttachedNoticeStack approval layout", () => {
  it("draws one tinted row named by its title, with the count, the summary in mono, the line counts and no live region", () => {
    render(
      <AttachedNoticeStack
        items={[notice({ id: "attachments" }), approval({ count: "1 of 2", stat: { added: 3, removed: 1 } })]}
      />,
    );

    const strip = screen.getByRole("group", { name: "Command approval" });
    expect(strip).toHaveAttribute("data-testid", "strip");
    expect(strip).toHaveAttribute("data-notice-layout", "approval");
    expect(within(strip).queryByRole("alert")).toBeNull();
    expect(within(strip).queryByRole("status")).toBeNull();
    for (const name of ["bg-surface-raised", "bg-linear-to-b", "from-amber-500/10", "to-amber-500/10", ALERT_BORDER.warning, "last:pb-5.25"]) {
      expect(classes(strip)).toContain(name);
    }
    expect(classes(strip.querySelector(".lucide-shield")?.parentElement ?? null)).toContain("text-amber-600");
    expect(classes(within(strip).getByText("Command approval"))).toContain("text-amber-700");
    expect(within(strip).getByText("1 of 2")).toBeInTheDocument();
    const summary = within(strip).getByText("latexmk -pdf main.tex");
    for (const name of ["font-mono", "truncate", "min-w-0"]) expect(classes(summary)).toContain(name);
    expect(summary).toHaveAttribute("dir", "ltr");
    expect(strip.querySelector('[data-diff-stat="added"]')).toHaveTextContent("+3");
    expect(strip.querySelector('[data-diff-stat="removed"]')).toHaveTextContent("-1");
    expect(cards().map((card) => card.getAttribute("data-notice-layout"))).toEqual([null, "approval"]);
  });

  it("puts Decline as an outline button and Approve as the primary one, both compact, and runs them", () => {
    const item = approval();
    render(<AttachedNoticeStack items={[item]} />);

    const decline = screen.getByTestId("decline");
    const approve = screen.getByTestId("approve");
    expect(within(screen.getByRole("group")).getAllByRole("button").map((button) => button.textContent)).toEqual(["Decline", "Approve"]);
    expect(classes(decline)).toEqual(expect.arrayContaining(["border-input", "h-7"]));
    expect(classes(approve)).toEqual(expect.arrayContaining(["bg-primary", "h-7"]));
    fireEvent.click(decline);
    fireEvent.click(approve);
    expect(item.actions?.[0].onSelect).toHaveBeenCalledOnce();
    expect(item.actions?.[1].onSelect).toHaveBeenCalledOnce();
  });

  it("ignores the second click of a double click, so it can never answer the request that comes up next", () => {
    const item = approval();
    render(<AttachedNoticeStack items={[item]} />);

    fireEvent.click(screen.getByTestId("approve"), { detail: 1 });
    fireEvent.click(screen.getByTestId("approve"), { detail: 2 });
    fireEvent.click(screen.getByTestId("decline"), { detail: 2 });
    expect(item.actions?.[1].onSelect).toHaveBeenCalledOnce();
    expect(item.actions?.[0].onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("decline"));
    expect(item.actions?.[0].onSelect).toHaveBeenCalledOnce();
  });

  it("keeps the other answers in a square menu that opens above, at the end, with warnings as descriptions", () => {
    const always = vi.fn();
    render(
      <AttachedNoticeStack
        items={[
          approval({
            menu: {
              label: "More approval options",
              testId: "more",
              items: [
                { id: "cancel", label: "Cancel", onSelect: vi.fn() },
                { id: "always", label: "Always allow", warning: "The agent may keep this rule", onSelect: always, testId: "always" },
              ],
            },
          }),
        ]}
      />,
    );

    const trigger = screen.getByTestId("more");
    expect(classes(trigger)).toEqual(expect.arrayContaining(["size-7", "border-input"]));
    openMenu("More approval options");
    const content = screen.getByRole("menu");
    expect(content).toHaveAttribute("data-side", "top");
    expect(content).toHaveAttribute("data-align", "end");
    expect(screen.getAllByRole("menuitem").map((entry) => entry.getAttribute("aria-labelledby") && entry.textContent)).toEqual([
      "Cancel",
      "Always allowThe agent may keep this rule",
    ]);
    const entry = screen.getByRole("menuitem", { name: "Always allow" });
    expect(entry).toHaveAccessibleDescription("The agent may keep this rule");
    fireEvent.click(entry);
    expect(always).toHaveBeenCalledOnce();
  });

  it("opens the menu from a click with no pointer press behind it", () => {
    render(
      <AttachedNoticeStack
        items={[approval({ menu: { label: "More approval options", testId: "more", items: [{ id: "x", label: "X", onSelect: vi.fn() }] } })]}
      />,
    );

    fireEvent.click(screen.getByTestId("more"), { detail: 0 });
    expect(screen.getByRole("menuitem", { name: "X" })).toBeInTheDocument();
  });

  it("disables every answer while one is in flight and marks the strip busy", () => {
    render(
      <AttachedNoticeStack
        items={[approval({ busy: true, menu: { label: "More approval options", items: [{ id: "x", label: "X", onSelect: vi.fn() }] } })]}
      />,
    );

    expect(screen.getByRole("group")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTestId("decline")).toBeDisabled();
    expect(screen.getByTestId("approve")).toBeDisabled();
    expect(screen.getByRole("button", { name: "More approval options" })).toBeDisabled();
  });

  it("replaces the buttons with the note and shows a failed answer as an alert under them", () => {
    const { rerender } = render(<AttachedNoticeStack items={[approval({ note: "This request expired." })]} />);
    expect(screen.getByText("This request expired.")).toBeInTheDocument();
    expect(screen.queryByTestId("approve")).toBeNull();

    rerender(<AttachedNoticeStack items={[approval({ error: "The answer could not be sent." })]} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("The answer could not be sent.");
    expect(screen.getByTestId("approve").compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens the full detail above the row with the chevron and closes it again", () => {
    render(
      <AttachedNoticeStack
        items={[
          approval({
            detail: {
              showLabel: "Show details",
              hideLabel: "Hide details",
              content: <p>{COMMAND}</p>,
              toggleTestId: "toggle",
              testId: "detail",
            },
          }),
        ]}
      />,
    );

    const toggle = screen.getByRole("button", { name: "Show details" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).not.toHaveAttribute("aria-controls");
    expect(screen.queryByTestId("detail")).toBeNull();
    fireEvent.click(toggle);
    const detail = screen.getByTestId("detail");
    expect(detail).toHaveTextContent(COMMAND);
    expect(screen.getByRole("button", { name: "Hide details" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Hide details" })).toHaveAttribute("aria-controls", detail.id);
    expect(screen.getByRole("group").tagName).toBe("FIELDSET");
    const slide = detail.parentElement?.parentElement as HTMLElement;
    expect(classes(slide.parentElement)).toContain("flex-col-reverse");
    expect(slide.previousElementSibling?.contains(screen.getByTestId("approve"))).toBe(true);
    for (const name of ["max-h-[min(24rem,40vh)]", "overflow-y-auto"]) expect(classes(detail)).toContain(name);
    fireEvent.click(screen.getByRole("button", { name: "Hide details" }));
    expect(screen.queryByTestId("detail")).toBeNull();
  });

  it("opens the detail by itself when the one line is cut, drops the copy the detail repeats, and lets the user close it", () => {
    const sizes = { line: 400, text: 300 };
    const observer = sizeObserver();
    const line = () => document.querySelector("span[dir='ltr']");
    geometry("clientWidth", (element) => (element.getAttribute("dir") === "ltr" ? sizes.line : 300));
    geometry("scrollWidth", (element) => (element.getAttribute("dir") === "ltr" ? sizes.text : 300));
    const detail = { showLabel: "Show details", hideLabel: "Hide details", content: <p>{COMMAND}</p>, coversSummary: true, testId: "detail" };
    render(<AttachedNoticeStack items={[approval({ summary: COMMAND, detail })]} />);
    expect(screen.queryByTestId("detail")).toBeNull();
    expect(line()).toHaveTextContent(COMMAND);

    sizes.line = 90;
    act(observer.resize);
    expect(screen.getByTestId("detail")).toHaveTextContent(COMMAND);
    expect(line()).toBeNull();
    expect(screen.getAllByText(COMMAND)).toHaveLength(1);
    act(observer.resize);
    expect(screen.getByTestId("detail")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Hide details" }));
    act(observer.resize);
    expect(screen.queryByTestId("detail")).toBeNull();
    expect(line()).toHaveTextContent(COMMAND);
  });

  it("opens the detail before the first paint when the one line starts out cut", () => {
    geometry("clientWidth", (element) => (element.getAttribute("dir") === "ltr" ? 0 : 300));
    geometry("scrollWidth", (element) => (element.getAttribute("dir") === "ltr" ? 200 : 300));
    const detail = { showLabel: "Show details", hideLabel: "Hide details", content: <p>{COMMAND}</p>, testId: "detail" };
    render(<AttachedNoticeStack items={[approval({ summary: "main.tex", detail })]} />);
    expect(screen.getByTestId("detail")).toBeInTheDocument();
    expect(screen.getByText("main.tex")).toBeInTheDocument();
  });

  it("drops the buttons under the text when the strip is narrower than 35rem", () => {
    render(<AttachedNoticeStack items={[approval()]} />);

    const strip = screen.getByRole("group");
    expect(classes(strip.firstElementChild)).toContain("@container/notice");
    const grid = strip.querySelector(".grid");
    expect(classes(grid)).toEqual(
      expect.arrayContaining(["grid-cols-[1.5rem_minmax(0,1fr)]", "@min-[35rem]/notice:grid-cols-[1.5rem_minmax(0,1fr)_auto]", "gap-y-3"]),
    );
    expect(classes(screen.getByTestId("approve").parentElement)).toEqual(
      expect.arrayContaining(["col-start-2", "@min-[35rem]/notice:col-start-3", "@min-[35rem]/notice:row-start-1"]),
    );
  });

  it("draws a floating strip as a fully rounded card and uses no ring or outline", () => {
    render(
      <AttachedNoticeStack
        placement="separate"
        items={[
          approval({
            menu: { label: "More approval options", items: [{ id: "x", label: "X", onSelect: vi.fn() }] },
            detail: { showLabel: "Show details", hideLabel: "Hide details", content: <p>{COMMAND}</p> },
          }),
        ]}
      />,
    );

    expect(classes(screen.getByRole("group"))).toEqual(expect.arrayContaining(["rounded-2xl", "border-2"]));
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    const names = [...document.body.querySelectorAll("[class]")].flatMap((element) => classes(element));
    expect(names.filter((name) => NO_RING.test(name))).toEqual([]);
  });
});

function banner(overrides: Partial<NoticeBannerItem> & Pick<NoticeBannerItem, "id">): NoticeBannerItem {
  return { tone: "error", message: overrides.id, ...overrides };
}

describe("NoticeBannerLane", () => {
  it("renders nothing without banners", () => {
    const { container } = render(<NoticeBannerLane items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("centres opaque banners at the top, as wide as their text up to the lane's limit", () => {
    render(
      <NoticeBannerLane
        className="z-10"
        items={[banner({ id: "quota", tone: "warning", testId: "quota" }), banner({ id: "session", testId: "session" })]}
      />,
    );

    const warning = screen.getByTestId("quota");
    const error = screen.getByTestId("session");
    const lane = warning.parentElement;
    for (const name of ["mt-3", "items-center", "px-4", "z-10"]) expect(classes(lane)).toContain(name);
    for (const card of [warning, error]) {
      for (const name of ["bg-surface-raised", "w-fit", "max-w-3xl"]) expect(classes(card)).toContain(name);
    }
    expect(classes(warning)).toContain(ALERT_BORDER.warning);
    expect(classes(error)).toContain(ALERT_BORDER.destructive);
    expect(classes(warning.querySelector("svg"))).toContain("text-amber-600");
    expect(classes(error.querySelector("svg"))).toContain("text-destructive");
  });

  it("announces the message as an alert and keeps Show more, the actions and the dismiss button out of it", () => {
    geometry("clientHeight", () => 60);
    geometry("scrollHeight", (element) => (element.classList.contains("line-clamp-2") ? 120 : 60));
    render(
      <NoticeBannerLane
        items={[
          banner({
            id: LONG,
            actions: [{ id: "retry", label: enCommon.actions.retry, onSelect: vi.fn() }],
            onDismiss: vi.fn(),
            testId: "start-error",
          }),
        ]}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(LONG);
    expect(within(alert).queryAllByRole("button")).toEqual([]);
    expect(screen.getByTestId("start-error")).not.toHaveAttribute("role");
    expect(within(screen.getByTestId("start-error")).getAllByRole("button").map((button) => button.textContent || button.getAttribute("aria-label"))).toEqual([
      enCommon.actions.showMore,
      enCommon.actions.retry,
      enCommon.actions.close,
    ]);
  });

  it("clamps a long message to two lines with Show more and Show less, pointed at the message", () => {
    geometry("clientHeight", () => 60);
    geometry("scrollHeight", (element) => (element.classList.contains("line-clamp-2") ? 120 : 60));
    render(<NoticeBannerLane items={[banner({ id: LONG })]} />);

    const message = screen.getByText(LONG);
    expect(classes(message)).toContain("line-clamp-2");
    const more = screen.getByRole("button", { name: enCommon.actions.showMore });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(message.id).toBeTruthy();
    expect(more).toHaveAttribute("aria-controls", message.id);
    fireEvent.click(more);
    expect(classes(message)).not.toContain("line-clamp-2");
    const less = screen.getByRole("button", { name: enCommon.actions.showLess });
    expect(less).toHaveAttribute("aria-expanded", "true");
    expect(less).toHaveAttribute("aria-controls", message.id);
    fireEvent.click(less);
    expect(classes(message)).toContain("line-clamp-2");
    expect(screen.getByRole("button", { name: enCommon.actions.showMore })).toBeInTheDocument();
  });

  it("offers no toggle when the message fits in two lines", () => {
    geometry("clientHeight", () => 60);
    geometry("scrollHeight", () => 60);
    render(<NoticeBannerLane items={[banner({ id: "Short" })]} />);

    expect(screen.queryByRole("button", { name: enCommon.actions.showMore })).toBeNull();
  });

  it("offers no toggle for a one line message whose shrink to fit box rounds a pixel past its width", () => {
    geometry("clientHeight", () => 24);
    geometry("scrollHeight", () => 24);
    geometry("clientWidth", () => 180);
    geometry("scrollWidth", () => 181);
    render(<NoticeBannerLane items={[banner({ id: "This ACP session was not found." })]} />);

    expect(screen.queryByRole("button", { name: enCommon.actions.showMore })).toBeNull();
  });

  it("runs its actions and dismisses with a small ghost X named after the banner", () => {
    const retry = vi.fn();
    const dismiss = vi.fn();
    render(
      <NoticeBannerLane
        items={[
          banner({
            id: "Could not start Claude.",
            actions: [{ id: "retry", label: enCommon.actions.retry, onSelect: retry, variant: "primary" }],
            dismissLabel: "Dismiss error",
            onDismiss: dismiss,
            testId: "start-error",
          }),
          banner({ id: "No dismiss", testId: "fixed" }),
        ]}
      />,
    );

    const card = screen.getByTestId("start-error");
    fireEvent.click(within(card).getByRole("button", { name: enCommon.actions.retry }));
    const close = within(card).getByRole("button", { name: "Dismiss error" });
    expect(classes(close)).toEqual(expect.arrayContaining(["size-6"]));
    fireEvent.click(close);
    expect(retry).toHaveBeenCalledOnce();
    expect(dismiss).toHaveBeenCalledOnce();
    expect(within(screen.getByTestId("fixed")).queryByRole("button")).toBeNull();
  });

  it("falls back to Close for the dismiss name and uses no ring or outline", () => {
    render(<NoticeBannerLane items={[banner({ id: "Saved nothing", onDismiss: vi.fn() })]} />);

    expect(screen.getByRole("button", { name: enCommon.actions.close })).toBeInTheDocument();
    const names = [...document.body.querySelectorAll("[class]")].flatMap((element) => classes(element));
    expect(names.filter((name) => NO_RING.test(name))).toEqual([]);
  });
});
