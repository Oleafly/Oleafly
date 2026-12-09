import { describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import type { QueuedAttachment, QueuedFollowUp } from "@/store/agent-turns";
import { type FollowUpViewInput, followUpViews } from "./queue-views";

const followUps = enAi.followUps;
const status = enAi.chat.queue.status;

function followUp(id: string, over: Partial<QueuedFollowUp> = {}): QueuedFollowUp {
  return { id, text: `Tighten ${id}`, attachments: [], status: "pending", ...over };
}

const FIGURE: QueuedAttachment = {
  id: "x",
  name: "fig.png",
  mime: "image/png",
  size: 1,
  status: "ready",
  kind: "image",
  scope: null,
};

function input(over: Partial<FollowUpViewInput> = {}): FollowUpViewInput {
  return {
    items: [followUp("a")],
    steering: new Set(),
    sendingId: null,
    streaming: true,
    steerable: true,
    onSteer: vi.fn(),
    onDiscard: vi.fn(),
    ...over,
  };
}

describe("followUpViews", () => {
  it("maps a waiting follow-up to a queued bubble with Send now and remove, under today's test ids and status text", () => {
    const onSteer = vi.fn();
    const onDiscard = vi.fn();
    const item = followUp("a", { attachments: [FIGURE] });
    const [view] = followUpViews(input({ items: [item], onSteer, onDiscard }));

    expect(view).toMatchObject({
      id: "a",
      text: "Tighten a",
      attachments: 1,
      state: "queued",
      status: status.queued,
      testId: "agent-follow-up-chip",
      sendNow: { label: enAi.chat.queue.sendNow, disabled: false, testId: "agent-follow-up-steer" },
      remove: { label: followUps.discard, disabled: false, testId: "agent-follow-up-discard" },
    });
    expect(view.sendNow?.reason).toBeUndefined();
    view.sendNow?.run();
    view.remove.run();
    expect(onSteer).toHaveBeenCalledExactlyOnceWith(item);
    expect(onDiscard).toHaveBeenCalledExactlyOnceWith(item);
  });

  it("names a message without text by its context and attachments, and keeps the status line short", () => {
    const item = followUp("a", {
      text: "",
      context: [{ id: "c1", kind: "terminal", refId: "t1", label: "zsh output" }],
      attachments: [FIGURE],
    });
    const [view] = followUpViews(input({ items: [item] }));

    expect(view.text).toBe("zsh output, fig.png");
    expect(view.status).toBe(status.queued);
    expect(view.sendNow).toBeUndefined();
  });

  it("holds Send now and remove while a message waits for a safe point or is being sent", () => {
    const [waiting, sending] = followUpViews(
      input({ items: [followUp("a"), followUp("b")], steering: new Set(["a"]), sendingId: "b" }),
    );

    expect(waiting).toMatchObject({
      state: "sending",
      status: status.waiting,
      sendNow: { disabled: true },
      remove: { disabled: true },
    });
    expect(sending).toMatchObject({
      state: "sending",
      status: status.sending,
      sendNow: { disabled: true },
      remove: { disabled: true },
    });
  });

  it("says why Send now waits while the run is starting", () => {
    const [view] = followUpViews(input({ steerable: false }));

    expect(view.sendNow).toMatchObject({ disabled: true, reason: followUps.startingRun });
  });

  it("keeps a steered message in view without Send now or removal", () => {
    const [view] = followUpViews(input({ items: [followUp("a", { status: "steered" })] }));

    expect(view.status).toBe(status.steered);
    expect(view.state).toBe("sending");
    expect(view.sendNow).toBeUndefined();
    expect(view.remove.disabled).toBe(true);
  });

  it("offers Send now only while a run streams", () => {
    const [view] = followUpViews(input({ streaming: false }));

    expect(view.sendNow).toBeUndefined();
    expect(view.state).toBe("queued");
  });
});
