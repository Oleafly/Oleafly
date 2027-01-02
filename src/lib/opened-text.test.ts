import { Text } from "@codemirror/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  renameFile: vi.fn(),
  deleteFile: vi.fn(async () => ({ generation: 1 })),
  writeFileContent: vi.fn(async () => ({ generation: 1 })),
}));

vi.mock("@/lib/tauri", () => ({
  deleteFile: mocks.deleteFile,
  listFileTree: async () => ({ entries: [], truncated: false }),
  mcpSetActiveProject: async () => {},
  projectManifestHome: async () => "library",
  projectMutationGeneration: async () => 1,
  renameFile: mocks.renameFile,
  writeFileContent: mocks.writeFileContent,
}));
vi.mock("@/lib/cross-window", () => ({ notifyProjectFilesChanged: vi.fn() }));
vi.mock("@/store/compile", () => ({
  compileIsBusy: () => false,
  useCompileStore: { getState: () => ({ reset: vi.fn() }) },
}));
vi.mock("@/components/editor/wysiwyg/controller", () => ({
  flushWysiwygPendingEdits: vi.fn(),
  invalidateWysiwygProjectSession: vi.fn(),
}));

import { useFilesStore } from "@/store/files";
import { keepOthersEdits, lineChangesSinceOpened, startOpenedTexts } from "./opened-text";

const SIGNS = { added: "+", modified: "~", deleted: "-" };

function marksIn(path: string, doc: Text): string[] {
  return lineChangesSinceOpened.changes(path, doc).map(({ kind, line, lines }) => `${SIGNS[kind]}${line}x${lines}`);
}

function marks(path: string, text = useFilesStore.getState().files[path].content): string[] {
  return marksIn(path, Text.of(text.split("\n")));
}

function openProject(projectId: string, files: Record<string, string>): void {
  useFilesStore.setState({ projectId: null, files: {}, activePath: null, openTabs: [] });
  useFilesStore.setState({
    projectId,
    files: Object.fromEntries(Object.entries(files).map(([path, content]) => [path, { content, dirty: false }])),
    activePath: Object.keys(files)[0],
    openTabs: Object.keys(files),
  });
}

function write(path: string, content: string, dirty = true): void {
  useFilesStore.setState(({ files }) => ({ files: { ...files, [path]: { content, dirty } } }));
}

let stop: () => void;

beforeEach(() => {
  stop = startOpenedTexts();
  openProject("paper", { "main.tex": "one\ntwo\nthree", "parts/intro.tex": "Hello." });
});

afterEach(() => stop());

describe("lineChangesSinceOpened", () => {
  it("keeps the marks when the file is saved and drops them when the change is undone", () => {
    expect(marks("main.tex")).toEqual([]);
    write("main.tex", "one\ntwo!\nthree\nfour");
    expect(marks("main.tex")).toEqual(["~2x1", "+4x1"]);
    write("main.tex", "one\ntwo!\nthree\nfour", false);
    expect(marks("main.tex")).toEqual(["~2x1", "+4x1"]);
    write("main.tex", "one\ntwo\nthree");
    expect(marks("main.tex")).toEqual([]);
  });

  it("compares each file with its own text, from the moment that file was opened", () => {
    write("main.tex", "one\nthree");
    write("late.tex", "a\nb", false);
    write("late.tex", "a\nb\nc");
    expect(marks("main.tex")).toEqual(["-1x1"]);
    expect(marks("late.tex")).toEqual(["+3x1"]);
    expect(marks("parts/intro.tex")).toEqual([]);
    expect(marks("figure.pdf", "anything")).toEqual([]);
  });

  it("still knows the opened text after the tab is closed", () => {
    write("parts/intro.tex", "Hello.\nMore.", false);
    useFilesStore.getState().closeTab("parts/intro.tex");
    expect(marks("parts/intro.tex")).toEqual(["+2x1"]);
  });

  it("follows a renamed file and a renamed folder", async () => {
    write("main.tex", "one\ntwo\nthree\nfour", false);
    write("parts/intro.tex", "Hello!", false);
    mocks.renameFile.mockResolvedValueOnce("thesis.tex").mockResolvedValueOnce("chapters");
    await useFilesStore.getState().renameEntry("main.tex", "thesis.tex");
    await useFilesStore.getState().renameEntry("parts", "chapters");
    expect(marks("thesis.tex")).toEqual(["+4x1"]);
    expect(marks("chapters/intro.tex")).toEqual(["~1x1"]);
    write("main.tex", "a new file", false);
    expect(marks("main.tex")).toEqual([]);
  });

  it("starts again for a file that was deleted, and in another project", async () => {
    write("main.tex", "one", false);
    await useFilesStore.getState().deleteEntry("main.tex");
    write("main.tex", "one", false);
    expect(marks("main.tex")).toEqual([]);
    write("main.tex", "two");
    openProject("thesis", { "main.tex": "something else" });
    expect(marks("main.tex")).toEqual([]);
  });

  it("does not take the line endings of a shared document for changes", () => {
    expect(marksIn("main.tex", Text.of(["one\r", "two\r", "three"]))).toEqual([]);
    expect(marksIn("main.tex", Text.of(["one\r", "2\r", "three"]))).toEqual(["~2x1"]);
  });
});

describe("keepOthersEdits", () => {
  const onChange = vi.fn();

  beforeEach(() => {
    onChange.mockClear();
    return lineChangesSinceOpened.subscribe(onChange);
  });

  it("leaves a co-author's lines unmarked and my own marked", () => {
    write("main.tex", "one\ntwo\nmine");
    keepOthersEdits("paper", "main.tex", "one\ntwo\nmine", "theirs\none\ntwo\nmine");
    write("main.tex", "theirs\none\ntwo\nmine");
    expect(marks("main.tex")).toEqual(["~4x1"]);
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("ignores another project, a file that was never opened and an edit that changes nothing", () => {
    keepOthersEdits("thesis", "main.tex", "one\ntwo\nthree", "zero");
    keepOthersEdits("paper", "unknown.tex", "a", "b");
    keepOthersEdits("paper", "main.tex", "one\ntwo\nthree", "one\ntwo\nthree");
    expect(onChange).not.toHaveBeenCalled();
    expect(marks("main.tex")).toEqual([]);
  });
});
