import type { LibraryPlace } from "@oleafly/backend-port";
import { Component, type ReactNode, type RefObject } from "react";
import { type FolderSlide, type Row, slideFolder, toggledFolder } from "@/components/library/folder-slide";
import { folderKey, type LibraryEntry } from "@/components/library/library-items";
import { LIBRARY_ITEM } from "@/components/library/marquee-selection";
import { samePlace } from "@/lib/library-layout";
import { prefersReducedMotion } from "@/lib/reduced-motion";

export interface CollectionView {
  entries: readonly LibraryEntry[];
  place: LibraryPlace;
  workspaceIndex: number;
  searching: boolean;
}

type Props = Readonly<{
  view: CollectionView;
  listRef: RefObject<HTMLElement | null>;
  scrollRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}>;

const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
const SLIDE_PX = 28;
const STAGGERED = 8;

function itemsIn(list: HTMLElement | null): HTMLElement[] {
  return list ? [...list.querySelectorAll<HTMLElement>(`[${LIBRARY_ITEM}]`)] : [];
}

function rowsOf(items: readonly HTMLElement[]): Row[] {
  return items.map((element) => ({
    key: element.getAttribute(LIBRARY_ITEM) ?? "",
    element,
    box: element.getBoundingClientRect(),
  }));
}

function stagger(index: number, step: number): number {
  return Math.min(index, STAGGERED) * step;
}

function unfold(items: readonly HTMLElement[], from: DOMRect): void {
  items.forEach((item, index) => {
    const to = item.getBoundingClientRect();
    item.animate(
      [
        { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(0.82)`, opacity: 0 },
        { opacity: 1, offset: 0.4 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 420, delay: stagger(index, 16), easing: EASE, fill: "backwards" },
    );
  });
}

function slide(items: readonly HTMLElement[], direction: number): void {
  items.forEach((item, index) => {
    item.animate(
      [
        { transform: `translateX(${direction * SLIDE_PX}px)`, opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 280, delay: stagger(index, 12), easing: EASE, fill: "backwards" },
    );
  });
}

function appear(item: HTMLElement): void {
  item.animate(
    [
      { transform: "scale(0.96)", opacity: 0 },
      { transform: "none", opacity: 1 },
    ],
    { duration: 220, easing: "ease-out" },
  );
}

function settle(rows: readonly Row[], before: readonly Row[]): void {
  const boxes = new Map(before.map(({ key, box }) => [key, box]));
  for (const { key, element: item, box: to } of rows) {
    const from = boxes.get(key);
    if (!from) {
      appear(item);
      continue;
    }
    const x = from.x - to.x;
    const y = from.y - to.y;
    if (Math.abs(x) <= 1 && Math.abs(y) <= 1) continue;
    item.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { duration: 340, easing: EASE });
  }
}

function sameEntries(a: readonly LibraryEntry[], b: readonly LibraryEntry[]): boolean {
  return a === b || (a.length === b.length && a.every(({ key }, index) => key === b[index].key));
}

interface Before {
  rows: readonly Row[];
  slide: Readonly<{ folder: string; hidden: number | null }> | null;
}

export class CollectionMotion extends Component<Props> {
  private slide: FolderSlide | null = null;

  private stopSlide(): Before["slide"] {
    const { slide } = this;
    if (!slide) return null;
    const stopped = { folder: slide.folder, hidden: slide.hidden() };
    slide.stop();
    this.slide = null;
    return stopped;
  }

  override componentWillUnmount() {
    this.stopSlide();
  }

  override getSnapshotBeforeUpdate({ view: before }: Props): Before | null {
    const { view, listRef } = this.props;
    if (sameEntries(before.entries, view.entries)) return null;
    const slide = this.stopSlide();
    if (before.searching || view.searching) return null;
    const items = itemsIn(listRef.current);
    if (typeof items[0]?.animate !== "function" || prefersReducedMotion()) return null;
    return { rows: rowsOf(items), slide };
  }

  override componentDidUpdate({ view: before }: Props, _state: unknown, snapshot: Before | null) {
    const { view, listRef, scrollRef } = this.props;
    if (scrollRef.current && !samePlace(before.place, view.place)) scrollRef.current.scrollTop = 0;
    const items = itemsIn(listRef.current);
    if (!snapshot) {
      this.slide?.cover(items);
      return;
    }
    if (samePlace(before.place, view.place)) {
      const rows = rowsOf(items);
      const toggle = toggledFolder(before.entries, view.entries);
      if (!toggle) settle(rows, snapshot.rows);
      else if (listRef.current && scrollRef.current) {
        const resumeAt = snapshot.slide?.folder === toggle.folder ? snapshot.slide.hidden : null;
        this.slide = slideFolder(toggle, snapshot.rows, rows, listRef.current, scrollRef.current, resumeAt);
      }
      return;
    }
    if (before.place.workspace !== view.place.workspace) {
      slide(items, Math.sign(view.workspaceIndex - before.workspaceIndex) || 1);
      return;
    }
    const opened = snapshot.rows.find(({ key }) => view.place.folder !== null && key === folderKey(view.place.folder))?.box;
    if (opened) unfold(items, opened);
    else items.forEach(appear);
  }

  override render() {
    return this.props.children;
  }
}
