import { tabGroups } from "@oleafly/workspace/tab-groups";
import { beforeEach, describe, expect, it } from "vitest";
import { editorGroupsStorageKey, hasStoredEditorGroups, selectEditorGroups, useEditorGroups } from "./editor-groups";

beforeEach(() => {
  localStorage.clear();
  useEditorGroups.setState({ projectId: null, groups: null });
});

describe("editor groups store", () => {
  it("starts with one strip and hands a project's groups only to that project", () => {
    expect(selectEditorGroups("paper")(useEditorGroups.getState())).toBeNull();

    const groups = tabGroups(["f:a.tex", "f:b.tex"], "f:a.tex");
    useEditorGroups.setState({ projectId: "paper", groups });

    expect(selectEditorGroups("paper")(useEditorGroups.getState())).toBe(groups);
    expect(selectEditorGroups("thesis")(useEditorGroups.getState())).toBeNull();
    expect(selectEditorGroups(null)(useEditorGroups.getState())).toBeNull();
  });

  it("keeps each project's saved layout under its own key", () => {
    expect(editorGroupsStorageKey("paper")).toBe("oleafly.editor.groups.paper");
    expect(hasStoredEditorGroups("paper")).toBe(false);

    localStorage.setItem(editorGroupsStorageKey("paper"), "{}");

    expect(hasStoredEditorGroups("paper")).toBe(true);
    expect(hasStoredEditorGroups("thesis")).toBe(false);
  });
});
