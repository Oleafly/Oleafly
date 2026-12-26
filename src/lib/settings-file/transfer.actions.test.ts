// @vitest-environment jsdom
import { fingerprint, programStep, serializeActionFile } from "@oleafly/actions";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { testAction } from "@/features/actions/test-helpers";

const disk = vi.hoisted(() => new Map<string, string>());

vi.mock("@/lib/tauri", () => ({ getConfig: vi.fn(async () => ({})), setConfig: vi.fn(), listSnippetFiles: async () => [], writeSnippetFile: vi.fn(), readFileContent: vi.fn() }));
vi.mock("@/i18n/desktop", () => ({ changeLocalePreference: vi.fn(async () => undefined) }));
vi.mock("@/features/actions/ipc", () => ({
  listActionFiles: async () => [...disk].map(([name, text]) => ({ name, text, error: null, modifiedMs: text.length })),
  writeActionFile: async (name: string, text: string) => void disk.set(name, text),
}));

import { useActionStore } from "@/features/actions/store";
import { currentSystem } from "@/features/actions/system";
import { applySettingsPlan, buildSettingsDocument, captureSettingsSnapshot, readSettingsFile } from "./transfer";

const THEME = { preference: "system" as const, setPreference: vi.fn() };
const MINE = serializeActionFile([testAction("a", [programStep("make")])]);
const read = async (files: unknown) => readSettingsFile(JSON.stringify({ actions: { files } }), await captureSettingsSnapshot("system"));

beforeEach(() => {
  disk.clear();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, text: async () => "" })));
  useActionStore.setState({ status: "idle", files: [], approvals: {} });
});

describe("actions in a settings file", () => {
  it("exports the files, but not what this computer agreed to run", async () => {
    disk.set("my-actions.json", MINE);
    disk.set("_approvals.json", JSON.stringify({ a: "x" }));
    const document = buildSettingsDocument(await captureSettingsSnapshot("system"));
    expect(document.actions).toEqual({ files: [{ name: "my-actions.json", text: MINE }] });
  });

  it("imports them as actions that ask before their first run", async () => {
    const plan = await read([{ name: "my-actions.json", text: MINE }]);
    if (!plan.ok) throw new Error(plan.reason);
    await applySettingsPlan(plan.plan, THEME);
    expect(useActionStore.getState().byId.get("a")?.steps).toEqual([programStep("make")]);
    expect(useActionStore.getState().approvals).toEqual({});
  });

  it("refuses approvals, other names and text that isn't an action file", async () => {
    const approvals = JSON.stringify({ a: fingerprint([programStep("make")], currentSystem()) });
    for (const file of [{ name: "_approvals.json", text: approvals }, { name: "../x.json", text: MINE }, { name: "a.json", text: "{" }, { name: "a.json", text: "3" }, { name: "_state.json", text: "[]" }]) {
      expect((await read([file])).ok, file.name).toBe(false);
    }
  });
});
