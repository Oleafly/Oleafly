// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompileError, ComponentInfo } from "@/lib/tauri";

const mocks = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock("@/lib/toast", () => ({ toast: { error: mocks.error } }));

import enEditor from "@/i18n/locales/en/editor.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import { renderInPreviewWindow } from "@/components/preview/preview-test-host";
import { LATEX_ENGINE } from "@/lib/document-engine";
import type { PreviewWorkspace } from "@/store/preview-workspace";
import { CompileErrorDetails } from "./compile-log-details";

const warning = (message: string): CompileError => ({
  line: 3,
  file: "main.typ",
  message,
  kind: "warning",
  explanation: null,
});

const textPack = (installed: boolean): ComponentInfo => ({
  id: "typst-text",
  label: "Text",
  description: "",
  approx_bytes: 1,
  license: null,
  installed,
  kind: "typst-font",
  families: ["Liberation Sans"],
});

function workspace(packs: ComponentInfo[] | null, options = { system_fonts: true, reproducible: false }): Partial<PreviewWorkspace> {
  return {
    engine: { ...LATEX_ENGINE, id: "typst", typst_options: options } as never,
    fontPacks: packs ? { packs, installing: null } : null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("missing Typst font hint", () => {
  it("asks the main window to install the pack with the font", async () => {
    const view = renderInPreviewWindow(<CompileErrorDetails err={warning("unknown font family: liberation sans")} />, workspace([textPack(false)]));
    view.host.ask.mockResolvedValue(true as never);
    const label = enSettings.downloads.fontPacks["typst-text"].label;
    expect(
      screen.getByText(enEditor.log.fontPack.replace("{{family}}", "liberation sans").replace("{{pack}}", label)),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: enEditor.log.fontPackAction }));
    expect(view.host.ask).toHaveBeenCalledWith({ action: "install-font-pack", pack: "typst-text" }, 600_000);
    expect(mocks.error).not.toHaveBeenCalled();
    view.update({ fontPacks: { packs: [textPack(true)], installing: null } });
    expect(screen.queryByTestId("font-pack-hint")).not.toBeInTheDocument();
  });

  it("shows the download while the main window installs it", () => {
    renderInPreviewWindow(<CompileErrorDetails err={warning("unknown font family: liberation sans")} />, {
      ...workspace([textPack(false)]),
      fontPacks: { packs: [textPack(false)], installing: "typst-text" },
    });
    expect(screen.getByRole("button", { name: enEditor.log.fontPackDownloading })).toBeDisabled();
  });

  it("says so when the download fails", async () => {
    const view = renderInPreviewWindow(<CompileErrorDetails err={warning("unknown font family: liberation sans")} />, workspace([textPack(false)]));
    view.host.ask.mockResolvedValue(false as never);
    await userEvent.click(screen.getByRole("button", { name: enEditor.log.fontPackAction }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(enEditor.log.fontPackFailed));
  });

  it("asks the main window for the pack list once, and stays quiet for fonts no pack provides", () => {
    const view = renderInPreviewWindow(<CompileErrorDetails err={warning("unknown font family: simsun")} />, workspace(null));
    expect(view.host.send).toHaveBeenCalledExactlyOnceWith({ action: "load-stores" });
    view.update(workspace([textPack(false)]));
    expect(screen.queryByTestId("font-pack-hint")).not.toBeInTheDocument();
    expect(view.container).toBeEmptyDOMElement();
  });

  it.each([
    ["system fonts off", { system_fonts: false, reproducible: false }],
    ["a reproducible build", { system_fonts: true, reproducible: true }],
  ])("offers no download with %s, because packs cannot reach that compile", (_name, options) => {
    renderInPreviewWindow(<CompileErrorDetails err={warning("unknown font family: liberation sans")} />, workspace([textPack(false)], options));
    const label = enSettings.downloads.fontPacks["typst-text"].label;
    expect(
      screen.getByText(enEditor.log.fontPackSealed.replace("{{family}}", "liberation sans").replace("{{pack}}", label)),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: enEditor.log.fontPackAction })).not.toBeInTheDocument();
  });

  it("offers the pack a missing-glyph warning names", async () => {
    const view = renderInPreviewWindow(
      <CompileErrorDetails
        err={{
          ...warning("no font has these characters: 한 글"),
          code: "typst.missing_glyphs_pack",
          params: { sample: "한 글", pack: "typst-cjk" },
        }}
      />,
      workspace([{ ...textPack(false), id: "typst-cjk", families: ["Noto Serif CJK SC"] }]),
    );
    const label = enSettings.downloads.fontPacks["typst-cjk"].label;
    expect(screen.getByText(enEditor.log.fontPackGlyphs.replace("{{pack}}", label))).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: enEditor.log.fontPackAction }));
    expect(view.host.ask).toHaveBeenCalledWith({ action: "install-font-pack", pack: "typst-cjk" }, 600_000);
  });
});

describe("damaged build file", () => {
  const damaged: CompileError = {
    line: null,
    file: null,
    message: "Undefined control sequence.",
    kind: "error",
    explanation: "A file left over from an earlier compile is damaged.",
    code: "tex.build_file_damaged",
  };

  it("offers to recompile from scratch and does it", async () => {
    const recompileFromScratch = vi.fn();
    renderInPreviewWindow(<CompileErrorDetails err={damaged} recompileFromScratch={recompileFromScratch} />);
    await userEvent.click(screen.getByRole("button", { name: enShell.compile.fromScratch }));
    expect(recompileFromScratch).toHaveBeenCalledOnce();
  });

  it("waits while a compile is running", () => {
    renderInPreviewWindow(<CompileErrorDetails err={damaged} recompileFromScratch={null} />);
    expect(screen.getByRole("button", { name: enShell.compile.fromScratch })).toBeDisabled();
  });

  it("stays out of every other card", () => {
    renderInPreviewWindow(<CompileErrorDetails err={{ ...damaged, code: "tex.explain.undefined_control_sequence", hints: ["a hint"] }} />);
    expect(screen.queryByRole("button", { name: enShell.compile.fromScratch })).not.toBeInTheDocument();
  });
});
