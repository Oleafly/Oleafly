import { beforeEach, describe, expect, it } from "vitest";
import { useDiffStore } from "@/store/diff";
import { useFilesStore } from "@/store/files";
import { useLinkedTabsStore } from "@/store/linked-tabs";
import { useNoteTabsStore } from "@/store/note-tabs";
import { useSettingsStore } from "@/store/settings";
import { closeEditorTabsAround, focusEditorTabKey, frontTabKey, stepEditorTab, tabsToClose } from "./editor-tab-actions";
import {
  closeAllEditorTabs,
  closeEditorTab,
  closeAssistantTabs,
  currentEditorTabs,
  editorTabKey,
  editorTabs,
  frontFilePath,
  openAssistantTabs,
  openLinkedFile,
  reorderEditorTabs,
} from "./editor-tabs";

const CLEAN = { content: "x\n", dirty: false };

function seedStrip() {
  useFilesStore.setState({
    projectId: "project",
    files: { "a.tex": CLEAN, "b.tex": CLEAN, "c.tex": CLEAN },
    openTabs: ["a.tex", "b.tex", "c.tex"],
    tabOrder: { "a.tex": 1, "b.tex": 3, "c.tex": 5 },
    assistantTabs: ["b.tex", "c.tex"],
    activePath: "a.tex",
  });
  useDiffStore.setState({
    diffs: [
      { path: "a.tex", side: "working", order: 2 },
      { path: "refs.bib", side: "staged", order: 4 },
    ],
    activeKey: null,
  });
}

function stripKeys(): string[] {
  return currentEditorTabs().map(editorTabKey);
}

beforeEach(seedStrip);

describe("diff tabs across projects", () => {
  it("opens another project without the diff tabs of the one before", () => {
    useFilesStore.setState({ projectId: "project-a", openTabs: ["main.tex"], tabOrder: { "main.tex": 1 }, activePath: "main.tex" });
    useDiffStore.getState().openDiff("main.tex", "working");
    expect(currentEditorTabs().map(editorTabKey)).toContain("d:working:main.tex");

    useFilesStore.setState({ projectId: "project-b", openTabs: ["main.typ"], tabOrder: { "main.typ": 2 }, activePath: "main.typ" });

    expect(currentEditorTabs().map(editorTabKey)).toEqual(["f:main.typ"]);
    expect(useDiffStore.getState().activeKey).toBeNull();
  });
});

describe("editor tab strip order", () => {
  it("interleaves files and diffs by open order, with unstamped files first", () => {
    expect(stripKeys()).toEqual([
      "f:a.tex",
      "d:working:a.tex",
      "f:b.tex",
      "d:staged:refs.bib",
      "f:c.tex",
    ]);
    expect(editorTabs(["late.tex", "early.tex"], { "late.tex": 9 }, []).map((tab) => tab.id)).toEqual([
      "early.tex",
      "late.tex",
    ]);
  });

  it("picks the tabs to close around an anchor in the order the strip shows", () => {
    const tabs = currentEditorTabs();
    const keys = (scope: Parameters<typeof tabsToClose>[2]) =>
      tabsToClose(tabs, "f:b.tex", scope).map(editorTabKey);

    expect(keys("others")).toEqual(["f:a.tex", "d:working:a.tex", "d:staged:refs.bib", "f:c.tex"]);
    expect(keys("left")).toEqual(["f:a.tex", "d:working:a.tex"]);
    expect(keys("right")).toEqual(["d:staged:refs.bib", "f:c.tex"]);
    expect(keys("all")).toHaveLength(5);
    expect(tabsToClose(tabs, "f:missing.tex", "all")).toEqual([]);
  });
});

describe("closing editor tabs together", () => {
  it("closes the others and brings the anchor forward when the visible tab closed", () => {
    closeEditorTabsAround("f:b.tex", "others");

    expect(stripKeys()).toEqual(["f:b.tex"]);
    expect(useFilesStore.getState().activePath).toBe("b.tex");
    expect(useFilesStore.getState().assistantTabs).toEqual(["b.tex"]);
  });

  it("closes to the left of a diff tab, including files and diffs", () => {
    useDiffStore.setState({ activeKey: "working:a.tex" });

    closeEditorTabsAround("d:staged:refs.bib", "left");

    expect(stripKeys()).toEqual(["d:staged:refs.bib", "f:c.tex"]);
    expect(useDiffStore.getState().activeKey).toBe("staged:refs.bib");
  });

  it("closes to the right and leaves the visible tab alone when it stays open", () => {
    closeEditorTabsAround("f:b.tex", "right");

    expect(stripKeys()).toEqual(["f:a.tex", "d:working:a.tex", "f:b.tex"]);
    expect(useFilesStore.getState().activePath).toBe("a.tex");
    expect(useFilesStore.getState().assistantTabs).toEqual(["b.tex"]);
  });

  it("closes every tab from the menu and from the palette", () => {
    closeEditorTabsAround("f:b.tex", "all");
    expect(stripKeys()).toEqual([]);
    expect(useFilesStore.getState().activePath).toBeNull();

    seedStrip();
    closeAllEditorTabs();
    expect(stripKeys()).toEqual([]);
    expect(useDiffStore.getState().diffs).toEqual([]);
  });

  it("closes only the files the assistant opened", () => {
    useFilesStore.setState({ activePath: "c.tex" });
    expect(openAssistantTabs()).toEqual(["b.tex", "c.tex"]);

    closeAssistantTabs();

    expect(stripKeys()).toEqual(["f:a.tex", "d:working:a.tex", "d:staged:refs.bib"]);
    expect(useFilesStore.getState()).toMatchObject({ activePath: "a.tex", assistantTabs: [] });
    expect(openAssistantTabs()).toEqual([]);
  });

  it("closes several diffs and drops focus from a closed one", () => {
    useDiffStore.setState({ activeKey: "staged:refs.bib" });

    useDiffStore.getState().closeDiffs(["staged:refs.bib", "working:a.tex"]);

    expect(useDiffStore.getState()).toMatchObject({ diffs: [], activeKey: null });
  });
});

describe("personal note tabs in the strip", () => {
  beforeEach(() => {
    useNoteTabsStore.setState({
      tabs: [
        { id: "note-a", projectId: "project", order: 6 },
        { id: "note-b", projectId: "elsewhere", order: 7 },
      ],
      active: null,
      markdown: {},
    });
  });

  it("orders note tabs with the others and keeps other projects' notes out", () => {
    expect(stripKeys()).toEqual(["f:a.tex", "d:working:a.tex", "f:b.tex", "d:staged:refs.bib", "f:c.tex", "n:note-a"]);
    expect(editorTabs([], {}, [], [{ id: "x", projectId: "p", order: 1 }])).toEqual([{ kind: "note", id: "x", order: 1 }]);
  });

  it("closes a focused note tab and gives focus back to the anchor file", () => {
    useNoteTabsStore.getState().setActive("note-a");
    closeEditorTabsAround("f:b.tex", "right");
    expect(useNoteTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(["note-b"]);
    expect(useNoteTabsStore.getState().active).toBeNull();
    expect(useFilesStore.getState().activePath).toBe("b.tex");
  });

  it("focuses a note tab that stays open when the visible note closes", () => {
    useNoteTabsStore.setState({
      tabs: [
        { id: "note-a", projectId: "project", order: 6 },
        { id: "note-c", projectId: "project", order: 8 },
      ],
      active: "note-c",
    });
    closeEditorTabsAround("n:note-a", "right");
    expect(useNoteTabsStore.getState().active).toBe("note-a");
  });

  it("closes a single note tab", () => {
    closeEditorTab({ kind: "note", id: "note-a", order: 6 });
    expect(useNoteTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(["note-b"]);
  });

  it("reorders files, diffs and notes together and leaves other projects' notes alone", () => {
    reorderEditorTabs(["n:note-a", "f:c.tex", "d:staged:refs.bib", "f:a.tex", "d:working:a.tex", "f:b.tex"]);
    expect(stripKeys()).toEqual(["n:note-a", "f:c.tex", "d:staged:refs.bib", "f:a.tex", "d:working:a.tex", "f:b.tex"]);
    expect(useNoteTabsStore.getState().tabs.find((tab) => tab.id === "note-b")?.order).toBe(7);
  });

  it("closes every tab, notes included", () => {
    closeAllEditorTabs();
    expect(useNoteTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(["note-b"]);
    expect(useFilesStore.getState().openTabs).toEqual([]);
  });
});

describe("the file in front of the editor", () => {
  it("is the active file, the file of a diff in front, and none while a personal note is in front", () => {
    expect(frontFilePath()).toBe("a.tex");

    useDiffStore.setState({ activeKey: "staged:refs.bib" });
    expect(frontFilePath()).toBe("refs.bib");

    useDiffStore.setState({ activeKey: null });
    useNoteTabsStore.setState({ tabs: [{ id: "note-1", projectId: "project", order: 9 }], active: "note-1" });
    const notes = useSettingsStore.getState().notes;
    useSettingsStore.setState({ notes: true });
    expect(frontFilePath()).toBeNull();
    useSettingsStore.setState({ notes: false });
    expect(frontFilePath()).toBe("a.tex");
    useSettingsStore.setState({ notes });
    useNoteTabsStore.setState({ tabs: [], active: null });
  });
});

describe("linked folder tabs", () => {
  beforeEach(() => {
    useLinkedTabsStore.setState({
      tabs: [{ id: "r1/old.md", projectId: "elsewhere", rootId: "r1", relativePath: "old.md", order: 0 }],
      active: null,
    });
    useNoteTabsStore.setState({ tabs: [], active: null });
  });

  it("opens one tab per linked file in this project, in front of the file and diff behind it", () => {
    useDiffStore.setState({ activeKey: "staged:refs.bib" });
    openLinkedFile("r1", "refs/notes.md");
    openLinkedFile("r1", "refs/notes.md");
    expect(stripKeys().filter((key) => key.startsWith("l:"))).toEqual(["l:r1/refs/notes.md"]);
    expect(stripKeys().at(-1)).toBe("l:r1/refs/notes.md");
    expect(useDiffStore.getState().activeKey).toBeNull();
    expect(frontTabKey()).toBe("l:r1/refs/notes.md");
    expect(frontFilePath()).toBeNull();
    expect(useFilesStore.getState().openTabs).toEqual(["a.tex", "b.tex", "c.tex"]);
  });

  it("gives the front back to a file, a diff or a note picked after it", () => {
    openLinkedFile("r1", "data.csv");
    useFilesStore.getState().setActive("b.tex");
    expect(frontTabKey()).toBe("f:b.tex");

    focusEditorTabKey("l:r1/data.csv");
    expect(frontTabKey()).toBe("l:r1/data.csv");
    useDiffStore.getState().setActiveDiff("working:a.tex");
    expect(frontTabKey()).toBe("d:working:a.tex");

    focusEditorTabKey("l:r1/data.csv");
    useDiffStore.getState().openDiff("refs.bib", "staged");
    expect(useLinkedTabsStore.getState().active).toBeNull();

    focusEditorTabKey("l:r1/data.csv");
    useNoteTabsStore.getState().open("project", "note-z");
    expect(useLinkedTabsStore.getState().active).toBeNull();
  });

  it("reorders and closes linked tabs with the others, and leaves other projects' tabs alone", () => {
    openLinkedFile("r1", "x.md");
    reorderEditorTabs(["l:r1/x.md", "f:a.tex", "d:working:a.tex", "f:b.tex", "d:staged:refs.bib", "f:c.tex"]);
    expect(stripKeys()[0]).toBe("l:r1/x.md");
    closeEditorTab({ kind: "linked", id: "r1/x.md", linked: useLinkedTabsStore.getState().tabs[1], order: 0 });
    expect(useLinkedTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(["r1/old.md"]);
    openLinkedFile("r1", "y.md");
    closeAllEditorTabs();
    expect(useLinkedTabsStore.getState()).toMatchObject({ tabs: [{ id: "r1/old.md" }], active: null });
  });

  it("opens nothing outside a project", () => {
    useFilesStore.setState({ projectId: null });
    openLinkedFile("r1", "x.md");
    expect(useLinkedTabsStore.getState().tabs).toHaveLength(1);
  });
});

describe("stepping through the tabs", () => {
  it("goes on to the next tab of any kind, and round at the ends", () => {
    const seen = Array.from({ length: 5 }, () => {
      stepEditorTab(1);
      return frontTabKey();
    });
    expect(seen).toEqual(["d:working:a.tex", "f:b.tex", "d:staged:refs.bib", "f:c.tex", "f:a.tex"]);
    stepEditorTab(-1);
    expect(frontTabKey()).toBe("f:c.tex");
  });

  it("stays put with a single tab, or none", () => {
    useDiffStore.setState({ diffs: [], activeKey: null });
    useFilesStore.setState({ openTabs: ["a.tex"] });
    stepEditorTab(1);
    expect(frontTabKey()).toBe("f:a.tex");
    useFilesStore.setState({ openTabs: [], activePath: null });
    stepEditorTab(1);
    expect(frontTabKey()).toBeNull();
  });
});
