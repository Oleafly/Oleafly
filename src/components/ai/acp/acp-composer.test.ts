import { describe, expect, it } from "vitest";
import { buildMentionEntries } from "@/components/ai/mention-entries";
import type { SkillEntry } from "@/lib/skills";
import { initTestI18n, session } from "./tests/ui-fixtures";
import { acpAttachmentKinds, acpMentionItems, acpSkillItems, acpSlashItems, composerMode } from "./acp-composer";

function skill(id: string, name: string, overrides: Partial<SkillEntry> = {}): SkillEntry {
  return {
    id, name, description: `${name} description`, instructions: "", dir: `/skills/${id}`, files: [], allowedTools: [],
    tier: "native", phase: "research", tools: [], source: "bundled", updateAvailable: false, projectEnabled: false,
    enabled: true, removable: false, validation: { status: "valid" }, ...overrides,
  } as SkillEntry;
}

describe("CLI composer helpers", () => {
  it("starts, sends, queues or blocks by session state", () => {
    expect(composerMode(undefined, true)).toBe("start");
    expect(composerMode(undefined, false)).toBe("blocked");
    expect(composerMode(session("s", { status: "ready" }), true)).toBe("send");
    for (const status of ["connecting", "running", "cancelling"] as const) {
      expect(composerMode(session("s", { status }), true)).toBe("queue");
    }
    for (const status of ["auth_required", "disconnected", "cancelled", "failed"] as const) {
      expect(composerMode(session("s", { status }), true)).toBe("blocked");
    }
    for (const status of ["disconnected", "cancelled", "failed"] as const) {
      expect(composerMode(session("s", { status }), true, false, true)).toBe("resume");
    }
    expect(composerMode(session("s", { status: "auth_required" }), true, false, true)).toBe("blocked");
  });

  it("queues behind a message that is still on its way to the agent", () => {
    expect(composerMode(session("s", { status: "ready" }), true, true)).toBe("queue");
    expect(composerMode(session("s", { status: "running" }), true, true)).toBe("queue");
    expect(composerMode(session("s", { status: "failed" }), true, true)).toBe("blocked");
    expect(composerMode(undefined, true, true)).toBe("start");
  });

  it("lists only the commands the agent advertised", () => {
    const items = acpSlashItems(
      [
        { name: "plan", description: "Plan the work", hint: null },
        { name: "review", description: "", hint: null },
      ],
      "Agent commands",
    );
    expect(items.map((item) => item.label)).toEqual(["/plan", "/review"]);
    expect(items[0]).toMatchObject({
      id: "command:plan",
      insertText: "/plan ",
      command: "plan",
      description: "Plan the work",
      group: "Agent commands",
    });
    expect(items[1].description).toBeUndefined();
  });

  it("offers the skills that can run in the same token form as Oleafly's assistant", async () => {
    await initTestI18n();
    const items = acpSkillItems([
      skill("oleafly-literature-sweep", "Literature sweep"),
      skill("broken", "Broken skill", { validation: { status: "invalid", errors: [] } as unknown as SkillEntry["validation"] }),
      skill("elsewhere", "Not here", { enabled: false }),
    ]);
    expect(items).toEqual([
      expect.objectContaining({
        id: "skill:oleafly-literature-sweep",
        label: "Literature sweep",
        insertText: "/oleafly-literature-sweep ",
        command: "oleafly-literature-sweep",
        group: "Skills",
      }),
    ]);
  });

  it("shows a command's input hint", () => {
    const [item] = acpSlashItems([{ name: "model", description: "Switch model", hint: "model name" }], "Agent commands");
    expect(item.hint).toBe("model name");
    const [plain] = acpSlashItems([{ name: "clear", description: "Clear", hint: null }], "Agent commands");
    expect(plain.hint).toBeUndefined();
  });

  it("offers images only to agents that accept them", () => {
    expect(acpAttachmentKinds(undefined)).toEqual(["image", "pdf", "text"]);
    const withImages = session("s");
    withImages.capabilities = { ...withImages.capabilities, image: true };
    expect(acpAttachmentKinds(withImages)).toEqual(["image", "pdf", "text"]);
    expect(acpAttachmentKinds(session("s"))).toEqual(["pdf", "text"]);
  });

  it("maps tree entries to file and folder mentions", () => {
    const entries = buildMentionEntries([
      { path: "chapters", is_dir: true },
      { path: "chapters/intro.tex", is_dir: false },
      { path: "main.tex", is_dir: false },
    ]);
    const items = acpMentionItems(entries, "intro");
    expect(items).toEqual([
      { id: "chapters/intro.tex", label: "intro.tex", kind: "file", path: "chapters/intro.tex", detail: "chapters" },
    ]);
    const all = acpMentionItems(entries, "");
    expect(all).toContainEqual({ id: "chapters", label: "chapters", kind: "folder", path: "chapters", detail: undefined });
    expect(all).toContainEqual({ id: "main.tex", label: "main.tex", kind: "file", path: "main.tex", detail: undefined });
  });
});
