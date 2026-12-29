import type { LibraryEntry } from "@/components/library/library-items";
import { LIBRARY_ITEM } from "@/components/library/marquee-selection";
import { ROW_WINDOW_ITEM } from "@/hooks/use-row-window";

export interface Row {
  key: string;
  element: HTMLElement;
  box: DOMRect;
}

export interface FolderToggle {
  folder: string;
  opened: boolean;
  inside: ReadonlySet<string>;
}

export interface FolderSlide {
  folder: string;
  hidden: () => number | null;
  cover: (rows: readonly HTMLElement[]) => void;
  stop: () => void;
}

const TIMING = { duration: 320, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "both" } as const;
const LAYER_CLASS = "pointer-events-none absolute -inset-x-12 z-10 overflow-hidden px-12";

export function toggledFolder(before: readonly LibraryEntry[], after: readonly LibraryEntry[]): FolderToggle | null {
  const opened = after.length > before.length;
  const [long, short] = opened ? [after, before] : [before, after];
  const size = long.length - short.length;
  let start = 0;
  while (start < short.length && short[start].key === long[start].key) start += 1;
  const folder = long[start - 1];
  if (size === 0 || folder?.kind !== "folder") return null;
  const inside = long.slice(start, start + size);
  if (inside.some(({ depth }) => depth <= folder.depth)) return null;
  if (short.slice(start).some(({ key }, index) => key !== long[start + size + index].key)) return null;
  return { folder: folder.key, opened, inside: new Set(inside.map(({ key }) => key)) };
}

function copyOf({ element }: Row): Node {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.removeAttribute(LIBRARY_ITEM);
  copy.removeAttribute(ROW_WINDOW_ITEM);
  return copy;
}

function moveY(from: number, to: number): Keyframe[] {
  return [{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }];
}

export function slideFolder(
  toggle: FolderToggle,
  before: readonly Row[],
  after: readonly Row[],
  list: HTMLElement,
  scroller: HTMLElement,
  resumeAt: number | null,
): FolderSlide | null {
  const stage = list.parentElement;
  const isFolder = ({ key }: Row) => key === toggle.folder;
  const was = before.find(isFolder)?.box;
  const now = after.find(isFolder)?.box;
  const view = scroller.getBoundingClientRect();
  if (!stage || !was || !now || was.bottom <= view.top || was.bottom >= view.bottom) return null;

  const [withInside, without] = toggle.opened ? [after, before] : [before, after];
  const visible = Math.ceil((view.bottom - was.bottom) / was.height);
  const inside = withInside.filter(({ key }) => toggle.inside.has(key)).slice(0, visible);
  const below = without.slice(without.findIndex(isFolder) + 1).filter(({ box }) => box.top < view.bottom);
  const height = inside.length * was.height;
  if (height === 0) return null;

  const layer = document.createElement("div");
  layer.className = LAYER_CLASS;
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  layer.style.top = `${now.bottom - stage.getBoundingClientRect().top}px`;
  layer.style.height = `${view.bottom - was.bottom}px`;
  const sheet = document.createElement("div");
  sheet.append(...[...inside, ...below].map(copyOf));
  layer.append(sheet);
  stage.append(layer);

  const [from, to] = toggle.opened ? [Math.min(resumeAt ?? height, height), 0] : [Math.min(resumeAt ?? 0, height), height];
  const slide = sheet.animate(moveY(-from, -to), TIMING);
  const moving = [slide];
  const hiding: Animation[] = [];
  const covered = new Set<HTMLElement>();
  const cover = (rows: readonly HTMLElement[]) => {
    if (!layer.isConnected) return;
    const first = rows.findIndex((row) => row.getAttribute(LIBRARY_ITEM) === toggle.folder) + 1;
    for (const row of first === 0 ? [] : rows.slice(first)) {
      if (covered.has(row)) continue;
      covered.add(row);
      hiding.push(row.animate([{ opacity: 0 }, { opacity: 0 }], TIMING));
    }
  };
  cover(after.map(({ element }) => element));
  const shift = was.top - now.top;
  if (Math.abs(shift) > 1) moving.push(stage.animate(moveY(shift, 0), TIMING));
  for (const animation of moving) animation.pause();
  const frame = requestAnimationFrame(() => {
    for (const animation of moving) animation.play();
  });

  const stop = () => {
    cancelAnimationFrame(frame);
    slide.onfinish = null;
    for (const animation of [...moving, ...hiding]) animation.cancel();
    layer.remove();
  };
  slide.onfinish = stop;
  return {
    folder: toggle.folder,
    hidden: () => (layer.isConnected ? -new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42 : null),
    cover,
    stop,
  };
}
