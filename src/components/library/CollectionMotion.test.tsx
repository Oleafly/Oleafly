// @vitest-environment jsdom
import type { LibraryPlace } from "@oleafly/backend-port";
import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CollectionView, CollectionMotion } from "./CollectionMotion";
import type { LibraryEntry } from "./library-items";

const ROW = 80;
const folder = (id: string) => ({ kind: "folder", key: `folder:${id}`, folder: { id }, depth: 0 }) as LibraryEntry;
const project = (id: string, depth = 0) => ({ kind: "project", key: id, project: { id }, depth }) as LibraryEntry;

const CLOSED = [folder("f"), project("y"), project("z")];
const OPEN = [folder("f"), project("a", 1), project("b", 1), project("y"), project("z")];

let running: { element: Element; frames: Keyframe[]; animation: { onfinish: (() => void) | null } }[] = [];

const MAIN: LibraryPlace = { workspace: "main", folder: null };

function Rows({
  entries,
  shown = entries.length,
  searching = false,
  place = MAIN,
  workspaceIndex = 0,
}: Readonly<
  { entries: LibraryEntry[]; shown?: number } & Partial<Pick<CollectionView, "searching" | "place" | "workspaceIndex">>
>) {
  const listRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const view: CollectionView = { entries, place, workspaceIndex, searching };
  return (
    <div ref={scrollRef} data-testid="scroller">
      <CollectionMotion view={view} listRef={listRef} scrollRef={scrollRef}>
        <div>
          <div ref={listRef}>
            {entries.slice(0, shown).map(({ key }) => (
              <div key={key} data-library-item={key} />
            ))}
          </div>
        </div>
      </CollectionMotion>
    </div>
  );
}

const hidden = () =>
  running.filter(({ frames }) => frames.every(({ opacity }) => opacity === 0)).map(({ element }) => element.getAttribute("data-library-item"));
const moves = () =>
  running.map(({ element, frames }) => [element.getAttribute("data-library-item"), frames[0].transform]);
const sheet = () => running.find(({ element }) => element.parentElement?.getAttribute("aria-hidden") === "true");

beforeEach(() => {
  running = [];
  vi.stubGlobal("DOMMatrixReadOnly", class {
    m42 = 0;
  });
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const animation = { cancel: () => {}, pause: () => {}, play: () => {}, onfinish: null };
    const entry = { element: this, frames, animation };
    animation.cancel = () => {
      running = running.filter((other) => other !== entry);
    };
    running.push(entry);
    return animation as unknown as Animation;
  } as typeof HTMLElement.prototype.animate;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (!this.hasAttribute("data-library-item")) return new DOMRect(0, 0, 500, 5 * ROW);
    return new DOMRect(0, [...(this.parentElement?.children ?? [])].indexOf(this) * ROW, 500, ROW);
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "animate");
  Reflect.deleteProperty(HTMLElement.prototype, "getBoundingClientRect");
});

describe("a folder that slides open in the list", () => {
  it("never hides a row that scrolls into the list after the slide has ended", () => {
    const view = render(<Rows entries={CLOSED} shown={3} />);
    view.rerender(<Rows entries={OPEN} shown={3} />);
    expect(hidden()).toEqual(["a", "b"]);
    view.rerender(<Rows entries={OPEN} shown={4} />);
    expect(hidden()).toEqual(["a", "b", "y"]);
    act(() => sheet()?.animation.onfinish?.());
    expect(running).toEqual([]);
    view.rerender(<Rows entries={OPEN} shown={5} />);
    expect(running).toEqual([]);
  });

  it("stops when a search replaces the list", () => {
    const view = render(<Rows entries={CLOSED} shown={3} />);
    view.rerender(<Rows entries={OPEN} shown={5} />);
    expect(sheet()).toBeDefined();
    view.rerender(<Rows entries={[folder("f"), project("z")]} shown={5} searching />);
    expect(running).toEqual([]);
    expect(view.container.querySelector("[aria-hidden='true']")).toBeNull();
  });
});

describe("the items of the home screen", () => {
  const paper = project("paper");
  const thesis = project("thesis");

  it("slide to where they go, and new ones appear", () => {
    const view = render(<Rows entries={[paper, thesis]} />);
    view.rerender(<Rows entries={[thesis, paper, project("talk")]} />);
    expect(moves()).toEqual([
      ["thesis", `translate(0px, ${ROW}px)`],
      ["paper", `translate(0px, -${ROW}px)`],
      ["talk", "scale(0.96)"],
    ]);
  });

  it("stay still when their place does not change", () => {
    const view = render(<Rows entries={[paper, thesis]} />);
    view.rerender(<Rows entries={[paper]} />);
    view.rerender(<Rows entries={[project("paper")]} />);
    expect(moves()).toEqual([]);
  });

  it("come out of the folder that opens, and back at the top", () => {
    const inside = { workspace: "main", folder: "f" };
    const view = render(<Rows entries={[paper, folder("f")]} />);
    view.getByTestId("scroller").scrollTop = 300;
    view.rerender(<Rows entries={[thesis]} place={inside} />);
    expect(moves()).toEqual([["thesis", `translate(0px, ${ROW}px) scale(0.82)`]]);
    expect(view.getByTestId("scroller").scrollTop).toBe(0);
    running = [];
    view.rerender(<Rows entries={[paper, folder("f")]} />);
    expect(moves()).toEqual([
      ["paper", "scale(0.96)"],
      ["folder:f", "scale(0.96)"],
    ]);
  });

  it("come in from the side of the workspace that opens", () => {
    const teach = { workspace: "teach", folder: null };
    const view = render(<Rows entries={[paper]} />);
    view.rerender(<Rows entries={[thesis]} place={teach} workspaceIndex={1} />);
    expect(moves()).toEqual([["thesis", "translateX(28px)"]]);
    running = [];
    view.rerender(<Rows entries={[paper]} />);
    expect(moves()).toEqual([["paper", "translateX(-28px)"]]);
  });

  it("never move for a person who asked for less motion, or in an empty list", () => {
    vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: true }));
    const view = render(<Rows entries={[paper, thesis]} />);
    view.rerender(<Rows entries={[thesis, paper]} />);
    view.rerender(<Rows entries={[]} />);
    view.rerender(<Rows entries={[paper]} />);
    expect(moves()).toEqual([]);
  });
});
