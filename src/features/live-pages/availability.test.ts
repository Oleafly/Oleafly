import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn(async () => undefined) }));

import { LATEX_ENGINE } from "@/lib/document-engine";
import type { DocumentEngineDescriptor } from "@/lib/tauri";
import { liveOfferFor } from "./availability";
import type { LatexLiveInstall } from "./latex/backend";

const texyon = (part: Partial<LatexLiveInstall> = {}): LatexLiveInstall => ({
  offered: true,
  installed: true,
  name: "TeXyoN",
  version: "0.4.2",
  license: "AGPL-3.0-or-later",
  source: "https://example.org",
  downloadBytes: 33_000_000,
  ...part,
});
const typst = (supports_synctex: boolean): DocumentEngineDescriptor => ({
  ...LATEX_ENGINE,
  id: "typst",
  source_format: "typst",
  capabilities: { ...LATEX_ENGINE.capabilities, supports_synctex },
});

describe("where live pages work", () => {
  it("draws LaTeX with TeXyoN, after a download the first time", () => {
    expect(liveOfferFor(LATEX_ENGINE, texyon(), false)).toEqual({ name: "TeXyoN", obstacle: null, download: null });
    expect(liveOfferFor(LATEX_ENGINE, texyon({ installed: false }), false).download).toBe(33_000_000);
    expect(liveOfferFor(LATEX_ENGINE, texyon({ offered: false }), false).obstacle).toBe("computer");
  });

  it("draws Typst with Tinymist, from the versions that can tell places on a page", () => {
    expect(liveOfferFor(typst(true), null, false)).toEqual({ name: "Tinymist", obstacle: null, download: null });
    expect(liveOfferFor(typst(false), null, false).obstacle).toBe("typstVersion");
  });

  it("says no to R and Julia documents, whose code only the PDF build runs", () => {
    expect(liveOfferFor({ ...LATEX_ENGINE, runs_code: true }, texyon(), false).obstacle).toBe("document");
    expect(liveOfferFor({ ...LATEX_ENGINE, id: "latexmk", runs_code: true }, texyon(), false).obstacle).toBe("document");
  });

  it("says no to other compilers and documents, and while the preview has its own window", () => {
    expect(liveOfferFor({ ...LATEX_ENGINE, id: "latexmk" }, texyon(), false).obstacle).toBe("compiler");
    expect(liveOfferFor({ ...LATEX_ENGINE, id: "markdown", source_format: "markdown" }, null, false).obstacle).toBe("document");
    expect(liveOfferFor(LATEX_ENGINE, texyon(), true).obstacle).toBe("window");
    expect(liveOfferFor(typst(true), null, true).obstacle).toBe("window");
  });
});
