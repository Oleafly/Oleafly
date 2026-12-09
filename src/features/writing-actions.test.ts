import type { Finding } from "@oleafly/preflight";
import { DEFAULT_WRITING_SETTINGS } from "@oleafly/preflight/writing/settings";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePreflightStore } from "@/store/preflight";

const mocks = vi.hoisted(() => ({
  applyWritingFixes: vi.fn(),
  ignoreFinding: vi.fn(),
  updateWritingSettings: vi.fn(),
  notifyError: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  run: vi.fn(async () => {}),
}));

vi.mock("./writing-fixes", () => ({
  applyWritingFixes: mocks.applyWritingFixes,
  ignoreFinding: mocks.ignoreFinding,
  updateWritingSettings: mocks.updateWritingSettings,
}));
vi.mock("@/lib/toast", () => ({
  notifyError: mocks.notifyError,
  toast: { success: mocks.success, error: mocks.error, info: mocks.info },
}));

import { fixWritingFindings, ignoreFindingAndRerun, saveWritingSettings } from "./writing-actions";

const hint: Finding = {
  id: "color-only",
  lens: "a11y",
  severity: "info",
  title: { key: "rules.color-only.title" },
  detail: { key: "rules.color-only.detail" },
  fingerprint: "color-only:\\textcolor{",
};

beforeEach(() => {
  vi.clearAllMocks();
  usePreflightStore.setState({ run: mocks.run, report: null, running: false });
});

describe("ignoreFindingAndRerun", () => {
  it("ignores the finding and runs the check again", async () => {
    mocks.ignoreFinding.mockResolvedValueOnce(DEFAULT_WRITING_SETTINGS);
    await ignoreFindingAndRerun(hint);
    expect(mocks.ignoreFinding).toHaveBeenCalledWith(hint);
    expect(mocks.run).toHaveBeenCalledOnce();
  });

  it("says so when the ignore could not be saved, and does not run the check", async () => {
    const failure = new Error("read-only project");
    mocks.ignoreFinding.mockRejectedValueOnce(failure);
    await ignoreFindingAndRerun(hint);
    expect(mocks.notifyError).toHaveBeenCalledWith(
      "ignore Preflight finding",
      failure,
      "This finding could not be ignored. Try again.",
    );
    expect(mocks.run).not.toHaveBeenCalled();
  });
});

describe("saveWritingSettings", () => {
  it("runs the check again only when a report is showing and no run is in progress", async () => {
    mocks.updateWritingSettings.mockResolvedValue(DEFAULT_WRITING_SETTINGS);
    expect(await saveWritingSettings((current) => current)).toBe(true);
    expect(mocks.run).not.toHaveBeenCalled();
    usePreflightStore.setState({ report: {} as never, running: false });
    await saveWritingSettings((current) => current);
    expect(mocks.run).toHaveBeenCalledOnce();
  });

  it("reports a save that failed", async () => {
    const failure = new Error("disk full");
    mocks.updateWritingSettings.mockRejectedValueOnce(failure);
    expect(await saveWritingSettings((current) => current)).toBe(false);
    expect(mocks.notifyError).toHaveBeenCalledWith("save writing settings", failure, "The writing settings could not be saved.");
  });
});

describe("fixWritingFindings", () => {
  it("reports what it fixed, skipped and could not write, then runs the check again", async () => {
    mocks.applyWritingFixes.mockResolvedValueOnce({ applied: 2, skipped: 1, failedFiles: ["main.tex"] });
    await fixWritingFindings([hint]);
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(mocks.info).toHaveBeenCalledOnce();
    expect(mocks.run).toHaveBeenCalledOnce();
  });

  it("reports a fix that threw and still runs the check again", async () => {
    const failure = new Error("boom");
    mocks.applyWritingFixes.mockRejectedValueOnce(failure);
    await fixWritingFindings([hint]);
    expect(mocks.notifyError).toHaveBeenCalledWith("apply writing fixes", failure, expect.any(String));
    expect(mocks.run).toHaveBeenCalledOnce();
  });
});
