import type { Finding } from "@oleafly/preflight";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesStore } from "@/store/files";
import { usePreflightStore } from "@/store/preflight";
import { applyWritingFixes, planWritingFixes } from "./writing-fixes";

const mocks = vi.hoisted(() => ({ applyReferencePlan: vi.fn(async () => [] as string[]) }));

vi.mock("@/lib/file-references/follow-rename", () => ({ applyReferencePlan: mocks.applyReferencePlan }));

function finding(from: number, to: number, insert: string, extra: Partial<Finding> = {}): Finding {
  return {
    id: "writing-test",
    lens: "writing",
    severity: "info",
    title: { key: "finding.ignore" },
    detail: { key: "finding.ignore" },
    from,
    to,
    fix: { label: { key: "fixes.insertSpace" }, edits: [{ from, to, insert }] },
    ...extra,
  };
}

describe("planWritingFixes", () => {
  it("groups fixes by file and skips one that overlaps an earlier fix", () => {
    const plan = planWritingFixes(
      [
        finding(5, 5, " "),
        finding(10, 12, "~"),
        finding(11, 13, "x"),
        finding(5, 5, "!"),
        finding(2, 3, "a", { file: "sections/intro.tex" }),
      ],
      "main.tex",
    );
    expect(plan.skipped).toBe(2);
    expect(plan.applied).toHaveLength(3);
    expect(plan.files.get("main.tex")).toEqual([
      { from: 5, to: 5, insert: " " },
      { from: 10, to: 12, insert: "~" },
    ]);
    expect(plan.files.get("sections/intro.tex")).toEqual([{ from: 2, to: 3, insert: "a" }]);
  });

  it("keeps a multi-file fix together or not at all", () => {
    const multi: Finding = {
      ...finding(0, 4, "\\Net{}"),
      fix: {
        label: { key: "fixes.insertSpace" },
        edits: [{ from: 0, to: 4, insert: "\\Net{}" }],
        otherFiles: [{ file: "other.tex", edits: [{ from: 7, to: 11, insert: "\\Net{}" }] }],
      },
    };
    const clash = finding(8, 9, "y", { file: "other.tex" });
    const plan = planWritingFixes([clash, multi], "main.tex");
    expect(plan.applied).toEqual([clash]);
    expect(plan.skipped).toBe(1);
    expect(plan.files.has("main.tex")).toBe(false);
  });

  it("ignores findings without a fix", () => {
    const plan = planWritingFixes([{ ...finding(1, 2, "x"), fix: undefined }], "main.tex");
    expect(plan.applied).toEqual([]);
    expect(plan.skipped).toBe(0);
  });
});

describe("applyWritingFixes", () => {
  beforeEach(() => {
    mocks.applyReferencePlan.mockClear();
    useFilesStore.setState({ projectId: "p1", activePath: "main.tex", mainDoc: "main.tex" });
  });

  it("applies fixes to the text the check read, not to what the editor holds now", async () => {
    usePreflightStore.setState({ sourceTexts: { "main.tex": "A net(CNN)" } });
    useFilesStore.setState({ files: { "main.tex": { content: "XA net(CNN)", dirty: true } } });
    await applyWritingFixes([finding(5, 5, " ")]);
    expect(mocks.applyReferencePlan).toHaveBeenCalledWith("p1", {
      files: [{ path: "main.tex", text: "A net(CNN)", edits: [{ from: 5, to: 5, insert: " " }], references: 1 }],
      references: 1,
    });
  });

  it("reports a file the check never read instead of guessing its text", async () => {
    usePreflightStore.setState({ sourceTexts: {} });
    const outcome = await applyWritingFixes([finding(5, 5, " ")]);
    expect(outcome).toEqual({ applied: 0, skipped: 0, failedFiles: ["main.tex"] });
  });

  it("counts a fix as failed when its file changed after the check", async () => {
    usePreflightStore.setState({ sourceTexts: { "main.tex": "A net(CNN)" } });
    mocks.applyReferencePlan.mockResolvedValueOnce(["main.tex"]);
    const outcome = await applyWritingFixes([finding(5, 5, " ")]);
    expect(outcome).toEqual({ applied: 0, skipped: 0, failedFiles: ["main.tex"] });
  });
});
