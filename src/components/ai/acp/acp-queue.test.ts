import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import type { DraftAttachment } from "@/components/ai/composer/types";
import type { AcpSession } from "@/lib/acp";
import type { AcpQueuedPrompt } from "@/store/acp-sessions";
import { initTestI18n, session } from "./tests/ui-fixtures";
import { acpQueueViews, type AcpQueueContext } from "./acp-queue";

beforeAll(async () => {
  await initTestI18n();
});

const handlers = {
  onSteer: vi.fn(),
  onRetry: vi.fn(),
  onEdit: vi.fn(),
  onRemove: vi.fn(),
};

beforeEach(() => {
  for (const handler of Object.values(handlers)) handler.mockReset();
});

const FIGURE: DraftAttachment = {
  id: "a", name: "fig.png", mime: "image/png", size: 10, status: "ready", kind: "image", scope: null,
};

function queued(id: string, overrides: Partial<AcpQueuedPrompt> = {}): AcpQueuedPrompt {
  return { id, text: `Queued ${id}`, attachments: [], mentions: [], selections: [], skill: null, ...overrides };
}

function context(status: AcpSession["status"] | null, steering = false): AcpQueueContext {
  const value = status
    ? session("saved", { status, capabilities: { ...session().capabilities, steering } })
    : undefined;
  return { session: value, ...handlers };
}

describe("queued CLI messages", () => {
  it("says what a queued message waits for", () => {
    const status = (value: AcpSession["status"] | null) => acpQueueViews([queued("q1")], context(value))[0].status;
    expect(status("running")).toBe(enAi.acp.queue.queued);
    expect(status("cancelling")).toBe(enAi.acp.queue.queued);
    expect(status("ready")).toBe(enAi.acp.queue.queued);
    expect(status("auth_required")).toBe(enAi.acp.queue.queuedSignIn);
    expect(status("connecting")).toBe(enAi.acp.queue.queuedConnecting);
    expect(status("disconnected")).toBe(enAi.acp.queue.queuedConnecting);
    expect(status(null)).toBe(enAi.acp.queue.queuedConnecting);
  });

  it("shows queued messages in order, leaves out the one on its way and keeps the full text", () => {
    const long = "Now write the conclusion and keep it shorter than the introduction, with one example.";
    const views = acpQueueViews(
      [queued("q1", { text: long, attachments: [FIGURE] }), queued("q2", { sending: true }), queued("q3")],
      context("running"),
    );
    expect(views.map((view) => [view.id, view.state, view.attachments, view.testId])).toEqual([
      ["q1", "queued", 1, "acp-queued"],
      ["q3", "queued", 0, "acp-queued"],
    ]);
    expect(views[0].text).toBe(long);
    expect(views[0]).not.toHaveProperty("retry");
    expect(views[0]).not.toHaveProperty("edit");
  });

  it("offers Send now only while a steerable turn runs and the message is plain text", () => {
    const plain = queued("plain");
    const items = [
      plain,
      queued("files", { attachments: [FIGURE] }),
      queued("quote", { selections: [{ id: "s", path: null, text: "x", label: "x" }] }),
      queued("skill", { skill: { id: "audit", name: "Audit" } }),
      queued("context", { context: [{ id: "c", kind: "file", label: "main.tex", refId: "main.tex" }] }),
    ];
    const views = acpQueueViews(items, context("running", true));
    expect(views.map((view) => view.sendNow?.label ?? null)).toEqual([enAi.chat.queue.sendNow, null, null, null, null]);
    views[0].sendNow?.run();
    expect(handlers.onSteer).toHaveBeenCalledExactlyOnceWith(plain);

    expect(acpQueueViews([plain], context("running", false))[0]).not.toHaveProperty("sendNow");
    expect(acpQueueViews([plain], context("ready", true))[0]).not.toHaveProperty("sendNow");
  });

  it("offers Send again and Edit for a message that did not go out, and Remove for every message", () => {
    const failed = queued("failed", { failed: true });
    const [view] = acpQueueViews([failed], context("running", true));
    expect(view).toMatchObject({
      state: "failed",
      status: enAi.acp.queue.sendFailed,
      retry: { label: enAi.acp.queue.retry, testId: "acp-queued-retry" },
      edit: { label: enAi.acp.queue.edit, testId: "acp-queued-edit" },
      remove: { label: enAi.acp.queue.remove, testId: "acp-queued-remove" },
    });
    expect(view).not.toHaveProperty("sendNow");
    view.retry?.run();
    view.edit?.run();
    view.remove.run();
    expect(handlers.onRetry).toHaveBeenCalledExactlyOnceWith(failed);
    expect(handlers.onEdit).toHaveBeenCalledExactlyOnceWith(failed);
    expect(handlers.onRemove).toHaveBeenCalledExactlyOnceWith(failed);
  });
});
