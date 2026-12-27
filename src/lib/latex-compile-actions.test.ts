import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  engine: {
    installing: false,
    info: null as { latexmk_blocker?: { code: string; params: Record<string, string> } | null } | null,
  },
  files: {
    projectId: "paper" as string | null,
    engine: { id: "latexmk" } as { id: string; allow_shell_escape?: boolean },
    setShellEscape: vi.fn(async (_allow: boolean) => {}),
  },
  compileBusy: false,
  stopCompile: vi.fn(async () => {}),
  recompileWithPreview: vi.fn(),
  refresh: vi.fn(async () => {}),
  openPicker: vi.fn(),
  refreshEngine: vi.fn(async () => {}),
  setLatexBuild: vi.fn(async () => {}),
  setLatexRecipe: vi.fn(async () => {}),
}));

vi.mock("@/store/engine", () => ({
  useEngineStore: { getState: () => ({ ...mocks.engine, refresh: mocks.refresh }) },
}));
vi.mock("@/store/engine-picker", () => ({
  useEnginePickerStore: { getState: () => ({ openPicker: mocks.openPicker }) },
}));
vi.mock("@/store/files", () => ({
  engineSwitchToastKey: (projectId: string) => `engine-switch:${projectId}`,
  useFilesStore: { getState: () => ({ ...mocks.files, refreshEngine: mocks.refreshEngine }) },
}));
vi.mock("@/lib/compile-preview", () => ({ recompileWithPreview: mocks.recompileWithPreview }));
vi.mock("@/store/compile", () => ({
  compileIsBusy: () => mocks.compileBusy,
  useCompileStore: { getState: () => ({ stopCompile: mocks.stopCompile }) },
}));
vi.mock("@/lib/latex-build", () => ({ setLatexBuild: mocks.setLatexBuild, setLatexRecipe: mocks.setLatexRecipe }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast: { errorUnique: vi.fn() } }));

import { toast } from "@/lib/toast";
import { applyShellEscape, chooseLatexRecipe, offerTexSetupAfterSwitch, saveLatexBuild } from "./latex-compile-actions";

const blocked = { latexmk_blocker: { code: "tex.latexmk_missing", params: {} } };

beforeEach(() => {
  mocks.engine.installing = false;
  mocks.engine.info = null;
  mocks.files.projectId = "paper";
  mocks.files.engine = { id: "latexmk" };
  mocks.refresh.mockReset().mockResolvedValue(undefined);
  mocks.openPicker.mockReset();
  mocks.compileBusy = false;
  mocks.stopCompile.mockReset().mockResolvedValue(undefined);
  mocks.recompileWithPreview.mockReset();
  mocks.files.setShellEscape.mockReset().mockResolvedValue(undefined);
});

function heldSetShellEscape(): (() => void)[] {
  const finishes: (() => void)[] = [];
  mocks.files.setShellEscape.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishes.push(resolve);
      }),
  );
  return finishes;
}

function picks(): boolean[] {
  return mocks.files.setShellEscape.mock.calls.map(([allow]) => allow);
}

describe("applyShellEscape", () => {
  it("stops a running compile before it turns code off", async () => {
    mocks.compileBusy = true;
    mocks.files.setShellEscape.mockImplementation(async () => {
      expect(mocks.stopCompile).toHaveBeenCalledOnce();
    });
    await expect(applyShellEscape(false)).resolves.toBe(true);
    expect(mocks.files.setShellEscape).toHaveBeenCalledWith(false);
  });

  it("leaves a running compile alone when code is turned on", async () => {
    mocks.compileBusy = true;
    await applyShellEscape(true);
    expect(mocks.stopCompile).not.toHaveBeenCalled();
  });

  it("stops a running compile before turning code on when a recompile follows", async () => {
    mocks.compileBusy = true;
    mocks.files.setShellEscape.mockImplementation(async () => {
      expect(mocks.stopCompile).toHaveBeenCalledOnce();
    });
    await expect(applyShellEscape(true, { recompile: true })).resolves.toBe(true);
    expect(mocks.recompileWithPreview).toHaveBeenCalledOnce();
  });

  it("does nothing for a pick that matches the applied setting", async () => {
    mocks.files.engine = { id: "latexmk", allow_shell_escape: true };
    await expect(applyShellEscape(true, { recompile: true })).resolves.toBe(true);
    expect(mocks.files.setShellEscape).not.toHaveBeenCalled();
    expect(mocks.recompileWithPreview).not.toHaveBeenCalled();
  });

  it("keeps Off when it is picked while turning code on still waits, and compiles only for Off", async () => {
    const finishes = heldSetShellEscape();
    const on = applyShellEscape(true, { recompile: true });
    await vi.waitFor(() => expect(finishes).toHaveLength(1));
    const off = applyShellEscape(false, { recompile: true });
    finishes[0]();
    await expect(on).resolves.toBe(false);
    await vi.waitFor(() => expect(finishes).toHaveLength(2));
    finishes[1]();
    await expect(off).resolves.toBe(true);
    expect(picks()).toEqual([true, false]);
    expect(mocks.recompileWithPreview).toHaveBeenCalledOnce();
  });

  it("never turns code on when Off is picked before that change starts", async () => {
    const on = applyShellEscape(true, { recompile: true });
    const off = applyShellEscape(false, { recompile: true });
    await expect(on).resolves.toBe(false);
    await expect(off).resolves.toBe(true);
    expect(picks()).toEqual([false]);
    expect(mocks.recompileWithPreview).toHaveBeenCalledOnce();
  });

  it("skips a waiting pick that a later pick replaced", async () => {
    const finishes = heldSetShellEscape();
    const first = applyShellEscape(true);
    const replaced = applyShellEscape(false);
    const last = applyShellEscape(true);
    await vi.waitFor(() => expect(finishes).toHaveLength(1));
    finishes[0]();
    await first;
    await expect(replaced).resolves.toBe(false);
    await vi.waitFor(() => expect(finishes).toHaveLength(2));
    finishes[1]();
    await expect(last).resolves.toBe(true);
    expect(picks()).toEqual([true, true]);
  });

  it("drops a waiting pick once another project is open", async () => {
    const finishes = heldSetShellEscape();
    const first = applyShellEscape(true);
    const queued = applyShellEscape(false);
    await vi.waitFor(() => expect(finishes).toHaveLength(1));
    mocks.files.projectId = "other";
    finishes[0]();
    await first;
    await expect(queued).resolves.toBe(false);
    expect(picks()).toEqual([true]);
  });

  it("joins a repeated click and runs the opposite one after the change in flight", async () => {
    const finishes = heldSetShellEscape();
    const first = applyShellEscape(true);
    expect(applyShellEscape(true)).toBe(first);
    const second = applyShellEscape(false);
    expect(second).not.toBe(first);
    expect(applyShellEscape(false)).toBe(second);
    await vi.waitFor(() => expect(mocks.files.setShellEscape).toHaveBeenCalledOnce());
    finishes[0]();
    await first;
    await vi.waitFor(() => expect(mocks.files.setShellEscape).toHaveBeenCalledTimes(2));
    finishes[1]();
    await second;
    expect(picks()).toEqual([true, false]);
  });
});

describe("offerTexSetupAfterSwitch", () => {
  it("opens the picker when a fresh probe finds no usable latexmk", async () => {
    mocks.refresh.mockImplementation(async () => {
      mocks.engine.info = blocked;
    });
    await offerTexSetupAfterSwitch();
    expect(mocks.openPicker).toHaveBeenCalledExactlyOnceWith("tex-missing", []);
  });

  it("searches for TeX again instead of trusting the cached PATH", async () => {
    await offerTexSetupAfterSwitch();
    expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith({ rescan: "full" });
  });

  it("stays quiet when latexmk is usable, even if the cached info said otherwise", async () => {
    mocks.engine.info = blocked;
    mocks.refresh.mockImplementation(async () => {
      mocks.engine.info = { latexmk_blocker: null };
    });
    await offerTexSetupAfterSwitch();
    expect(mocks.openPicker).not.toHaveBeenCalled();
  });

  it("does not interrupt a TinyTeX install that is already running", async () => {
    mocks.engine.installing = true;
    mocks.engine.info = blocked;
    await offerTexSetupAfterSwitch();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.openPicker).not.toHaveBeenCalled();
  });

  it("drops the offer when the project moved on during the probe", async () => {
    mocks.refresh.mockImplementation(async () => {
      mocks.engine.info = blocked;
      mocks.files.engine = { id: "latex" };
    });
    await offerTexSetupAfterSwitch();
    expect(mocks.openPicker).not.toHaveBeenCalled();

    mocks.files.engine = { id: "latexmk" };
    mocks.refresh.mockImplementation(async () => {
      mocks.files.projectId = "other";
    });
    await offerTexSetupAfterSwitch();
    expect(mocks.openPicker).not.toHaveBeenCalled();
  });
});

describe("build recipes", () => {
  beforeEach(() => {
    mocks.recompileWithPreview.mockClear();
    mocks.refreshEngine.mockClear();
    mocks.setLatexBuild.mockClear();
    mocks.setLatexRecipe.mockReset().mockResolvedValue(undefined);
    vi.mocked(toast.errorUnique).mockClear();
  });

  it("builds with the recipe that was picked", async () => {
    await chooseLatexRecipe("Draft");
    expect(mocks.setLatexRecipe).toHaveBeenCalledWith("paper", "Draft");
    expect(mocks.refreshEngine).toHaveBeenCalledTimes(1);
    expect(mocks.recompileWithPreview).toHaveBeenCalledTimes(1);
  });

  it("says so and does not build when the pick can't be saved", async () => {
    mocks.setLatexRecipe.mockRejectedValueOnce(new Error("disk full"));
    await chooseLatexRecipe("Draft");
    expect(toast.errorUnique).toHaveBeenCalledWith("engine-switch:paper", expect.stringMatching(/\S/u));
    expect(mocks.recompileWithPreview).not.toHaveBeenCalled();
    mocks.files.projectId = null;
    await chooseLatexRecipe("Draft");
    expect(mocks.setLatexRecipe).toHaveBeenCalledTimes(1);
  });

  it("saves the recipes of a project, and builds only when asked and still open", async () => {
    const build = { active: "Draft", recipes: [{ name: "Draft" }] };
    await saveLatexBuild("paper", build, false);
    expect(mocks.setLatexBuild).toHaveBeenCalledWith("paper", build);
    expect(mocks.recompileWithPreview).not.toHaveBeenCalled();
    await saveLatexBuild("paper", build, true);
    expect(mocks.recompileWithPreview).toHaveBeenCalledTimes(1);
    mocks.refreshEngine.mockClear();
    await saveLatexBuild("another", build, true);
    expect(mocks.refreshEngine).not.toHaveBeenCalled();
  });
});
