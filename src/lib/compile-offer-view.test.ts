// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));

import { compileOfferView, runCompileOffer } from "@/lib/compile-offer-view";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";

const recompile = vi.fn(async () => {});

beforeEach(() => {
  recompile.mockClear();
  useFilesStore.setState({ projectId: "p1", engine: LATEX_ENGINE });
  useCompileStore.setState({ offer: { kind: "despite-errors", projectId: "p1" }, recompile } as never);
});

describe("the offer to compile despite errors", () => {
  it.each(["latex", "latexmk"] as const)("shows for %s", (id) => {
    useFilesStore.setState({ engine: { ...LATEX_ENGINE, id } });
    expect(compileOfferView("p1")).toEqual([
      expect.objectContaining({ label: enPreview.actions.compileDespiteErrors, primary: true, action: { kind: "accept" } }),
    ]);
    expect(compileOfferView("p2")).toBeNull();
  });

  it("compiles once past the errors without changing the setting", async () => {
    useCompileStore.setState({ stopOnFirstError: true });
    await runCompileOffer("p1", { kind: "accept" });
    expect(recompile).toHaveBeenCalledWith(expect.objectContaining({ despiteErrors: true }));
    expect(useCompileStore.getState().stopOnFirstError).toBe(true);
  });
});
