// @vitest-environment jsdom
import { pickColor } from "@/lib/test-utils";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import enLibrary from "@/i18n/locales/en/library.json" with { type: "json" };
import { FOLDER_LOOK_DEFAULTS } from "@/lib/folder-look";
import { EMPTY_LAYOUT, indexLibrary, topOf } from "@/lib/library-layout";
import type { ProjectInfo } from "@/lib/tauri";
import { entriesAt } from "./library-items";
import {
  type FolderCardData,
  ProjectGrid,
  ProjectList,
  projectKindLabel,
  type ProjectCardActions,
  type ProjectCardData,
} from "./ProjectCollection";

function project(index: number): ProjectInfo {
  return {
    id: `project-${index}`,
    name: `Project ${index}`,
    main_doc: "main.tex",
    engine: "tectonic",
    kind: "document",
    created_at: 1,
    updated_at: 1,
    has_preview: false,
    exports: [],
    forked_from: null,
    recovery_pending: false,
  };
}

const noop = () => {};
const actions: ProjectCardActions = {
  open: noop,
  openById: noop,
  toggleFavorite: noop,
  showPreview: noop,
  requestThumbnail: noop,
  releaseThumbnail: noop,
  reveal: noop,
  copyIntoLibrary: noop,
  setColor: noop,
  remove: noop,
  details: noop,
  history: noop,
  fork: noop,
  saveAsTemplate: noop,
  trash: noop,
};

const data: ProjectCardData = {
  colorOf: () => "#1982c4",
  folderStateOf: () => null,
  updatedAtOf: (item) => item.updated_at,
  favorites: new Set(),
  thumbs: {},
  forkNames: new Map(),
  hoverPreview: false,
  actions,
};

const folders: FolderCardData = {
  look: FOLDER_LOOK_DEFAULTS,
  infoOf: () => ({ folders: 0, projects: 0, covers: [], updatedAt: 0, exportable: false }),
  foundIn: () => null,
  actions: { open: noop, openProject: noop, exportFolder: noop },
};

function viewOf(projects: readonly ProjectInfo[]) {
  const place = topOf(EMPTY_LAYOUT.workspaces[0].id);
  const entries = entriesAt(indexLibrary(EMPTY_LAYOUT, projects), projects, place, new Set());
  return { entries, place, workspaceIndex: 0, searching: false };
}

function Scroller({ layout, count }: Readonly<{ layout: "grid" | "list"; count: number }>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const projects = Array.from({ length: count }, (_, index) => project(index));
  return (
    <div ref={scrollRef} style={{ overflowY: "auto" }}>
      {layout === "grid" ? (
        <ProjectGrid view={viewOf(projects)} folders={folders} data={data} scrollRef={scrollRef} />
      ) : (
        <ProjectList view={viewOf(projects)} folders={folders} data={data} scrollRef={scrollRef} />
      )}
    </div>
  );
}

function FilteredGrid({ projects }: Readonly<{ projects: ProjectInfo[] }>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={scrollRef} data-testid="scroller" style={{ overflowY: "auto" }}>
      <ProjectGrid view={viewOf(projects)} folders={folders} data={data} scrollRef={scrollRef} />
    </div>
  );
}

function laidOutLibrary() {
  let scrollTop = 0;
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
    return this.getAttribute("data-testid") === "scroller" ? 600 : 0;
  });
  vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(function (this: Element) {
    return this.getAttribute("data-testid") === "scroller" ? scrollTop : 0;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const grid = this.getAttribute("data-testid") === "project-grid";
    const card = this.hasAttribute("data-row-window-item");
    const height = card ? (this.className.includes("pb-14") ? 256 : 200) : grid ? 0 : 600;
    const top = grid ? -scrollTop : 0;
    return { top, bottom: top + height, left: 0, right: 100, width: 100, height, x: 0, y: top, toJSON: () => ({}) };
  });
  return {
    scrollTo(scroller: HTMLElement, top: number) {
      scrollTop = top;
      act(() => {
        scroller.dispatchEvent(new Event("scroll"));
        for (const frame of frames.splice(0)) frame(0);
      });
    },
  };
}

function openButtons() {
  return screen.queryAllByRole("button", { name: /^Open Project \d+$/ });
}

function stubColumns(minWidthRem: number | null) {
  vi.stubGlobal("matchMedia", (query: string) => {
    const wanted = /min-width: (\d+)rem/.exec(query);
    const matches = minWidthRem !== null && wanted !== null && Number(wanted[1]) <= minWidthRem;
    return {
      matches,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MediaQueryList;
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("project collection windowing", () => {
  it("mounts only the first rows of a large grid until it can measure them", () => {
    render(<Scroller layout="grid" count={300} />);
    expect(openButtons()).toHaveLength(8);
  });

  it("fills each grid row with as many cards as the window width allows", () => {
    stubColumns(80);
    render(<Scroller layout="grid" count={300} />);
    expect(openButtons()).toHaveLength(16);
  });

  it("asks the window for its width breakpoints once, not on every render", () => {
    stubColumns(80);
    const query = vi.spyOn(window, "matchMedia");
    const view = render(<Scroller layout="grid" count={40} />);
    const afterMount = query.mock.calls.length;
    for (let count = 41; count < 46; count += 1) view.rerender(<Scroller layout="grid" count={count} />);
    expect(query.mock.calls).toHaveLength(afterMount);
  });

  it("mounts only the first page of a large list until it can measure it", () => {
    render(<Scroller layout="list" count={300} />);
    expect(openButtons()).toHaveLength(16);
  });

  it("renders every project of a small library", () => {
    render(<Scroller layout="grid" count={5} />);
    expect(openButtons()).toHaveLength(5);
  });

  it("leaves the row gap off the last row so the grid ends where it did before windowing", () => {
    render(<Scroller layout="grid" count={5} />);
    const cells = [...screen.getByTestId("project-grid").children] as HTMLElement[];
    expect(cells.map((cell) => cell.classList.contains("pb-14"))).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(screen.getByTestId("project-grid")).not.toHaveClass("gap-y-14");
  });
});

describe("project collection windowing under a filter", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the full row height after a filter leaves one card in the shorter last row", () => {
    stubColumns(null);
    const layout = laidOutLibrary();
    const all = Array.from({ length: 60 }, (_, index) => project(index));
    const view = render(<FilteredGrid projects={all} />);

    view.rerender(<FilteredGrid projects={[all[0]]} />);
    view.rerender(<FilteredGrid projects={all.slice(1)} />);
    layout.scrollTo(view.getByTestId("scroller"), 4_500);

    expect(screen.getByRole("button", { name: "Open Project 35" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Project 40" })).toBeInTheDocument();
  });
});

describe("project kind label", () => {
  it("names Overleaf for projects imported from it", () => {
    const projects = [project(1), { ...project(2), imported_from: "overleaf" }];
    function Grid() {
      const scrollRef = useRef<HTMLDivElement>(null);
      return (
        <div ref={scrollRef}>
          <ProjectGrid view={viewOf(projects)} folders={folders} data={data} scrollRef={scrollRef} />
        </div>
      );
    }
    render(<Grid />);
    expect(screen.getByText("Overleaf")).toBeInTheDocument();
    expect(screen.getAllByText("document")).toHaveLength(1);
  });

  it("names notes as notes", () => {
    const projects = [project(1), { ...project(2), kind: "note", main_doc: "note.md" }];
    function Grid() {
      const scrollRef = useRef<HTMLDivElement>(null);
      return (
        <div ref={scrollRef}>
          <ProjectGrid view={viewOf(projects)} folders={folders} data={data} scrollRef={scrollRef} />
        </div>
      );
    }
    render(<Grid />);
    expect(screen.getByText(enLibrary.projects.kind.note)).toBeInTheDocument();
    expect(projectKindLabel(i18n.t.bind(i18n) as never, "note")).toBe(enLibrary.projects.kind.note);
  });

  it("offers Upload to Overleaf only for projects not yet on Overleaf or a server", async () => {
    const putOnOverleaf = vi.fn();
    const projects = [
      project(1),
      { ...project(2), imported_from: "overleaf" },
      { ...project(3), shared: { server_name: "Smith Lab", role: "owner" as const } },
    ];
    function Grid() {
      const scrollRef = useRef<HTMLDivElement>(null);
      return (
        <div ref={scrollRef}>
          <ProjectGrid view={viewOf(projects)} folders={folders} data={{ ...data, actions: { ...actions, putOnOverleaf } }} scrollRef={scrollRef} />
        </div>
      );
    }
    render(<Grid />);
    const menuOf = (name: string) =>
      fireEvent.pointerDown(screen.getByRole("button", { name: enLibrary.projects.actions.replace("{{name}}", name) }), {
        button: 0,
        ctrlKey: false,
        pointerType: "mouse",
      });
    menuOf("Project 1");
    fireEvent.click(await screen.findByRole("menuitem", { name: enLibrary.import.overleaf.put.menu }));
    expect(putOnOverleaf).toHaveBeenCalledWith(projects[0]);
    for (const name of ["Project 2", "Project 3"]) {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      menuOf(name);
      await screen.findAllByRole("menuitem");
      expect(screen.queryByRole("menuitem", { name: enLibrary.import.overleaf.put.menu })).toBeNull();
    }
  });
});

describe("open in new window", () => {
  function Collection({
    layout,
    projects,
    extra,
  }: Readonly<{ layout: "grid" | "list"; projects: ProjectInfo[]; extra: Partial<ProjectCardActions> }>) {
    const scrollRef = useRef<HTMLDivElement>(null);
    const withActions = { ...data, actions: { ...actions, ...extra } };
    return (
      <div ref={scrollRef}>
        {layout === "grid" ? (
          <ProjectGrid view={viewOf(projects)} folders={folders} data={withActions} scrollRef={scrollRef} />
        ) : (
          <ProjectList view={viewOf(projects)} folders={folders} data={withActions} scrollRef={scrollRef} />
        )}
      </div>
    );
  }

  function openMenu(name: string) {
    fireEvent.pointerDown(screen.getByRole("button", { name: enLibrary.projects.actions.replace("{{name}}", name) }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
  }

  function auxClick(label: string, button: number): MouseEvent {
    const event = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button });
    fireEvent(screen.getByRole("button", { name: label }), event);
    return event;
  }

  it("is a card menu item that opens the project in a new window", async () => {
    const openInNewWindow = vi.fn();
    const projects = [project(1)];
    render(<Collection layout="grid" projects={projects} extra={{ openInNewWindow }} />);
    openMenu("Project 1");
    fireEvent.click(await screen.findByRole("menuitem", { name: enLibrary.projects.openInNewWindow }));
    expect(openInNewWindow).toHaveBeenCalledWith(projects[0]);
  });

  it("is left out of the menu where new windows cannot be opened", async () => {
    render(<Collection layout="grid" projects={[project(1)]} extra={{}} />);
    openMenu("Project 1");
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: enLibrary.projects.openInNewWindow })).toBeNull();
  });

  it.each(["grid", "list"] as const)("opens a %s card in a new window on a middle click only", (layout) => {
    const openInNewWindow = vi.fn();
    const open = vi.fn();
    const projects = [project(1), { ...project(2), recovery_pending: true }];
    render(<Collection layout={layout} projects={projects} extra={{ open, openInNewWindow }} />);

    expect(auxClick("Open Project 1", 2).defaultPrevented).toBe(false);
    expect(openInNewWindow).not.toHaveBeenCalled();
    expect(auxClick("Open Project 1", 1).defaultPrevented).toBe(true);
    expect(openInNewWindow).toHaveBeenCalledWith(projects[0]);
    expect(auxClick("Open to recover Project 2", 1).defaultPrevented).toBe(false);
    expect(openInNewWindow).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });

  it("leaves a middle click alone where new windows cannot be opened", () => {
    render(<Collection layout="list" projects={[project(1)]} extra={{}} />);
    expect(auxClick("Open Project 1", 1).defaultPrevented).toBe(false);
  });
});

describe("custom project colour", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function Grid({ color, setColor }: Readonly<{ color: string; setColor: ProjectCardActions["setColor"] }>) {
    const scrollRef = useRef<HTMLDivElement>(null);
    return (
      <div ref={scrollRef}>
        <ProjectGrid
          view={viewOf([project(1)])}
          folders={folders}
          data={{ ...data, colorOf: () => color, actions: { ...actions, setColor } }}
          scrollRef={scrollRef}
        />
      </div>
    );
  }

  async function openColors() {
    fireEvent.pointerDown(screen.getByRole("button", { name: enLibrary.projects.actions.replace("{{name}}", "Project 1") }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    fireEvent.keyDown(await screen.findByRole("menuitem", { name: enLibrary.projects.changeColor }), { key: "ArrowRight" });
    return screen.findByRole("menuitem", { name: enLibrary.colors.custom });
  }

  it("opens the picker as a submenu of the colour menu and sets the exact colour picked", async () => {
    const setColor = vi.fn();
    render(<Grid color="#1982c4" setColor={setColor} />);
    const custom = await openColors();
    expect(custom.querySelector('[data-slot="check-badge"]')).toBeNull();

    pickColor(custom, "#3f7fbf");

    expect(screen.getByRole("menuitem", { name: enLibrary.colors.custom })).toBe(custom);
    expect(await screen.findByTestId("color-picker-panel")).toBeInTheDocument();
    await waitFor(() => expect(setColor).toHaveBeenCalledWith("project-1", "#3f7fbf"));
  });

  it("checks Custom color when the cover is not one of the named colours", async () => {
    render(<Grid color="#3f7fbf" setColor={vi.fn()} />);
    const custom = await openColors();
    expect(custom.querySelector('[data-slot="check-badge"]')).not.toBeNull();
    expect(custom.querySelector("span[aria-hidden]")).toHaveStyle({ backgroundColor: "#3f7fbf" });
  });
});
