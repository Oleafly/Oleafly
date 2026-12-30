// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import type { CompileOfferChoice } from "@/lib/compile-offer-view";

const offers = vi.hoisted(() => ({ run: vi.fn() }));

vi.mock("./CompileOfferButton", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./CompileOfferButton")>()),
  useCompileOffers: () => ({ offers: [TECTONIC], run: offers.run }),
}));
vi.mock("@/components/ui/toolbar-overflow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/toolbar-overflow")>();
  return { ...actual, useToolbarFit: vi.fn(actual.useToolbarFit) };
});

import { useToolbarFit } from "@/components/ui/toolbar-overflow";
import { PreviewLogActions } from "./PreviewLogActions";

const TECTONIC: CompileOfferChoice = {
  suffix: "-tectonic",
  label: "Use Tectonic",
  primary: true,
  disabled: false,
  action: { kind: "tectonic" },
};

beforeAll(() => {
  for (const [name, value] of [
    ["hasPointerCapture", () => false],
    ["releasePointerCapture", () => {}],
    ["scrollIntoView", () => {}],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, value });
  }
});

afterEach(() => {
  vi.clearAllMocks();
  vi.mocked(useToolbarFit).mockRestore();
});

describe("PreviewLogActions", () => {
  it("shows the compile offer and Ask AI on the log toolbar while they fit", async () => {
    const user = userEvent.setup();
    const onAskAi = vi.fn();
    const onOffer = vi.fn();
    render(<PreviewLogActions onAskAi={onAskAi} onOffer={onOffer} />);
    expect(screen.queryByRole("button", { name: enPreview.toolbar.more })).toBeNull();
    await user.click(screen.getByTestId("log-compile-offer-tectonic"));
    expect(offers.run).toHaveBeenCalledWith(TECTONIC);
    expect(onOffer).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: enPreview.toolbar.askAi }));
    expect(onAskAi).toHaveBeenCalledOnce();
  });

  it("leaves Ask AI out when there is nothing to ask", () => {
    render(<PreviewLogActions onAskAi={null} onOffer={vi.fn()} />);
    expect(screen.getByTestId("log-compile-offer-tectonic")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: enPreview.toolbar.askAi })).toBeNull();
  });

  it("moves the offer and Ask AI into More when the toolbar is too narrow", async () => {
    vi.mocked(useToolbarFit).mockImplementation((controls) => ({
      containerRef: () => {},
      shown: [],
      hidden: [...controls],
      collapsed: false,
    }));
    const user = userEvent.setup();
    const onAskAi = vi.fn();
    const onOffer = vi.fn();
    render(<PreviewLogActions onAskAi={onAskAi} onOffer={onOffer} />);
    expect(screen.queryByTestId("log-compile-offer-tectonic")).toBeNull();
    const more = screen.getByRole("button", { name: enPreview.toolbar.more });
    await user.click(more);
    await user.click(await screen.findByRole("menuitem", { name: TECTONIC.label }));
    expect(offers.run).toHaveBeenCalledWith(TECTONIC);
    expect(onOffer).toHaveBeenCalledOnce();
    await user.click(more);
    await user.click(await screen.findByRole("menuitem", { name: enPreview.toolbar.askAi }));
    expect(onAskAi).toHaveBeenCalledOnce();
  });
});
