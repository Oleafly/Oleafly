import { useShallow } from "zustand/react/shallow";
import {
  isLeaf,
  type PaneId,
  type PaneNode,
  type PaneShown,
  paneVisibility,
  renderedChildren,
  usePaneLayoutStore,
} from "@/store/pane-layout";
import { useSettingsStore } from "@/store/settings";

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const WHOLE: Box = { left: 0, top: 0, right: 1, bottom: 1 };
const HOSTS: readonly PaneId[] = ["editor", "pdf", "assistant"];

function placePanes(node: PaneNode, shown: PaneShown, box: Box, boxes: Map<PaneId, Box>): void {
  if (isLeaf(node)) {
    boxes.set(node.pane, box);
    return;
  }
  const rendered = renderedChildren(node, shown);
  const sizes = rendered.map((child) => node.sizes[node.children.indexOf(child)] ?? 1);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const row = node.direction === "row";
  const end = row ? box.right : box.bottom;
  let at = row ? box.left : box.top;
  const unit = (end - at) / total;
  rendered.forEach((child, index) => {
    const to = index === rendered.length - 1 ? end : at + sizes[index] * unit;
    placePanes(child, shown, row ? { ...box, left: at, right: to } : { ...box, top: at, bottom: to }, boxes);
    at = to;
  });
}

export function sidebarTogglePane(layout: PaneNode, shown: PaneShown): PaneId | null {
  const boxes = new Map<PaneId, Box>();
  placePanes(layout, { ...shown, sidebar: true }, WHOLE, boxes);
  const sidebar = boxes.get("sidebar");
  if (!sidebar) return null;
  const highest = (touches: (box: Box) => boolean): PaneId | null => {
    let found: PaneId | null = null;
    let top = Number.POSITIVE_INFINITY;
    for (const pane of HOSTS) {
      const box = boxes.get(pane);
      if (!box || box.top >= Math.min(top, sidebar.bottom) || box.bottom <= sidebar.top || !touches(box)) continue;
      found = pane;
      top = box.top;
    }
    return found;
  };
  return highest((box) => box.left === sidebar.right) ?? highest((box) => box.right === sidebar.left);
}

export function useSidebarTogglePane(): PaneId | null {
  const layout = usePaneLayoutStore((state) => state.layout);
  const flags = useSettingsStore(
    useShallow((state) => ({
      viewMode: state.viewMode,
      showTree: state.showTree,
      assistantOpen: state.assistantOpen && !state.chatFloating,
      workspaceHidden: state.workspaceHidden,
      terminalOpen: state.terminalOpen,
    })),
  );
  return sidebarTogglePane(layout, paneVisibility(flags));
}
