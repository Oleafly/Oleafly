import {
  activate,
  closeView,
  createLayout,
  FIRST_GROUP,
  group,
  groupOfView,
  groupsOf,
  moveView,
  openView,
  parseLayout,
  resizeSplit,
  type DropTarget,
  type GroupNode,
  type ViewState,
  type WorkspaceLayout,
} from "./layout";

export interface TabGroups {
  layout: WorkspaceLayout;
  focused: string;
}

const TAB: ViewState = { type: "tab" };

function focusOn(layout: WorkspaceLayout, focused: string): TabGroups {
  const groups = groupsOf(layout.root);
  return { layout, focused: groups.some((candidate) => candidate.id === focused) ? focused : groups[0].id };
}

export function tabGroups(ids: readonly string[], active: string | null): TabGroups {
  const views = Object.fromEntries(ids.map((id) => [id, TAB]));
  return { layout: createLayout(group(FIRST_GROUP, ids, active), views), focused: FIRST_GROUP };
}

export function soleGroup(groups: TabGroups): GroupNode | null {
  const { root } = groups.layout;
  return root.kind === "group" ? root : null;
}

export function tabsInOrder(groups: TabGroups): string[] {
  return groupsOf(groups.layout.root).flatMap((candidate) => candidate.views);
}

export function focusedTab(groups: TabGroups): string | null {
  return groupsOf(groups.layout.root).find((candidate) => candidate.id === groups.focused)?.active ?? null;
}

export function focusGroup(groups: TabGroups, groupId: string): TabGroups {
  if (groups.focused === groupId || !groupsOf(groups.layout.root).some((candidate) => candidate.id === groupId)) return groups;
  return { ...groups, focused: groupId };
}

export function addTab(groups: TabGroups, id: string): TabGroups {
  return focusOn(openView(groups.layout, id, TAB, { groupId: groups.focused, zone: "center" }), groups.focused);
}

export function activateTab(groups: TabGroups, id: string): TabGroups {
  const owner = groupOfView(groups.layout, id);
  if (!owner) return groups;
  const layout = activate(groups.layout, id);
  return layout === groups.layout && owner.id === groups.focused ? groups : { layout, focused: owner.id };
}

export function closeTab(groups: TabGroups, id: string): TabGroups {
  const before = groupsOf(groups.layout.root);
  const layout = closeView(groups.layout, id);
  if (layout === groups.layout) return groups;
  const after = groupsOf(layout.root);
  if (after.some((candidate) => candidate.id === groups.focused)) return { layout, focused: groups.focused };
  const index = Math.max(0, before.findIndex((candidate) => candidate.id === groups.focused));
  return { layout, focused: after[Math.min(index, after.length - 1)].id };
}

export function moveTab(groups: TabGroups, id: string, target: DropTarget, share?: number): TabGroups {
  const layout = moveView(groups.layout, id, target, share);
  if (layout === groups.layout) return groups;
  return focusOn(layout, groupOfView(layout, id)?.id ?? groups.focused);
}

export function reorderTab(groups: TabGroups, id: string, to: number): TabGroups {
  const owner = groupOfView(groups.layout, id);
  if (!owner) return groups;
  const from = owner.views.indexOf(id);
  const at = Math.max(0, Math.min(owner.views.length - 1, Math.trunc(to)));
  if (at === from) return groups;
  return moveTab(groups, id, { groupId: owner.id, zone: "center", index: at > from ? at + 1 : at });
}

export function resizeGroups(groups: TabGroups, splitId: string, weights: readonly number[]): TabGroups {
  const layout = resizeSplit(groups.layout, splitId, weights);
  return layout === groups.layout ? groups : { ...groups, layout };
}

export function reconcileTabGroups(groups: TabGroups, ids: readonly string[], active: string | null): TabGroups {
  const wanted = new Set(ids);
  let next = groups;
  for (const id of tabsInOrder(groups)) if (!wanted.has(id)) next = closeTab(next, id);
  const placed = new Set(tabsInOrder(next));
  for (const id of ids) if (!placed.has(id)) next = addTab(next, id);
  return active !== null && wanted.has(active) ? activateTab(next, active) : next;
}

export function parseTabGroups(value: unknown): TabGroups | null {
  if (typeof value !== "object" || value === null) return null;
  const { layout: raw, focused } = value as Record<string, unknown>;
  const layout = parseLayout(raw);
  return layout ? focusOn(layout, typeof focused === "string" ? focused : "") : null;
}
