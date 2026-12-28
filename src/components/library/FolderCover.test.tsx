// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BOOK_COLOR } from "@/components/library/Book";
import { FOLDER_LOOK_DEFAULTS } from "@/lib/folder-look";
import { FolderCover } from "./FolderCover";
import { FolderMark } from "./FolderMark";

function drawn(element: ReactElement): string {
  const { container } = render(element);
  const html = container.innerHTML.replaceAll(/_r_\w+_/g, "id");
  cleanup();
  return html;
}

describe.each([
  ["cover", (color: string) => <FolderCover name="PhD" color={color} projects={[]} look={FOLDER_LOOK_DEFAULTS} />],
  ["mark", (color: string) => <FolderMark color={color} projects={[]} />],
])("the %s of a folder", (_name, folder) => {
  it.each(["", "red", "#fff", "#1982c4, url(x)"])("uses the default color for %j", (color) => {
    expect(drawn(folder(color))).toBe(drawn(folder(DEFAULT_BOOK_COLOR)));
  });

  it("uses a color code", () => {
    expect(drawn(folder("#CFBAF0"))).toBe(drawn(folder("#cfbaf0")));
    expect(drawn(folder("#cfbaf0"))).not.toBe(drawn(folder(DEFAULT_BOOK_COLOR)));
  });
});

describe("the projects in a folder", () => {
  const projects = ["Thesis", "Internationalization", "Talk", "Poster", "Notes", "Slides"].map((name, index) => ({
    id: `p${index}`,
    name,
    color: "#cfbaf0",
    locked: index === 1,
  }));
  const LOOKS = (["curved", "flat"] as const).flatMap((folderShape) =>
    (["stacked", "bookshelf"] as const).map((folderContents) => ({ folderShape, folderContents })),
  );
  const cover = (name: string) => screen.getByRole("button", { name: `Open ${name}` });

  afterEach(cleanup);

  it.each(LOOKS)("open from a cover, and the front opens the folder: %o", (look) => {
    const onOpen = vi.fn();
    const onOpenProject = vi.fn();
    render(
      <FolderCover
        name="PhD"
        color="#a3c4f3"
        projects={projects}
        look={{ ...look, folderProjectNames: false }}
        openLabel="Open folder PhD"
        onOpen={onOpen}
        onOpenProject={onOpenProject}
        dimmedProjects={new Set(["p2"])}
      />,
    );
    expect(document.querySelectorAll("[data-folder-cover-name]")).toHaveLength(5);
    fireEvent.click(cover("Thesis"));
    expect(onOpenProject).toHaveBeenCalledWith("p0", expect.anything());
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open folder PhD" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(cover("Thesis")).toHaveAttribute("data-folder-project", "p0");
    expect(cover("Internationalization")).not.toHaveAttribute("data-folder-project");
    expect([cover("Talk"), cover("Thesis")].map(({ className }) => className.includes("opacity-35"))).toEqual([true, false]);
  });

  it.each([
    ["closed", false, "0"],
    ["closed", true, "0.88"],
    ["open", false, "1"],
    ["drop", false, "0"],
  ] as const)("show their names when they should: %s, always %s", (pose, folderProjectNames, opacity) => {
    const look = { ...FOLDER_LOOK_DEFAULTS, folderProjectNames };
    const { container } = render(<FolderCover name="PhD" color="#a3c4f3" projects={projects} look={look} pose={pose} />);
    const shown = container.querySelector<HTMLElement>("[data-folder-pose]");
    expect(shown?.dataset.folderPose).toBe(pose);
    expect(shown?.style.getPropertyValue("--cover-name")).toBe(opacity);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
