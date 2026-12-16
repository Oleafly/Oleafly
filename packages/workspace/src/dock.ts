import type { DragPoint } from "./drag";
import { clamp, clipRect, contains, markRect, placeAlong, relativeRect, zoneAt, zoneRect, type Rect } from "./geometry";
import type { DropTarget, DropZone } from "./layout";

export const DOCK_STRIP = "data-dock-strip";
export const DOCK_BODY = "data-dock-body";
const ITEM = "data-reorder-item";
const TAB_GAP_PX = 4;
const MIN_TAB_PX = 12;
const NEW_TAB_PX = 128;

export interface DockSize {
  width: number;
  height: number;
}

export interface StripProbe {
  groupId: string;
  box: Rect;
  tabs: Rect[];
  own: number;
}

export interface BodyProbe {
  groupId: string;
  box: Rect;
}

export interface DockDrop {
  target: DropTarget;
  indicator: Rect | null;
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

export function probeStrip(strip: HTMLElement, groupId: string, attribute: string, id: string, origin: DOMRect): StripProbe {
  const items = [...strip.querySelectorAll<HTMLElement>(`[${attribute}]`)];
  const box = relativeRect(strip, origin);
  const list = items[0]?.parentElement;
  const shown = list ? clipRect(relativeRect(list, origin), box) : box;
  return {
    groupId,
    box,
    tabs: items.map((item) => clipRect(relativeRect(item, origin), shown)),
    own: items.findIndex((item) => item.getAttribute(attribute) === id),
  };
}

function afterLast({ box, tabs }: StripProbe, size: DockSize | undefined): Rect {
  const end = box.left + box.width;
  const last = tabs.at(-1);
  const left = last ? clamp(last.left + last.width + TAB_GAP_PX, box.left, end - MIN_TAB_PX) : box.left;
  const height = Math.min(size?.height ?? box.height, box.height);
  return {
    left,
    top: last?.top ?? box.top + (box.height - height) / 2,
    width: Math.min(size?.width ?? NEW_TAB_PX, end - left),
    height: last?.height ?? height,
  };
}

export function stripDrop(probe: StripProbe, x: number, y: number, size?: DockSize): DockDrop | null {
  const { groupId, box, tabs, own } = probe;
  if (!contains(box, x, y)) return null;
  const under = placeAlong(tabs, x);
  const place = own < 0 ? under : Math.min(under, tabs.length - 1);
  const index = own >= 0 && place > own ? place + 1 : place;
  return {
    target: { groupId, zone: "center", index },
    indicator: place === own ? null : (tabs[place] ?? afterLast(probe, size)),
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
  return { target: { groupId, zone }, indicator: markRect(zoneRect(box, zone)) };
}

export function dockGesture(root: HTMLElement, id: string, options: DockOptions): DockGesture {
  const origin = root.getBoundingClientRect();
  const strips = [...root.querySelectorAll<HTMLElement>(`[${DOCK_STRIP}]`)].map((strip) =>
    probeStrip(strip, strip.getAttribute(DOCK_STRIP) ?? "", ITEM, id, origin),
  );
  const home = strips.find((strip) => strip.own >= 0);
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
    if (strip === home) {
      place(null);
      return false;
    }
    place(stripDrop(strip, x, y, home?.tabs[home.own]));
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
        const stays = body.groupId === home?.groupId && (drop.target.zone === "center" || home.tabs.length < 2);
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
