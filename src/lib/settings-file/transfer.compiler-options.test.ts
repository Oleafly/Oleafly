// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompilerLines } from "@/lib/tauri";

const mocks = vi.hoisted(() => ({ saveOptions: vi.fn(), logError: vi.fn() }));

vi.mock("@/lib/tauri", () => ({
  getConfig: vi.fn(async () => ({ ai_custom_providers: [], ai_personas: [], compiler_options: { xelatex: "-8bit" } })),
  setConfig: vi.fn(async () => undefined),
  setCompilerOptions: mocks.saveOptions,
}));
vi.mock("@/i18n/desktop", () => ({ changeLocalePreference: vi.fn(async () => undefined) }));

import {
  applySettingsPlan,
  buildSettingsDocument,
  captureSettingsSnapshot,
  readSettingsFile,
  serializeSettingsDocument,
} from "./transfer";

const THEME = { preference: "system" as const, setPreference: vi.fn() };
const file = (compilerOptions: unknown) => JSON.stringify({ engine: { compilerOptions } });

beforeEach(() => {
  mocks.saveOptions.mockReset().mockImplementation(async (lines: CompilerLines) => lines);
});

describe("compiler options in the settings file", () => {
  it("are written to the file and read back without a change", async () => {
    const snapshot = await captureSettingsSnapshot("system");
    const text = serializeSettingsDocument(buildSettingsDocument(snapshot));
    expect(JSON.parse(text).engine.compilerOptions).toEqual({ xelatex: "-8bit" });
    expect(readSettingsFile(text, snapshot)).toMatchObject({ ok: true, changed: [], ignored: [] });
  });

  it("replace every line that is set on this computer", async () => {
    const read = readSettingsFile(file({ latexmk: "-time" }), await captureSettingsSnapshot("system"));
    if (!read.ok) throw new Error("expected a valid file");
    expect(read.changed).toEqual(["engine.compilerOptions"]);
    await applySettingsPlan(read.plan, THEME);
    expect(mocks.saveOptions).toHaveBeenCalledWith(expect.objectContaining({ latexmk: "-time", xelatex: "", tectonic: "" }));
  });

  it("take an empty line as no options for that compiler", async () => {
    const read = readSettingsFile(file({ latexmk: "", xelatex: "-8bit" }), await captureSettingsSnapshot("system"));
    if (!read.ok) throw new Error("expected a valid file");
    await applySettingsPlan(read.plan, THEME);
    expect(mocks.saveOptions).toHaveBeenCalledWith(expect.objectContaining({ latexmk: "", xelatex: "-8bit" }));
  });

  it.each([
    [["-time"], "engine.compilerOptions"],
    [{ latexmk: 4 }, "engine.compilerOptions.latexmk"],
  ])("say where %j is wrong", async (value, path) => {
    const read = readSettingsFile(file(value), await captureSettingsSnapshot("system"));
    expect(read).toMatchObject({ ok: false, reason: "invalid", problems: [{ path }] });
  });
});
