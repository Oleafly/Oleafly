import { FIRST_GROUP, groupsOf } from "@oleafly/workspace/groups";
import { tabsInOrder, type TabGroups } from "@oleafly/workspace/tab-groups";
import { beforeEach, describe, expect, it } from "vitest";
import { useDiffStore } from "@/store/diff";
import { editorGroupsStorageKey, selectEditorGroups, useEditorGroups } from "@/store/editor-groups";
import { useFilesStore } from "@/store/files";
import { useNoteTabsStore } from "@/store/note-tabs";
import { useSettingsStore } from "@/store/settings";
import { currentEditorTabs, editorTabKey } from "../editor-tabs";
import {
  dockEditorTab,
  EDITOR_GROUPS_VERSION,
  focusEditorGroup,
  reorderEditorGroupTab,
  restoreEditorGroups,
  splitEditorTab,
} from "./editor-group-engine";

const PROJECT = "paper";
const CLEAN = { content: "x\n", dirty: false };
const PATHS = ["a.tex", "b.tex", "c.tex", "d.tex", "e.tex"];

function groups(): TabGroups | null {
  return selectEditorGroups(PROJECT)(useEditorGroups.getState());
}

function held(): TabGroups {
  const current = groups();
  if (!current) throw new Error("no editor groups");
  return current;
}

function shape(): string[][] {
  const current = groups();
  return current ? groupsOf(current.layout.root).map((group) => group.views) : [currentEditorTabs().map(editorTabKey)];
}

function focusedGroup(): string {
  return groups()?.focused ?? FIRST_GROUP;
}

function activePath(): string | null {
  return useFilesStore.getState().activePath;
}

function stored(): unknown {
  const raw = localStorage.getItem(editorGroupsStorageKey(PROJECT));
  return raw === null ? null : JSON.parse(raw);
}

function seed(open: readonly string[] = ["a.tex", "b.tex", "c.tex"], active = "a.tex") {
  useFilesStore.setState({
    projectId: PROJECT,
    loading: false,
    files: Object.fromEntries(PATHS.map((path) => [path, CLEAN])),
    tree: PATHS.map((path) => ({ path, is_dir: false })),
    openTabs: [...open],
    tabOrder: Object.fromEntries(open.map((path, index) => [path, index + 1])),
    assistantTabs: [],
    activePath: active,
  });
}

function splitC(): string {
  dockEditorTab("f:c.tex", { groupId: FIRST_GROUP, zone: "right" });
  return focusedGroup();
}

beforeEach(() => {
  localStorage.clear();
  useEditorGroups.setState({ projectId: null, groups: null });
  useDiffStore.setState({ diffs: [], activeKey: null });
  useNoteTabsStore.setState({ tabs: [], active: null });
  useSettingsStore.setState({ notes: true });
  seed();
});

describe("editor groups", () => {
  it("splits on the first drop, and the focused group's tab becomes the active file", () => {
    const right = splitC();

    expect(right).not.toBe(FIRST_GROUP);
    expect(shape()).toEqual([["f:a.tex", "f:b.tex"], ["f:c.tex"]]);
    expect(activePath()).toBe("c.tex");
  });

  it("makes the focused group's tab the active file when another group takes focus", () => {
    const right = splitC();

    focusEditorGroup(FIRST_GROUP);
    expect(activePath()).toBe("a.tex");
    focusEditorGroup(right);
    expect(activePath()).toBe("c.tex");
  });

  it("activates a file in the group that holds it and focuses that group, instead of opening it twice", async () => {
    splitC();

    useFilesStore.getState().setActive("b.tex");
    expect(focusedGroup()).toBe(FIRST_GROUP);
    expect(groupsOf(held().layout.root)[0].active).toBe("f:b.tex");

    await useFilesStore.getState().openFile("c.tex");
    expect(shape()).toEqual([["f:a.tex", "f:b.tex"], ["f:c.tex"]]);
    expect(new Set(tabsInOrder(held())).size).toBe(tabsInOrder(held()).length);
  });

  it("opens new files in the focused group", async () => {
    const right = splitC();
    focusEditorGroup(FIRST_GROUP);

    await useFilesStore.getState().openFile("d.tex");
    expect(shape()).toEqual([["f:a.tex", "f:b.tex", "f:d.tex"], ["f:c.tex"]]);

    focusEditorGroup(right);
    await useFilesStore.getState().openFile("e.tex");
    expect(shape()).toEqual([["f:a.tex", "f:b.tex", "f:d.tex"], ["f:c.tex", "f:e.tex"]]);
    expect(activePath()).toBe("e.tex");
  });

  it("shows the next tab of the same group when the focused group's active tab closes", () => {
    splitC();
    focusEditorGroup(FIRST_GROUP);

    useFilesStore.getState().closeTab("a.tex");
    expect(focusedGroup()).toBe(FIRST_GROUP);
    expect(activePath()).toBe("b.tex");
    expect(shape()).toEqual([["f:b.tex"], ["f:c.tex"]]);
  });

  it("removes a group with its last tab, and keeps one strip in the group's order once one group is left", () => {
    splitC();
    reorderEditorGroupTab("f:b.tex", 0);
    expect(shape()).toEqual([["f:b.tex", "f:a.tex"], ["f:c.tex"]]);

    useFilesStore.getState().closeTab("c.tex");

    expect(groups()).toBeNull();
    expect(currentEditorTabs().map(editorTabKey)).toEqual(["f:b.tex", "f:a.tex"]);
    expect(activePath()).toBe("b.tex");
    expect(stored()).toBeNull();
  });

  it("never removes the last group when every tab closes", () => {
    splitC();
    useFilesStore.getState().closeTabs(["a.tex", "b.tex", "c.tex"]);

    expect(groups()).toBeNull();
    expect(activePath()).toBeNull();
    expect(shape()).toEqual([[]]);
  });

  it("splits a tab right and down from its own group", () => {
    splitEditorTab("f:b.tex", "right");
    expect(shape()).toEqual([["f:a.tex", "f:c.tex"], ["f:b.tex"]]);
    expect(held().layout.root).toMatchObject({ kind: "split", direction: "row" });

    splitEditorTab("f:a.tex", "bottom");
    expect(shape()).toEqual([["f:c.tex"], ["f:a.tex"], ["f:b.tex"]]);
    expect(activePath()).toBe("a.tex");
  });

  it("moves a tab into another group at the dropped place, so a file is in one group only", () => {
    const right = splitC();

    dockEditorTab("f:a.tex", { groupId: right, zone: "center", index: 0 });

    expect(shape()).toEqual([["f:b.tex"], ["f:a.tex", "f:c.tex"]]);
    expect(focusedGroup()).toBe(right);
    expect(activePath()).toBe("a.tex");
  });

  it("keeps a renamed file's tab in its place", () => {
    splitC();
    focusEditorGroup(FIRST_GROUP);
    useFilesStore.setState((s) => ({
      openTabs: s.openTabs.map((path) => (path === "a.tex" ? "intro.tex" : path)),
      activePath: "intro.tex",
    }));

    expect(shape()).toEqual([["f:intro.tex", "f:b.tex"], ["f:c.tex"]]);
    expect(focusedGroup()).toBe(FIRST_GROUP);
  });

  it("places diff and note tabs in groups like files", () => {
    const right = splitC();

    useDiffStore.getState().openDiff("a.tex", "working");
    expect(shape()).toEqual([["f:a.tex", "f:b.tex"], ["f:c.tex", "d:working:a.tex"]]);

    useNoteTabsStore.getState().open(PROJECT, "note-1");
    dockEditorTab("n:note-1", { groupId: FIRST_GROUP, zone: "center" });
    expect(shape()).toEqual([["f:a.tex", "f:b.tex", "n:note-1"], ["f:c.tex", "d:working:a.tex"]]);
    expect(useNoteTabsStore.getState().active).toBe("note-1");

    focusEditorGroup(right);
    expect(useDiffStore.getState().activeKey).toBe("working:a.tex");
    expect(useNoteTabsStore.getState().active).toBeNull();
  });

  it("saves the layout per project under a version, and leaves it alone while the project loads", () => {
    splitC();
    expect(stored()).toMatchObject({ v: EDITOR_GROUPS_VERSION, groups: { focused: focusedGroup() } });

    useFilesStore.setState({ loading: true, openTabs: [], activePath: null });

    expect(groups()).toBeNull();
    expect(stored()).toMatchObject({ v: EDITOR_GROUPS_VERSION });
  });

  it("brings the saved groups back when the project opens, without files that are gone", async () => {
    splitEditorTab("f:b.tex", "right");
    dockEditorTab("f:c.tex", { groupId: focusedGroup(), zone: "bottom" });
    expect(shape()).toEqual([["f:a.tex"], ["f:b.tex"], ["f:c.tex"]]);
    const saved = stored();

    useFilesStore.setState({ loading: true });
    seed(["a.tex"], "a.tex");
    useFilesStore.setState({ tree: ["a.tex", "c.tex"].map((path) => ({ path, is_dir: false })) });
    localStorage.setItem(editorGroupsStorageKey(PROJECT), JSON.stringify(saved));

    await restoreEditorGroups(PROJECT);

    expect(shape()).toEqual([["f:a.tex"], ["f:c.tex"]]);
    expect(activePath()).toBe("c.tex");
    expect(useFilesStore.getState().openTabs).toEqual(["a.tex", "c.tex"]);
  });

  it("keeps one strip for a project saved before groups or under another version", async () => {
    await restoreEditorGroups(PROJECT);
    expect(groups()).toBeNull();

    const other = { v: EDITOR_GROUPS_VERSION + 1, groups: {} };
    localStorage.setItem(editorGroupsStorageKey(PROJECT), JSON.stringify(other));
    await restoreEditorGroups(PROJECT);

    expect(groups()).toBeNull();
    expect(stored()).toEqual(other);
    expect(shape()).toEqual([["f:a.tex", "f:b.tex", "f:c.tex"]]);
  });
});
