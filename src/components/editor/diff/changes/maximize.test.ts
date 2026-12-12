import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useDiffStore } from "@/store/diff";
import { readWorkspaceLayout, restoreWorkspaceLayout } from "@/lib/workspace-layout";
import { useSettingsStore } from "@/store/settings";
import { maximizeDiff, restoreDiff } from "./maximize";

const KEY = "changes:chat:c1";
const START = { showTree: true, assistantOpen: true, terminalOpen: true, workspaceHidden: false, viewMode: "split" } as const;

function panes() {
  const { showTree, assistantOpen, terminalOpen, workspaceHidden, viewMode } = useSettingsStore.getState();
  return { showTree, assistantOpen, terminalOpen, workspaceHidden, viewMode };
}

beforeEach(() => {
  useSettingsStore.setState(START);
  useDiffStore.setState({ diffs: [], activeKey: null, maximized: null });
});

afterEach(() => {
  restoreDiff();
});

describe("maximizeDiff", () => {
  it("shows the assistant alone, without the sidebar or terminal, and restores the panes on the second press", () => {
    maximizeDiff(KEY);
    expect(panes()).toEqual({ showTree: false, assistantOpen: true, terminalOpen: false, workspaceHidden: true, viewMode: "split" });
    expect(useDiffStore.getState().maximized?.key).toBe(KEY);
    restoreDiff();
    expect(panes()).toEqual(START);
    expect(useDiffStore.getState().maximized).toBeNull();
  });

  it("restores only for the Diff that maximized", () => {
    maximizeDiff(KEY);
    restoreDiff("changes:chat:c2");
    expect(useDiffStore.getState().maximized?.key).toBe(KEY);
    restoreDiff(KEY);
    expect(panes()).toEqual(START);
  });

  it("keeps the first saved layout when maximize is pressed again", () => {
    maximizeDiff(KEY);
    maximizeDiff("changes:chat:c2");
    expect(useDiffStore.getState().maximized?.key).toBe(KEY);
    restoreDiff();
    expect(panes()).toEqual(START);
  });

  it("stays maximized while settings other than the panes change", () => {
    maximizeDiff(KEY);
    useSettingsStore.setState({ editorFontSize: 21, viewMode: "editor" });
    expect(useDiffStore.getState().maximized?.key).toBe(KEY);
    restoreDiff();
    expect(panes()).toEqual({ ...START, viewMode: "editor" });
  });

  it("leaves the project's saved layout alone", () => {
    const stop = restoreWorkspaceLayout("maximize-project");
    try {
      useSettingsStore.setState(START);
      const saved = readWorkspaceLayout("maximize-project");
      expect(saved).toMatchObject({ showTree: true, workspaceHidden: false });
      maximizeDiff(KEY);
      expect(readWorkspaceLayout("maximize-project")).toEqual(saved);
      restoreDiff();
      expect(readWorkspaceLayout("maximize-project")).toEqual(saved);
    } finally {
      stop();
    }
  });

  it("forgets the saved layout once the user changes a pane meanwhile", () => {
    maximizeDiff(KEY);
    useSettingsStore.setState({ workspaceHidden: false });
    expect(useDiffStore.getState().maximized).toBeNull();
    restoreDiff();
    expect(panes()).toMatchObject({ workspaceHidden: false, showTree: false, terminalOpen: false });
  });
});
