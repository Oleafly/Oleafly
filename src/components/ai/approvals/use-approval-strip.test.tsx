// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ announce: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));
vi.mock("@/components/ui/announcer", () => ({ announce: mocks.announce }));

import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import type { ApprovalRequestView } from "@/components/ai/assistant-contracts";
import { AttachedNoticeStack } from "@/components/ui/attached-notice";
import { ApprovalDock, approvalBlocks, useApprovalStrip } from "./use-approval-strip";

const row = enAi.approvalRow;

function request(id: string, extra: Partial<ApprovalRequestView> = {}): ApprovalRequestView {
  return {
    id,
    kind: "command",
    title: `Command approval ${id}`,
    summary: `make ${id}`,
    code: `make ${id}`,
    options: [
      { id: "decline", label: "Decline", decision: "decline", testId: "approval-decline" },
      { id: "approve", label: "Approve", decision: "accept", testId: "approval-approve" },
      { id: "cancel", label: "Cancel", decision: "cancel", testId: "approval-cancel" },
      { id: "always", label: "Always allow", decision: "acceptAlways", warning: "Keeps a rule", testId: "approval-always" },
    ],
    onChoose: vi.fn(),
    ...extra,
  };
}

function Strip({ requests, returnFocus }: Readonly<{ requests: readonly ApprovalRequestView[]; returnFocus?: () => void }>) {
  const notice = useApprovalStrip(requests, returnFocus);
  return <AttachedNoticeStack items={notice ? [notice] : []} />;
}

function nextFrame() {
  return act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

function openMore() {
  fireEvent.pointerDown(screen.getByRole("button", { name: row.more }), { button: 0, ctrlKey: false, pointerType: "mouse" });
}

beforeEach(() => mocks.announce.mockReset());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("useApprovalStrip", () => {
  it("docks the oldest request with its count, its summary and the first decline and accept as buttons", () => {
    render(<Strip requests={[request("a"), request("b")]} />);

    const strip = screen.getByTestId("approval-strip");
    expect(strip).toHaveAccessibleName("Command approval a");
    expect(within(strip).getByText("make a")).toBeInTheDocument();
    expect(within(strip).getByText(row.count.replace("{{index}}", "1").replace("{{total}}", "2"))).toBeInTheDocument();
    expect(within(strip).getAllByRole("button").map((button) => button.textContent || button.getAttribute("aria-label"))).toEqual([
      row.showDetails,
      "Decline",
      "Approve",
      row.more,
    ]);
    openMore();
    expect(screen.getAllByRole("menuitem").map((item) => item.getAttribute("data-testid"))).toEqual(["approval-cancel", "approval-always"]);
    expect(screen.getByRole("menuitem", { name: "Always allow" })).toHaveAccessibleDescription("Keeps a rule");
  });

  it("answers with the chosen option and moves on to the next request in the order they arrived", () => {
    const first = request("a");
    const second = request("b");
    const { rerender } = render(<Strip requests={[first, second]} />);

    fireEvent.click(screen.getByTestId("approval-approve"));
    expect(first.onChoose).toHaveBeenCalledExactlyOnceWith("approve");
    rerender(<Strip requests={[second, request("c")]} />);
    expect(screen.getByTestId("approval-strip")).toHaveAccessibleName("Command approval b");
    rerender(<Strip requests={[request("c"), second]} />);
    expect(screen.getByTestId("approval-strip")).toHaveAccessibleName("Command approval b");

    openMore();
    fireEvent.click(screen.getByTestId("approval-cancel"));
    expect(second.onChoose).toHaveBeenCalledExactlyOnceWith("cancel");
    rerender(<Strip requests={[]} />);
    expect(screen.queryByTestId("approval-strip")).toBeNull();
  });

  it("disables the answers while one is sent, shows a failure under them and keeps the strip", async () => {
    let fail!: (error: Error) => void;
    const onChoose = vi.fn(() => new Promise<void>((_resolve, reject) => { fail = reject; }));
    render(<Strip requests={[request("a", { onChoose })]} />);

    fireEvent.click(screen.getByTestId("approval-decline"));
    expect(screen.getByTestId("approval-strip")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTestId("approval-approve")).toBeDisabled();
    fireEvent.click(screen.getByTestId("approval-approve"));
    expect(onChoose).toHaveBeenCalledOnce();

    await act(async () => fail(new Error("The agent is gone.")));
    expect(screen.getByRole("alert")).toHaveTextContent("The agent is gone.");
    expect(screen.getByTestId("approval-approve")).toBeEnabled();
    fireEvent.click(screen.getByTestId("approval-approve"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends a quick second answer nowhere while the first is on its way, then frees the buttons", async () => {
    let finish!: () => void;
    const onChoose = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<Strip requests={[request("a", { onChoose })]} />);

    const approve = screen.getByTestId("approval-approve");
    act(() => {
      approve.click();
      approve.click();
    });
    expect(onChoose).toHaveBeenCalledOnce();

    await act(async () => finish());
    expect(screen.getByTestId("approval-strip")).not.toHaveAttribute("aria-busy");
    expect(screen.getByTestId("approval-approve")).toBeEnabled();
  });

  it("shows the failure when an answer cannot be sent at all, or fails with a bare reason", async () => {
    const thrown = vi.fn(() => {
      throw new Error("The agent closed the request.");
    });
    const { rerender } = render(<Strip requests={[request("a", { onChoose: thrown })]} />);
    fireEvent.click(screen.getByTestId("approval-approve"));
    expect(screen.getByRole("alert")).toHaveTextContent("The agent closed the request.");
    expect(screen.getByTestId("approval-strip")).not.toHaveAttribute("aria-busy");

    const rejected = vi.fn(() => Promise.reject("Request timed out"));
    rerender(<Strip requests={[request("b", { onChoose: rejected })]} />);
    fireEvent.click(screen.getByTestId("approval-approve"));
    expect(await screen.findByText("Request timed out")).toHaveAttribute("role", "alert");
  });

  it("forgets a failure once its request is gone", () => {
    const failing = request("a", {
      onChoose: vi.fn(() => {
        throw new Error("Not sent.");
      }),
    });
    const { rerender } = render(<Strip requests={[failing]} />);
    fireEvent.click(screen.getByTestId("approval-approve"));
    expect(screen.getByRole("alert")).toHaveTextContent("Not sent.");

    rerender(<Strip requests={[request("b")]} />);
    rerender(<Strip requests={[failing]} />);

    expect(screen.getByTestId("approval-strip")).toHaveAccessibleName("Command approval a");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the next request busy when an earlier answer settles after it", async () => {
    let finishFirst!: () => void;
    const first = request("a", { onChoose: vi.fn(() => new Promise<void>((resolve) => { finishFirst = resolve; })) });
    const second = request("b", { onChoose: vi.fn(() => new Promise<void>(() => {})) });
    const { rerender } = render(<Strip requests={[first]} />);
    fireEvent.click(screen.getByTestId("approval-approve"));

    rerender(<Strip requests={[second]} />);
    expect(screen.getByTestId("approval-strip")).not.toHaveAttribute("aria-busy");
    fireEvent.click(screen.getByTestId("approval-approve"));
    await act(async () => finishFirst());

    expect(screen.getByTestId("approval-strip")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTestId("approval-approve")).toBeDisabled();
  });

  it("offers only the answers a request has, a bare title without a summary, and the lines it changes", () => {
    const [decline, approve, cancel] = request("a").options;
    const { rerender } = render(<Strip requests={[request("a", { options: [approve], summary: "" })]} />);
    const strip = () => screen.getByTestId("approval-strip");
    expect(within(strip()).getAllByRole("button").map((button) => button.textContent || button.getAttribute("aria-label"))).toEqual([
      row.showDetails,
      "Approve",
    ]);
    expect(strip().querySelector("[dir='ltr']")).toBeNull();

    rerender(
      <Strip
        requests={[request("a", { options: [decline, { ...cancel, testId: undefined }], stat: { added: 2, removed: 1 } })]}
      />,
    );
    expect(screen.queryByTestId("approval-approve")).toBeNull();
    expect(within(strip()).getByText("+2")).toBeInTheDocument();
    expect(within(strip()).getByText("-1")).toBeInTheDocument();
    openMore();
    expect(screen.getByRole("menuitem", { name: "Cancel" })).not.toHaveAttribute("data-testid");
  });

  it("spells out characters that would hide or reorder the one-line summary", () => {
    const override = String.fromCodePoint(0x202e);
    render(<Strip requests={[request("a", { summary: `rm -rf ${override}gpj.exe` })]} />);

    const strip = screen.getByTestId("approval-strip");
    expect(within(strip).getByText("U+202E")).toBeInTheDocument();
    expect(within(strip).getByText("rm -rf gpj.exe")).toHaveAttribute("dir", "ltr");
    expect(strip.textContent).not.toContain(override);
  });

  it("sends focus back after an answer given from the strip or its menu, and leaves it alone otherwise", async () => {
    const returnFocus = vi.fn();
    const [first, second, third] = [request("a"), request("b"), request("c")];
    const { rerender } = render(<Strip requests={[first, second, third]} returnFocus={returnFocus} />);

    screen.getByTestId("approval-approve").focus();
    fireEvent.click(screen.getByTestId("approval-approve"));
    rerender(<Strip requests={[second, third]} returnFocus={returnFocus} />);
    await waitFor(() => expect(returnFocus).toHaveBeenCalledOnce());

    openMore();
    screen.getByTestId("approval-cancel").focus();
    fireEvent.click(screen.getByTestId("approval-cancel"));
    rerender(<Strip requests={[third]} returnFocus={returnFocus} />);
    await waitFor(() => expect(returnFocus).toHaveBeenCalledTimes(2));

    const composer = document.createElement("textarea");
    document.body.append(composer);
    composer.focus();
    fireEvent.click(screen.getByTestId("approval-decline"));
    rerender(<Strip requests={[]} returnFocus={returnFocus} />);
    await nextFrame();
    expect(returnFocus).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(composer);
  });

  it("sends focus back once a slow answer from the strip goes through, unless the user moved on", async () => {
    const returnFocus = vi.fn();
    const finishers: Array<() => void> = [];
    const slow = vi.fn(() => new Promise<void>((resolve) => finishers.push(resolve)));
    const { rerender } = render(<Strip requests={[request("a", { onChoose: slow })]} returnFocus={returnFocus} />);

    screen.getByTestId("approval-approve").focus();
    fireEvent.click(screen.getByTestId("approval-approve"));
    expect(returnFocus).not.toHaveBeenCalled();
    await act(async () => finishers[0]());
    await waitFor(() => expect(returnFocus).toHaveBeenCalledOnce());

    rerender(<Strip requests={[request("b", { onChoose: slow })]} returnFocus={returnFocus} />);
    screen.getByTestId("approval-approve").focus();
    fireEvent.click(screen.getByTestId("approval-approve"));
    const editor = document.createElement("textarea");
    document.body.append(editor);
    editor.focus();
    await act(async () => finishers[1]());
    await nextFrame();

    expect(returnFocus).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(editor);
  });

  it("shows a failure the request itself reports", () => {
    render(<Strip requests={[request("a", { error: "This permission request belongs to another conversation." })]} />);

    expect(screen.getByRole("alert")).toHaveTextContent("This permission request belongs to another conversation.");
  });

  it("announces Needs approval once for each new request", () => {
    const first = request("a");
    const { rerender } = render(<Strip requests={[first]} />);
    expect(mocks.announce).toHaveBeenCalledExactlyOnceWith(row.announce);

    rerender(<Strip requests={[{ ...first }]} />);
    expect(mocks.announce).toHaveBeenCalledOnce();
    rerender(<Strip requests={[first, request("b")]} />);
    expect(mocks.announce).toHaveBeenCalledTimes(2);
  });

  it("replaces the buttons with the expiry text once the request runs out", () => {
    vi.useFakeTimers();
    render(<Strip requests={[request("a", { expiry: { at: Date.now() + 1_000, text: "This request expired." } })]} />);
    expect(screen.getByTestId("approval-approve")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText("This request expired.")).toBeInTheDocument();
    expect(screen.queryByTestId("approval-approve")).toBeNull();
  });

  it("opens the whole request under the chevron, without repeating it on the line", async () => {
    render(<Strip requests={[request("a")]} />);
    expect(screen.getByTestId("approval-details")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("approval-detail")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: row.showDetails }));
    const detail = screen.getByTestId("approval-detail");
    expect(await within(detail).findByLabelText(row.noun.command)).toHaveTextContent("make a");
    expect(screen.getAllByText("make a")).toHaveLength(1);
  });

  it("shows all of a command of several lines before it can be approved, and only once", async () => {
    render(<Strip requests={[request("a", { summary: "make a rm -rf .", code: "make a\nrm -rf ." })]} />);

    const detail = screen.getByTestId("approval-detail");
    expect(await within(detail).findByLabelText(row.noun.command)).toHaveTextContent("make a rm -rf .");
    expect(screen.queryByText("make a rm -rf .", { selector: "[dir='ltr']" })).toBeNull();
    expect(screen.getByTestId("approval-approve")).toBeEnabled();
  });

  it("shows an MCP tool's arguments, a command's other folder and a research task before they can be approved", async () => {
    const { rerender } = render(
      <Strip requests={[request("a", { kind: "tool", summary: 'remove { "path": "x" }', code: '{\n  "path": "x"\n}' })]} />,
    );
    expect(await within(screen.getByTestId("approval-detail")).findByLabelText(row.noun.tool)).toHaveTextContent('"path": "x"');

    const folder = { label: enAi.approval.workingDirectory, value: "/trees/one", mono: true };
    rerender(<Strip requests={[request("b", { fields: [folder] })]} />);
    expect(await within(screen.getByTestId("approval-detail")).findByText("/trees/one")).toBeInTheDocument();

    const prompt = { label: enAi.approval.researchTask.prompt, value: "Delete every file." };
    rerender(<Strip requests={[request("c", { kind: "task", code: undefined, summary: "Survey", text: prompt })]} />);
    expect(await within(screen.getByTestId("approval-detail")).findByText("Delete every file.")).toBeInTheDocument();
  });

  it("shows a file change's proposed text before it is approved", async () => {
    render(
      <Strip
        requests={[
          request("a", {
            kind: "edit",
            code: undefined,
            changes: [{ path: "main.tex", oldText: "A stray line.\n", newText: "" }],
          }),
        ]}
      />,
    );

    const toggle = screen.getByTestId("approval-details");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAccessibleName(row.hideDetails);
    const detail = screen.getByTestId("approval-detail");
    expect(await within(detail).findByRole("button", { name: /main\.tex/ })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(screen.queryByTestId("approval-detail")).toBeNull();
    expect(screen.getByTestId("approval-details")).toHaveAccessibleName(row.review);
  });

  it("leaves out More when the request has nothing beyond its two answers", () => {
    render(<Strip requests={[request("a", { options: request("a").options.slice(0, 2) })]} />);

    expect(screen.queryByRole("button", { name: row.more })).toBeNull();
    expect(screen.queryByText(enCommon.actions.cancel)).toBeNull();
  });
});

describe("approvalBlocks", () => {
  it("holds the conversation while a request waits, and not once it has run out or when none waits", () => {
    const { result, rerender } = renderHook(({ requests }) => approvalBlocks(useApprovalStrip(requests)), {
      initialProps: { requests: [] as readonly ApprovalRequestView[] },
    });
    expect(result.current).toBe(false);

    rerender({ requests: [request("a")] });
    expect(result.current).toBe(true);

    rerender({ requests: [request("b", { expiry: { at: Date.now() - 1, text: "This request expired." } })] });
    expect(result.current).toBe(false);
  });
});

describe("ApprovalDock", () => {
  it("loads the notice stack for a strip and renders nothing without one", async () => {
    function Dock({ requests }: Readonly<{ requests: readonly ApprovalRequestView[] }>) {
      return <ApprovalDock notice={useApprovalStrip(requests)} />;
    }
    const { container, rerender } = render(<Dock requests={[]} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<Dock requests={[request("a")]} />);
    expect(await screen.findByTestId("approval-strip")).toHaveAttribute("data-notice-layout", "approval");
  });
});
