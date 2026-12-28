// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { FOLDER_LOOK_DEFAULTS, FOLDER_LOOK_STORAGE_KEYS, folderLookOf, readFolderLook } from "@/lib/folder-look";
import { useSettingsStore } from "@/store/settings";
import { FolderAppearanceTab } from "./FolderAppearance";

const look = () => folderLookOf(useSettingsStore.getState());
const option = (id: string) => screen.getByTestId(`settings-${id}`);

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.setState(FOLDER_LOOK_DEFAULTS);
});

describe("folder settings", () => {
  it("starts with curved, stacked folders that show names on hover", () => {
    render(<FolderAppearanceTab />);
    expect(look()).toEqual({
      folderShape: "curved",
      folderContents: "stacked",
      folderProjectNames: false,
    });
    for (const id of ["folderShape-curved", "folderContents-stacked"]) {
      expect(option(id)).toHaveAttribute("aria-pressed", "true");
    }
  });

  it("saves each choice, and shows it in the previews of the other settings", () => {
    render(<FolderAppearanceTab />);
    const before = option("folderShape-curved").innerHTML;
    fireEvent.click(option("folderContents-bookshelf"));
    fireEvent.click(screen.getByRole("switch", { name: "Always show project names on folders" }));
    expect(option("folderShape-curved").innerHTML).not.toBe(before);
    expect(readFolderLook((key) => localStorage.getItem(key))).toEqual({
      folderShape: "curved",
      folderContents: "bookshelf",
      folderProjectNames: true,
    });
  });

  it("shows five projects in every preview", () => {
    render(<FolderAppearanceTab />);
    expect(within(option("folderShape-flat")).getAllByText(/^(Introduction|Methods|Results|Defense slides|Poster)$/)).toHaveLength(5);
  });

  it("uses the default for a stored value it does not know", () => {
    const stored: Record<string, string> = { [FOLDER_LOOK_STORAGE_KEYS.folderShape]: "round" };
    expect(readFolderLook((key) => stored[key] ?? null)).toEqual(FOLDER_LOOK_DEFAULTS);
  });
});
