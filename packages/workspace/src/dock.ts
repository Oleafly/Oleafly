import type { DragPoint } from "./drag";
import { contains, relativeRect, slotAlong, zoneAt, zoneRect, type Rect } from "./geometry";
import type { DropTarget, DropZone } from "./layout";

export const DROP_BAR_PX = 2;
export const DOCK_STRIP = "data-dock-strip";
export const DOCK_BODY = "data-dock-body";
const ITEM = "data-reorder-item";

export interface DockSize {
  width: number;
  height: number;
}

export interface StripProbe {
  groupId: string;
  box: Rect;
  tabs: Rect[];
}

export interface BodyProbe {
  groupId: string;
  box: Rect;
}

export interface DockDrop {
  target: DropTarget;
  indicator: Rect;
}

export interface DockGesture {
  over(point: DragPoint): boolean;
  hide(): void;
  drop(): void;
}

export interface DockOptions {
  minimum: DockSize;
  show: (indicator: Rect | null) => void;
  land: (target: DropTarget) => void;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

function insertEdge(tabs: readonly Rect[], index: number, box: Rect): number {
  if (index < tabs.length) return tabs[index].left;
  const last = tabs.at(-1);
  return last ? last.left + last.width : box.left;
}

export function stripDrop(probe: StripProbe, x: number, y: number, mark?: DockSize): DockDrop | null {
  const { groupId, box, tabs } = probe;
  if (!contains(box, x, y)) return null;
  const index = slotAlong(tabs, x, "x");
  const width = mark?.width ?? DROP_BAR_PX;
  const height = Math.min(mark?.height ?? box.height, box.height);
  return {
    target: { groupId, zone: "center", index },
    indicator: {
      left: clamp(insertEdge(tabs, index, box) - width / 2, box.left, box.left + box.width - width),
      top: box.top + (box.height - height) / 2,
      width,
      height,
    },
  };
}

export function splitFits(box: Rect, zone: DropZone, minimum: DockSize): boolean {
  if (zone === "center") return true;
  const part = zoneRect(box, zone);
  return zone === "left" || zone === "right" ? part.width >= minimum.width : part.height >= minimum.height;
}

export function bodyDrop(probe: BodyProbe, x: number, y: number, minimum?: DockSize): DockDrop | null {
  const { groupId, box } = probe;
  if (!contains(box, x, y)) return null;
  const nearest = zoneAt(box, x, y);
  const zone = minimum && !splitFits(box, nearest, minimum) ? "center" : nearest;
  return { target: { groupId, zone }, indicator: zoneRect(box, zone) };
}

export function dockGesture(root: HTMLElement, id: string, options: DockOptions): DockGesture {
  const origin = root.getBoundingClientRect();
  let own: string | null = null;
  let ownTabs = 0;
  let mark: DockSize | undefined;
  const strips: StripProbe[] = [];
  for (const strip of root.querySelectorAll<HTMLElement>(`[${DOCK_STRIP}]`)) {
    const groupId = strip.getAttribute(DOCK_STRIP) ?? "";
    const items = [...strip.querySelectorAll<HTMLElement>(`[${ITEM}]`)];
    const dragged = items.find((item) => item.getAttribute(ITEM) === id);
    if (dragged) {
      own = groupId;
      ownTabs = items.length;
      const { width, height } = dragged.getBoundingClientRect();
      mark = { width, height };
    }
    const tabs = items.filter((item) => item !== dragged).map((item) => relativeRect(item, origin));
    strips.push({ groupId, box: relativeRect(strip, origin), tabs });
  }
  const bodies: BodyProbe[] = [...root.querySelectorAll<HTMLElement>(`[${DOCK_BODY}]`)].map((body) => ({
    groupId: body.getAttribute(DOCK_BODY) ?? "",
    box: relativeRect(body, origin),
  }));
  let target: DropTarget | null = null;
  const place = (drop: DockDrop | null) => {
    target = drop?.target ?? null;
    options.show(drop?.indicator ?? null);
  };
  const overStrip = (x: number, y: number): boolean | null => {
    const strip = strips.find((candidate) => contains(candidate.box, x, y));
    if (!strip) return null;
    if (strip.groupId === own) {
      place(null);
      return false;
    }
    place(stripDrop(strip, x, y, mark));
    return true;
  };
  return {
    over(point) {
      const x = point.clientX - origin.left;
      const y = point.clientY - origin.top;
      const onStrip = overStrip(x, y);
      if (onStrip !== null) return onStrip;
      for (const body of bodies) {
        const drop = bodyDrop(body, x, y, options.minimum);
        if (!drop) continue;
        const stays = body.groupId === own && (drop.target.zone === "center" || ownTabs < 2);
        place(stays ? null : drop);
        return true;
      }
      place(null);
      return true;
    },
    hide: () => options.show(null),
    drop() {
      if (target) options.land(target);
    },
  };
}
