import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ tauri: true, label: "main" as string }));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => state.tauri }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: state.label }) }));

import { childWindowLabel, ownerWindowLabel } from "./child-windows";

beforeEach(() => {
  state.tauri = true;
  state.label = "main";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("child window labels", () => {
  it("keeps the plain labels for the first project window", () => {
    expect(childWindowLabel("preview", "main")).toBe("preview");
    expect(childWindowLabel("presentation", "main")).toBe("presentation");
    expect(childWindowLabel("presenter", "main")).toBe("presenter");
  });

  it("adds the owner to the labels of every other project window", () => {
    expect(childWindowLabel("preview", "project-2")).toBe("preview-project-2");
    expect(childWindowLabel("presentation", "project-14")).toBe("presentation-project-14");
    expect(childWindowLabel("presenter", "project-3")).toBe("presenter-project-3");
  });

  it("uses the window it runs in when no owner is given", () => {
    state.label = "project-5";
    expect(childWindowLabel("preview")).toBe("preview-project-5");
  });
});

describe("the owner window", () => {
  it("is the project window itself", () => {
    state.label = "project-2";
    vi.stubGlobal("location", { search: "?owner=project-9" });
    expect(ownerWindowLabel()).toBe("project-2");
  });

  it("is the project window named in a child window's address", () => {
    state.label = "preview-project-4";
    vi.stubGlobal("location", { search: "?view=preview&owner=project-4" });
    expect(ownerWindowLabel()).toBe("project-4");
  });

  it.each([
    ["no owner", "?view=preview"],
    ["an owner that is not a project window", "?owner=update"],
    ["a malformed owner", "?owner=project-x"],
  ])("falls back to the first window for %s", (_case, search) => {
    state.label = "preview";
    vi.stubGlobal("location", { search });
    expect(ownerWindowLabel()).toBe("main");
  });

  it("falls back to the first window outside the desktop app", () => {
    state.tauri = false;
    vi.stubGlobal("location", undefined);
    expect(ownerWindowLabel()).toBe("main");
  });
});
