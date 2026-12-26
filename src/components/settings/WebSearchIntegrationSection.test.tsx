// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connectorKeySaved: vi.fn(),
  setConnectorKey: vi.fn(),
  webSearchProvider: vi.fn(),
  setWebSearchProvider: vi.fn(),
  error: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/tauri", () => ({
  connectorKeySaved: mocks.connectorKeySaved,
  setConnectorKey: mocks.setConnectorKey,
  webSearchProvider: mocks.webSearchProvider,
  setWebSearchProvider: mocks.setWebSearchProvider,
}));
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.error } }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import { WebSearchIntegrationSection } from "./WebSearchIntegrationSection";

const webSearch = enSettings.webSearch;
const citations = enSettings.citations;
const named = (text: string, name: string) => text.replace("{{name}}", name);

function savedKeys(...connectors: string[]) {
  mocks.connectorKeySaved.mockImplementation((id: string) => Promise.resolve(connectors.includes(id)));
}

async function expectAnnounced(message: string) {
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(message));
}

function renderSection() {
  const user = userEvent.setup();
  render(<WebSearchIntegrationSection />);
  for (const connector of [
    "brave-search",
    "tavily",
    "keenable",
    "exa",
    "perplexity-search",
    "parallel",
    "firecrawl",
    "searchapi",
  ]) {
    fireEvent.click(screen.getByTestId(`${connector}-web-search-toggle`));
  }
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  mocks.connectorKeySaved.mockResolvedValue(false);
  mocks.setConnectorKey.mockResolvedValue(undefined);
  mocks.webSearchProvider.mockResolvedValue(null);
  mocks.setWebSearchProvider.mockResolvedValue(undefined);
});

describe("WebSearchIntegrationSection", () => {
  it("says the keys serve models without a search of their own", async () => {
    renderSection();

    expect(await screen.findByText(webSearch.title)).toBeInTheDocument();
    expect(screen.getByText(webSearch.description)).toBeInTheDocument();
    expect(screen.getByText(webSearch.providerDescription)).toBeInTheDocument();
  });

  it("saves and removes the Brave Search key", async () => {
    const user = renderSection();

    await user.type(await screen.findByTestId("brave-search-api-key-input"), "  bk  ");
    await user.click(screen.getByTestId("brave-search-api-key-save"));
    await waitFor(() =>
      expect(mocks.setConnectorKey).toHaveBeenCalledWith("brave-search", "bk"),
    );
    await expectAnnounced(named(webSearch.keySaved, "Brave Search"));
    expect(screen.queryByTestId("brave-search-api-key-input")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: citations.actions.removeKey }));
    await waitFor(() =>
      expect(mocks.setConnectorKey).toHaveBeenCalledWith("brave-search", ""),
    );
    await expectAnnounced(named(webSearch.keyRemoved, "Brave Search"));
  });

  it.each([
    ["Tavily", "tavily"],
    ["Keenable", "keenable"],
    ["Exa", "exa"],
    ["Perplexity", "perplexity-search"],
    ["Parallel", "parallel"],
    ["Firecrawl", "firecrawl"],
    ["SearchApi", "searchapi"],
  ])("saves the %s key under %s", async (name, connector) => {
    const user = renderSection();

    await user.type(await screen.findByLabelText(named(webSearch.keyLabel, name)), ` ${connector}_k `);
    await user.click(screen.getByTestId(`${connector}-api-key-save`));
    await waitFor(() =>
      expect(mocks.setConnectorKey).toHaveBeenCalledWith(connector, `${connector}_k`),
    );
    await expectAnnounced(named(webSearch.keySaved, name));
    expect(screen.queryByTestId(`${connector}-api-key-input`)).not.toBeInTheDocument();
  });

  it("reports a key that cannot be saved", async () => {
    mocks.setConnectorKey.mockRejectedValue(new Error("disk full"));
    const user = renderSection();

    await user.type(await screen.findByTestId("keenable-api-key-input"), "k");
    await user.click(screen.getByTestId("keenable-api-key-save"));
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(named(webSearch.keySaveFailed, "Keenable")),
    );
    expect(screen.getByTestId("keenable-api-key-input")).toBeInTheDocument();
  });

  it("links each card to its provider's API page", async () => {
    renderSection();

    const links = await screen.findAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      [named(webSearch.docsLink, "Brave Search"), "https://brave.com/search/api/"],
      [named(webSearch.docsLink, "Tavily"), "https://docs.tavily.com/"],
      [named(webSearch.docsLink, "Keenable"), "https://docs.keenable.ai/api-keys"],
      [named(webSearch.docsLink, "Exa"), "https://dashboard.exa.ai/api-keys"],
      [named(webSearch.docsLink, "Perplexity"), "https://docs.perplexity.ai/docs/search/quickstart"],
      [named(webSearch.docsLink, "Parallel"), "https://docs.parallel.ai/search/search-quickstart"],
      [
        named(webSearch.docsLink, "Firecrawl"),
        "https://docs.firecrawl.dev/features/search?utm_source=oleafly&utm_medium=integration",
      ],
      [named(webSearch.docsLink, "SearchApi"), "https://www.searchapi.io/docs/google"],
    ]);
  });

  it("offers only the providers that have a saved key", async () => {
    savedKeys("tavily", "serper", "keenable", "exa", "parallel", "firecrawl", "searchapi");
    const user = renderSection();

    const picker = await screen.findByLabelText(webSearch.providerLabel);
    expect(picker).toHaveTextContent(webSearch.automatic);
    await waitFor(() => expect(mocks.connectorKeySaved).toHaveBeenCalledWith("searchapi"));
    await user.click(picker);
    const names = [webSearch.automatic, "Tavily", "Serper", "Keenable", "Exa", "Parallel", "Firecrawl", "SearchApi"];
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(names.length));
    for (const [index, option] of screen.getAllByRole("option").entries()) expect(option).toHaveAccessibleName(names[index]);

    await user.click(screen.getByRole("option", { name: "SearchApi" }));
    expect(mocks.setWebSearchProvider).toHaveBeenCalledWith("searchapi");
    expect(picker).toHaveTextContent("SearchApi");

    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: webSearch.automatic }));
    expect(mocks.setWebSearchProvider).toHaveBeenLastCalledWith(null);
    expect(picker).toHaveTextContent(webSearch.automatic);
  });

  it("shows Automatic while the chosen provider has no saved key", async () => {
    mocks.webSearchProvider.mockResolvedValue("keenable");
    savedKeys("tavily");
    renderSection();

    const picker = await screen.findByLabelText(webSearch.providerLabel);
    await waitFor(() => expect(mocks.webSearchProvider).toHaveBeenCalled());
    expect(picker).toHaveTextContent(webSearch.automatic);
  });

  it("keeps the previous provider when the choice cannot be saved", async () => {
    savedKeys("tavily", "keenable");
    mocks.webSearchProvider.mockResolvedValue("tavily");
    mocks.setWebSearchProvider.mockRejectedValue(new Error("disk full"));
    const user = renderSection();

    const picker = screen.getByLabelText(webSearch.providerLabel);
    await waitFor(() => expect(picker).toHaveTextContent("Tavily"));
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "Keenable" }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(webSearch.providerSaveFailed));
    expect(picker).toHaveTextContent("Tavily");
  });
});
