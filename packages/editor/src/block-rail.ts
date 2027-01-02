export const EDITOR_BLOCK_RAILS = ["off", "block", "blockAndParent"] as const;

export type EditorBlockRail = (typeof EDITOR_BLOCK_RAILS)[number];
