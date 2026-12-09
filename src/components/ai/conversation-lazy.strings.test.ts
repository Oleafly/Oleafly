import { describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { LazySessionTranscriptDialog, LazySubagentActivity } from "./conversation-lazy";

vi.mock("@/components/ai/SubagentActivity", () => ({ SubagentActivity: () => null }));
vi.mock("@/components/ai/activity/SessionTranscriptDialog", () => ({ SessionTranscriptDialog: () => null }));

describe("lazy parts that draw work rows", () => {
  it.each([
    ["subagent activity", LazySubagentActivity],
    ["session transcript", LazySessionTranscriptDialog],
  ])("loads the work log strings with the %s", async (_name, part) => {
    i18n.removeResourceBundle("en", "worklog");

    await part.preload();

    expect(i18n.hasResourceBundle("en", "worklog")).toBe(true);
  });
});
