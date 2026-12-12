import { useShallow } from "zustand/react/shallow";
import {
  isLeaf,
  nodeShown,
  panesOf,
  pathOf,
  paneVisibility,
  renderedChildren,
  type PaneNode,
  type PaneShown,
  usePaneLayoutStore,
} from "@/store/pane-layout";
import { useSettingsStore } from "@/store/settings";

function facesEdge(node: PaneNode, edge: "start" | "end", shown: PaneShown): boolean {
  if (isLeaf(node)) return node.pane === "assistant";
  if (node.direction === "column") {
    return node.children.some((child) => nodeShown(child, shown) && panesOf(child).includes("assistant") && facesEdge(child, edge, shown));
  }
  const rendered = renderedChildren(node, shown);
  const outer = edge === "start" ? rendered[0] : rendered.at(-1);
  return outer !== undefined && facesEdge(outer, edge, shown);
}

export function assistantBesideSidebar(layout: PaneNode, shown: PaneShown): boolean {
  if (!shown.assistant || shown.editor) return false;
  const visible: PaneShown = { ...shown, sidebar: true };
  const sidebar = pathOf(layout, "sidebar");
  const assistant = pathOf(layout, "assistant");
  if (!sidebar || !assistant) return false;
  let node: PaneNode = layout;
  let depth = 0;
  while (depth < sidebar.length && depth < assistant.length && sidebar[depth] === assistant[depth]) {
    if (isLeaf(node)) return false;
    node = node.children[sidebar[depth]];
    depth += 1;
  }
  if (isLeaf(node) || node.direction !== "row") return false;
  const rendered = renderedChildren(node, visible);
  const own = node.children[assistant[depth]];
  const at = rendered.indexOf(own);
  const from = rendered.indexOf(node.children[sidebar[depth]]);
  if (at < 0 || from < 0 || Math.abs(at - from) !== 1) return false;
  return facesEdge(own, at > from ? "start" : "end", visible);
}

export function useAssistantBesideSidebar(): boolean {
  const layout = usePaneLayoutStore((state) => state.layout);
  const floating = useSettingsStore((state) => state.chatFloating);
  const flags = useSettingsStore(
    useShallow((state) => ({
      viewMode: state.viewMode,
      showTree: state.showTree,
      assistantOpen: state.assistantOpen,
      workspaceHidden: state.workspaceHidden,
      terminalOpen: state.terminalOpen,
    })),
  );
  return !floating && assistantBesideSidebar(layout, paneVisibility(flags));
}
