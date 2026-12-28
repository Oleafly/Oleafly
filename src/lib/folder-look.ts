import { type Normalizers, optionValue, readAppearance, toggleValue } from "@/lib/text-appearance";

export const FOLDER_SHAPES = ["curved", "flat"] as const;
export const FOLDER_CONTENTS = ["stacked", "bookshelf"] as const;

export type FolderShape = (typeof FOLDER_SHAPES)[number];
export type FolderContents = (typeof FOLDER_CONTENTS)[number];

export interface FolderLook {
  folderShape: FolderShape;
  folderContents: FolderContents;
  folderProjectNames: boolean;
}

export const FOLDER_LOOK_DEFAULTS: FolderLook = {
  folderShape: "curved",
  folderContents: "stacked",
  folderProjectNames: false,
};

export const FOLDER_LOOK_STORAGE_KEYS: Readonly<Record<keyof FolderLook, string>> = {
  folderShape: "oleafly.folders.shape",
  folderContents: "oleafly.folders.contents",
  folderProjectNames: "oleafly.folders.projectNames",
};

const NORMALIZERS: Normalizers<FolderLook> = {
  folderShape: optionValue(FOLDER_SHAPES, FOLDER_LOOK_DEFAULTS.folderShape),
  folderContents: optionValue(FOLDER_CONTENTS, FOLDER_LOOK_DEFAULTS.folderContents),
  folderProjectNames: toggleValue(FOLDER_LOOK_DEFAULTS.folderProjectNames),
};

export function readFolderLook(read: (storageKey: string) => string | null): FolderLook {
  return readAppearance(NORMALIZERS, FOLDER_LOOK_STORAGE_KEYS, read);
}

export function folderLookOf({ folderShape, folderContents, folderProjectNames }: FolderLook): FolderLook {
  return { folderShape, folderContents, folderProjectNames };
}
