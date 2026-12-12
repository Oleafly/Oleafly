import { afterEach, describe, expect, it, vi } from "vitest";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import type { FileEntry } from "@/lib/tauri";
import { createChatPathResolver } from "./chat-path-resolver";

const TREE: FileEntry[] = [
  { path: "main.tex", is_dir: false },
  { path: "chapters", is_dir: true },
  { path: "chapters/intro.tex", is_dir: false },
  { path: "chapters/main.tex", is_dir: false },
  { path: "figures", is_dir: true },
  { path: "figures/plot.pdf", is_dir: false },
  { path: "appendix/notes.md", is_dir: false },
  { path: "drafts/notes.md", is_dir: false },
];

const ROOT = "/Users/ada/papers/thesis";

function resolver(root: string | null = ROOT) {
  const openFile = vi.fn(async () => undefined);
  const revealFolder = vi.fn();
  return { openFile, revealFolder, paths: createChatPathResolver({ tree: TREE, projectRoot: root, openFile, revealFolder }) };
}

afterEach(() => {
  resetDisplayHomes();
});

describe("createChatPathResolver", () => {
  it("resolves project-relative paths in the tree, with or without ./", () => {
    const { paths } = resolver();

    expect(paths.resolve("chapters/intro.tex")).toEqual({
      path: "chapters/intro.tex",
      kind: "file",
      absolutePath: `${ROOT}/chapters/intro.tex`,
    });
    expect(paths.resolve("./chapters/intro.tex")?.path).toBe("chapters/intro.tex");
    expect(paths.resolve(" main.tex ")?.path).toBe("main.tex");
  });

  it("resolves folders, with or without a trailing slash", () => {
    const { paths } = resolver();

    expect(paths.resolve("chapters")).toMatchObject({ path: "chapters", kind: "folder" });
    expect(paths.resolve("figures/")).toMatchObject({ path: "figures", kind: "folder" });
  });

  it("resolves an absolute path inside the project, also written from the home folder", () => {
    const { paths } = resolver();
    setDisplayHomes(["/Users/ada"]);

    expect(paths.resolve(`${ROOT}/figures/plot.pdf`)?.path).toBe("figures/plot.pdf");
    expect(paths.resolve("~/papers/thesis/chapters/intro.tex")?.path).toBe("chapters/intro.tex");
    expect(paths.resolve("/Users/ada/papers/other/main.tex")).toBeNull();
    expect(paths.resolve("/Users/ada/papers/thesis2/main.tex")).toBeNull();
  });

  it("leaves absolute paths alone without a project folder", () => {
    const { paths } = resolver(null);

    expect(paths.resolve(`${ROOT}/main.tex`)).toBeNull();
    expect(paths.resolve("main.tex")).toMatchObject({ path: "main.tex", absolutePath: undefined });
  });

  it("resolves a bare file name only when one file has it", () => {
    const { paths } = resolver();

    expect(paths.resolve("intro.tex")?.path).toBe("chapters/intro.tex");
    expect(paths.resolve("notes.md")).toBeNull();
    expect(paths.resolve("main.tex")?.path).toBe("main.tex");
    expect(paths.resolve("missing.tex")).toBeNull();
    expect(paths.resolve("")).toBeNull();
    expect(paths.resolve("../thesis/main.tex")).toBeNull();
  });

  it("matches Windows paths without regard to case or slash direction", () => {
    const paths = createChatPathResolver({ tree: TREE, projectRoot: String.raw`C:\Users\ada\thesis` });

    const target = paths.resolve(String.raw`c:\users\ada\thesis\chapters\intro.tex`);
    expect(target?.path).toBe("chapters/intro.tex");
    expect(target?.absolutePath).toBe(String.raw`C:\Users\ada\thesis\chapters\intro.tex`);
  });

  it("opens files through the project and reveals folders in Files", () => {
    const { paths, openFile, revealFolder } = resolver();

    paths.open({ path: "chapters/intro.tex", kind: "file" });
    paths.open({ path: "figures", kind: "folder" });

    expect(openFile).toHaveBeenCalledWith({ scope: "project", path: "chapters/intro.tex" });
    expect(revealFolder).toHaveBeenCalledWith("figures");
  });

  it("swallows a failed open so the chip never throws", async () => {
    const openFile = vi.fn(async () => {
      throw new Error("gone");
    });
    const paths = createChatPathResolver({ tree: TREE, projectRoot: ROOT, openFile });

    expect(() => paths.open({ path: "main.tex", kind: "file" })).not.toThrow();
    await Promise.resolve();
    expect(openFile).toHaveBeenCalled();
  });
});
