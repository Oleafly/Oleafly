// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FolderToggle, type Row, slideFolder, toggledFolder } from "./folder-slide";
import type { LibraryEntry } from "./library-items";

const ROW = 80;
const VIEW = 400;

const folder = (id: string, depth = 0) => ({ kind: "folder", key: `folder:${id}`, folder: { id }, depth }) as LibraryEntry;
const project = (id: string, depth = 0) => ({ kind: "project", key: id, project: { id }, depth }) as LibraryEntry;

const CLOSED = [project("a"), folder("f"), folder("g"), project("z")];
const OPEN = [project("a"), folder("f"), folder("in", 1), project("deep", 2), project("b", 1), folder("g"), project("z")];

describe("toggledFolder", () => {
  it("finds the folder that opened or closed, with everything nested in it", () => {
    const inside = new Set(["folder:in", "deep", "b"]);
    expect(toggledFolder(CLOSED, OPEN)).toEqual({ folder: "folder:f", opened: true, inside });
    expect(toggledFolder(OPEN, CLOSED)).toEqual({ folder: "folder:f", opened: false, inside });
    const last = [project("a"), folder("g")];
    expect(toggledFolder(last, [...last, project("x", 1)])?.folder).toBe("folder:g");
  });

  it("leaves every other change to the usual motion", () => {
    expect(toggledFolder(CLOSED, CLOSED)).toBeNull();
    expect(toggledFolder(CLOSED, [project("new"), ...CLOSED])).toBeNull();
    expect(toggledFolder(CLOSED, CLOSED.slice(0, 2))).toBeNull();
    expect(toggledFolder(CLOSED, [...OPEN.slice(0, 5), project("z"), folder("g")])).toBeNull();
    expect(toggledFolder(CLOSED, [...CLOSED].reverse())).toBeNull();
    expect(toggledFolder([], CLOSED)).toBeNull();
  });
});

describe("slideFolder", () => {
  const started: { element: Element; frames: Keyframe[]; animation: { cancel: ReturnType<typeof vi.fn>; onfinish: (() => void) | null } }[] = [];
  let scroller: HTMLElement;
  let list: HTMLElement;

  function show(entries: readonly LibraryEntry[], top = 0): Row[] {
    list.replaceChildren(
      ...entries.map(({ key }) => {
        const row = document.createElement("div");
        row.setAttribute("data-library-item", key);
        row.setAttribute("data-row-window-item", "");
        row.textContent = key;
        return row;
      }),
    );
    return ([...list.children] as HTMLElement[]).map((element, index) => ({
      key: entries[index].key,
      element,
      box: new DOMRect(0, top + index * ROW, 500, ROW),
    }));
  }

  const layer = () => list.parentElement?.querySelector<HTMLElement>("[aria-hidden]") ?? null;
  const copies = () => [...(layer()?.firstElementChild?.children ?? [])].map(({ textContent }) => textContent);
  const sheetFrames = () => started.find(({ element }) => element === layer()?.firstElementChild)?.frames.map(({ transform }) => transform);
  const toggle = (opened: boolean) => (opened ? toggledFolder(CLOSED, OPEN) : toggledFolder(OPEN, CLOSED)) as FolderToggle;

  beforeEach(() => {
    started.length = 0;
    HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
      const animation = { cancel: vi.fn(), pause: vi.fn(), play: vi.fn(), onfinish: null };
      started.push({ element: this, frames, animation });
      return animation as unknown as Animation;
    } as typeof HTMLElement.prototype.animate;
    scroller = document.createElement("div");
    scroller.innerHTML = "<div><div></div></div>";
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 500, VIEW);
    list = scroller.firstElementChild?.firstElementChild as HTMLElement;
    document.body.append(scroller);
  });

  afterEach(() => {
    scroller.remove();
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
  });

  it("slides copies of the inside and of the rows below as one sheet, and cleans up at the end", () => {
    const before = show(CLOSED);
    const after = show(OPEN);
    slideFolder(toggle(true), before, after, list, scroller, null);
    expect(copies()).toEqual(["folder:in", "deep", "b", "folder:g", "z"]);
    expect(sheetFrames()).toEqual([`translateY(${-3 * ROW}px)`, "translateY(0px)"]);
    expect(layer()?.style.top).toBe(`${2 * ROW}px`);
    expect(layer()?.querySelector("[data-library-item], [data-row-window-item]")).toBeNull();
    expect(started.filter(({ frames }) => frames[0].opacity === 0).map(({ element }) => element.textContent)).toEqual(copies());

    const sheet = started.find(({ element }) => element === layer()?.firstElementChild);
    sheet?.animation.onfinish?.();
    expect(layer()).toBeNull();
    expect(started.every(({ animation }) => animation.cancel.mock.calls.length === 1)).toBe(true);
  });

  it("leaves rows that the list adds after the slide visible", () => {
    const slide = slideFolder(toggle(true), show(CLOSED), show(OPEN), list, scroller, null);
    started.find(({ element }) => element === layer()?.firstElementChild)?.animation.onfinish?.();
    started.length = 0;
    slide?.cover(show(OPEN).map(({ element }) => element));
    expect(started).toEqual([]);
  });

  it("goes back from where it is when the folder is closed again half way", () => {
    const before = show(OPEN);
    const after = show(CLOSED);
    slideFolder(toggle(false), before, after, list, scroller, 100);
    expect(copies()).toEqual(["folder:in", "deep", "b", "folder:g", "z"]);
    expect(sheetFrames()).toEqual(["translateY(-100px)", `translateY(${-3 * ROW}px)`]);
  });

  it("copies only what fits in the window, so a folder of hundreds stays fast", () => {
    const many = Array.from({ length: 500 }, (_, index) => project(`p${index}`, 1));
    const long = [...CLOSED.slice(0, 2), ...many, ...CLOSED.slice(2)];
    const before = show(CLOSED);
    slideFolder(toggledFolder(CLOSED, long) as FolderToggle, before, show(long), list, scroller, null);
    expect(copies()).toEqual(["p0", "p1", "p2", "folder:g", "z"]);
  });

  it("hides rows the list adds later, moves with a list that scrolled up, and skips a folder out of view", () => {
    const before = show(OPEN);
    const after = show(CLOSED, 50);
    const slide = slideFolder(toggle(false), before, after, list, scroller, null);
    const stage = started.find(({ element }) => element === list.parentElement);
    expect(stage?.frames[0].transform).toBe("translateY(-50px)");
    const late = document.createElement("div");
    list.append(late);
    const hidden = () => started.filter(({ element }) => element === late).length;
    slide?.cover([...list.children] as HTMLElement[]);
    slide?.cover([...list.children] as HTMLElement[]);
    expect(hidden()).toBe(1);
    slide?.stop();
    expect(layer()).toBeNull();
    expect(slide?.hidden()).toBeNull();

    const away = show(OPEN, 2 * VIEW);
    expect(slideFolder(toggle(false), away, show(CLOSED, 2 * VIEW), list, scroller, null)).toBeNull();
    expect(layer()).toBeNull();
  });
});
