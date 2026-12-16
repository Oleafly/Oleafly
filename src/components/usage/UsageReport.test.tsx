// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ProjectInfo } from "@/lib/tauri";
import {
  usageQuickRange,
  type UsageReport as UsageReportData,
  type UsageReportFilter,
} from "@/lib/usage-report";
import enUsage from "@/i18n/locales/en/usage.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { UsageReport, UsageReportDialog } from "./UsageReport";

const configMocks = vi.hoisted(() => ({ getConfigCached: vi.fn(async (): Promise<unknown> => ({})) }));
vi.mock("@/lib/config-cache", () => ({ getConfigCached: () => configMocks.getConfigCached() }));

const toastSuccess = vi.fn();
vi.mock("@/lib/toast", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: vi.fn(),
    info: vi.fn(),
  },
  notifyError: vi.fn(),
}));

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", {
    configurable: true,
    value: () => false,
  });
  Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", {
    configurable: true,
    value: () => {},
  });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  toastSuccess.mockClear();
  useFilesStore.setState({ projects: [] });
});

function report(recordCount = 1): UsageReportData {
  return {
    startMs: Date.UTC(2026, 7, 1),
    endMs: Date.UTC(2026, 8, 1),
    timezone: "UTC",
    generatedAtMs: Date.UTC(2026, 8, 1),
    totals: {
      recordCount,
      sessionCount: recordCount === 0 ? 0 : 1,
      childRunCount: 0,
      inputTotal: recordCount === 0 ? 0 : 100,
      inputKnownRecords: recordCount,
      inputUnknownRecords: 0,
      inputFresh: 0,
      inputFreshKnownRecords: 0,
      outputTotal: recordCount === 0 ? 0 : 20,
      outputKnownRecords: recordCount,
      outputUnknownRecords: 0,
      cacheReadTotal: 0,
      cacheWriteTotal: 0,
      cacheKnownRecords: 0,
      cacheUnknownRecords: recordCount,
      cacheRate: null,
      estimatedCostUsd: 0,
      costKnownRecords: 0,
      costUnknownRecords: recordCount,
      unpricedRecords: recordCount,
      planRecords: 0,
      reportedRecords: recordCount,
      estimatedRecords: 0,
      unavailableRecords: 0,
      excludedChildRecords: 0,
    },
    daily:
      recordCount === 0
        ? []
        : [
            {
              day: "2026-08-01",
              inputTotal: 100,
              outputTotal: 20,
              cacheReadTotal: 0,
              estimatedCostUsd: null,
              recordCount: 1,
              unmeasuredRecords: 0,
            },
          ],
    heatmap: recordCount === 0 ? [] : [{ weekday: 6, hour: 12, tokenTotal: 120, recordCount: 1 }],
    byProject:
      recordCount === 0
        ? []
        : [
            {
              key: "project",
              inputTotal: 100,
              outputTotal: 20,
              cacheReadTotal: 0,
              estimatedCostUsd: null,
              recordCount: 1,
              sessionCount: 1,
              unmeasuredRecords: 0,
              unpricedRecords: 1,
              planRecords: 0,
            },
          ],
    byRuntime: [],
    byProvider: [],
    byModel: [],
    sessions: {
      page: 0,
      pageSize: 25,
      total: recordCount === 0 ? 0 : 1,
      items:
        recordCount === 0
          ? []
          : [
              {
                sessionId: "session",
                projectId: "project",
                runtimeId: "built-in",
                providerId: "provider",
                modelId: "model",
                occurredAtMs: Date.UTC(2026, 7, 1),
                inputTotal: 100,
                outputTotal: 20,
                cacheReadTotal: 0,
                cacheWriteTotal: 0,
                estimatedCostUsd: null,
                priceVersion: null,
                recordCount: 1,
                unmeasuredRecords: 0,
                unpricedRecords: 1,
                planRecords: 0,
                scope: "session",
                status: "completed",
                measurement: "provider_reported",
                billingMode: "api",
              },
            ],
    },
  };
}

function project(id: string, name: string): ProjectInfo {
  return {
    id,
    name,
    main_doc: "main.tex",
    kind: "",
    created_at: 0,
    updated_at: 0,
    has_preview: false,
    exports: [],
    forked_from: null,
    recovery_pending: false,
  };
}

function renderDialog(
  query: (filter: UsageReportFilter) => Promise<UsageReportData>,
  current?: ComponentProps<typeof UsageReportDialog>["current"],
  initialFilter?: Partial<UsageReportFilter>,
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <UsageReportDialog
        trigger={<button type="button">{"Open usage"}</button>}
        query={query}
        current={current}
        initialFilter={initialFilter}
      />
    </QueryClientProvider>,
  );
}

function sectionByHeading(name: string): HTMLElement {
  const section = screen.getByRole("heading", { name }).closest("section");
  expect(section).not.toBeNull();
  return section as HTMLElement;
}

async function pickOption(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
}

describe("UsageReport", () => {
  it("shows unknown cache and cost states without turning them into zero", () => {
    render(<UsageReport report={report()} />);
    expect(screen.getByText("Cache reads").parentElement).toHaveTextContent("Unknown");
    expect(screen.getByText("Cost estimate").parentElement).toHaveTextContent("No estimate");
    expect(screen.getByText("Cost estimate").parentElement).toHaveTextContent("1 record unpriced");
    expect(screen.getByText("Sessions", { selector: "dt" }).parentElement).toHaveTextContent(
      "0 child runs, 1 usage record",
    );
    const start = new Date(Date.UTC(2026, 7, 1)).toLocaleDateString("en", {
      timeZone: "UTC", month: "short", day: "numeric",
    });
    const end = new Date(Date.UTC(2026, 7, 31)).toLocaleDateString("en", {
      timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
    });
    expect(screen.getByText(`${start} to ${end} (UTC)`)).toBeVisible();
    expect(screen.getByRole("img", { name: /daily input and output token trend/iu })).toBeVisible();
    expect(screen.getByRole("img", { name: /token activity by UTC weekday and hour/iu })).toBeVisible();
  });

  it("shows token and cost totals as plain text, with nothing blurred", () => {
    render(<UsageReport report={report()} />);
    const value = (label: string) =>
      screen.getByText(label, { selector: "dt" }).parentElement?.querySelector("dd");
    for (const label of ["Input tokens", "Cost estimate", "Sessions"]) {
      expect(value(label)?.children).toHaveLength(0);
    }
    expect(value("Cost estimate")).toHaveTextContent("No estimate");
  });

  it("zero-fills the daily trend across the whole range with a date axis", () => {
    render(<UsageReport report={report()} />);
    const trend = sectionByHeading("Daily tokens");
    const rows = within(trend).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(31);
    expect(rows[14]).toHaveTextContent("2026-08-15");
    expect(rows[14]).toHaveTextContent("0");
    for (const day of [8, 29]) {
      const label = new Date(Date.UTC(2026, 7, day)).toLocaleDateString("en", {
        timeZone: "UTC", month: "short", day: "numeric",
      });
      expect(within(trend).getByText(label)).toBeInTheDocument();
    }
  });

  it("keeps missing chart and table counters visibly unknown", () => {
    const unknown = report();
    unknown.daily[0].inputTotal = null;
    unknown.daily[0].outputTotal = null;
    unknown.heatmap[0].tokenTotal = null;
    unknown.byProject[0].inputTotal = null;
    unknown.byProject[0].outputTotal = null;
    unknown.sessions.items[0].inputTotal = null;
    unknown.sessions.items[0].outputTotal = null;

    render(<UsageReport report={unknown} />);

    expect(screen.getByTitle("Sat 12:00 UTC: Token count unavailable")).toBeInTheDocument();
    const projectRow = within(sectionByHeading("Projects")).getByText("project").closest("tr");
    expect(projectRow).not.toBeNull();
    expect(within(projectRow as HTMLTableRowElement).getByText("Unknown")).toBeVisible();
    const sessionRow = within(sectionByHeading("Sessions")).getByText("session").closest("tr");
    expect(sessionRow).not.toBeNull();
    expect(within(sessionRow as HTMLTableRowElement).getAllByText("Unknown")).toHaveLength(2);
    expect(within(sessionRow as HTMLTableRowElement).getByText("No estimate")).toBeVisible();
  });

  it("labels plan billing and partial costs instead of inventing dollar amounts", () => {
    const mixed = report();
    const planSession = {
      ...mixed.sessions.items[0],
      sessionId: "plan-session",
      billingMode: "subscription",
      planRecords: 1,
      unpricedRecords: 0,
    };
    const partialSession = {
      ...mixed.sessions.items[0],
      sessionId: "partial-session",
      estimatedCostUsd: 0.3,
      priceVersion: "model-metadata:test",
      recordCount: 3,
      unpricedRecords: 1,
      scope: "task",
    };
    mixed.sessions.items = [planSession, partialSession];
    mixed.sessions.total = 2;
    mixed.totals.estimatedCostUsd = 0.3;
    mixed.totals.costKnownRecords = 2;
    mixed.totals.unpricedRecords = 1;
    mixed.totals.planRecords = 1;
    mixed.totals.recordCount = 4;

    render(<UsageReport report={mixed} />);

    expect(screen.getByText("Cost estimate").parentElement).toHaveTextContent("$0.30");
    expect(screen.getByText("Cost estimate").parentElement).toHaveTextContent(
      "1 record unpriced, 1 record on a plan or local",
    );
    const sessions = sectionByHeading("Sessions");
    const planRow = within(sessions).getByText("plan-session").closest("tr") as HTMLTableRowElement;
    expect(within(planRow).getAllByText("Plan")).toHaveLength(2);
    const partialRow = within(sessions)
      .getByText("partial-session")
      .closest("tr") as HTMLTableRowElement;
    expect(partialRow).toHaveTextContent("$0.30*");
    expect(within(partialRow).getByText("Task")).toBeVisible();
    expect(within(partialRow).getByText("API")).toBeVisible();
  });

  it("exports the selected report and confirms where it was saved", async () => {
    const selected = report();
    const onExport = vi.fn(async (_report: UsageReportData) => "/tmp/usage.csv");
    render(<UsageReport report={selected} onExport={onExport} />);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(onExport).toHaveBeenCalledWith(selected);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Saved /tmp/usage.csv"));
  });
});

describe("UsageReportDialog", () => {
  it("names a custom provider from the saved settings, and keeps its id if they cannot be read", async () => {
    const result = report();
    result.byProvider = [{ ...result.byProject[0], key: "lemonade" }];
    configMocks.getConfigCached.mockResolvedValueOnce({
      ai_custom_providers: [{ id: "lemonade", name: "Lemonade (local)", baseURL: "http://localhost:13305/v1" }],
    });
    renderDialog(vi.fn(async (_filter: UsageReportFilter) => result));
    fireEvent.click(screen.getByRole("button", { name: "Open usage" }));
    const providers = await screen.findByRole("heading", { name: "Providers" });
    await waitFor(() => expect(within(providers.closest("section") as HTMLElement).getByText("Lemonade (local)")).toBeVisible());
    cleanup();

    configMocks.getConfigCached.mockRejectedValueOnce(new Error("settings unavailable"));
    renderDialog(vi.fn(async (_filter: UsageReportFilter) => result));
    fireEvent.click(screen.getByRole("button", { name: "Open usage" }));
    const again = await screen.findByRole("heading", { name: "Providers" });
    expect(within(again.closest("section") as HTMLElement).getByText("lemonade")).toBeVisible();
  });

  it("offers recorded choices in app selects and applies them", async () => {
    const result = report();
    result.byRuntime = [{ ...result.byProject[0], key: "built-in" }];
    result.byProvider = [{ ...result.byProject[0], key: "openai" }];
    result.byModel = [{ ...result.byProject[0], key: "model" }];
    const query = vi.fn(async (_filter: UsageReportFilter) => result);
    renderDialog(query);
    fireEvent.click(screen.getByRole("button", { name: "Open usage" }));
    await waitFor(() => expect(query).toHaveBeenCalledTimes(1));

    expect(screen.getByRole("button", { name: "From" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Through" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Project" })).toHaveTextContent("All projects");
    await screen.findByRole("button", { name: "project" });
    act(() => useFilesStore.setState({ projects: [project("project", "Research notes")] }));
    await screen.findByRole("button", { name: "Research notes" });

    const user = userEvent.setup();
    await pickOption(user, "Project", "Research notes");
    expect(screen.getByRole("combobox", { name: "Project" })).toHaveTextContent("Research notes");
    expect(query).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() =>
      expect(query.mock.calls.at(-1)?.[0]).toMatchObject({ projectIds: ["project"], page: 0 }),
    );

    await user.click(screen.getByRole("combobox", { name: "Agent" }));
    expect(await screen.findByRole("option", { name: "Oleafly assistant" })).toBeVisible();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("combobox", { name: "Provider" }));
    expect(await screen.findByRole("option", { name: "OpenAI" })).toBeVisible();
    await user.keyboard("{Escape}");

    const agents = sectionByHeading("Agents");
    await user.click(within(agents).getByRole("button", { name: "Oleafly assistant" }));
    await waitFor(() =>
      expect(query.mock.calls.at(-1)?.[0]).toMatchObject({
        projectIds: ["project"],
        runtimeIds: ["built-in"],
        page: 0,
      }),
    );
    expect(screen.getByRole("combobox", { name: "Agent" })).toHaveTextContent("Oleafly assistant");
  }, 15_000);

  it("applies quick ranges immediately and marks the active one", async () => {
    const query = vi.fn(async (_filter: UsageReportFilter) => report());
    renderDialog(query);
    fireEvent.click(screen.getByRole("button", { name: "Open usage" }));
    await waitFor(() => expect(query).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("radio", { name: "30d" })).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByRole("radio", { name: "7d" }));
    const expected = usageQuickRange("7d");
    await waitFor(() => expect(query.mock.calls.at(-1)?.[0]).toMatchObject(expected));
    expect(screen.getByRole("radio", { name: "7d" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "30d" })).toHaveAttribute("aria-checked", "false");
  });

  it("pages sessions with buttons and a page-size select", async () => {
    const result = report();
    result.sessions.total = 30;
    const query = vi.fn(async (_filter: UsageReportFilter) => result);
    renderDialog(query);
    fireEvent.click(screen.getByRole("button", { name: "Open usage" }));
    await waitFor(() => expect(query).toHaveBeenCalledTimes(1));

    const user = userEvent.setup();
    expect(await screen.findByText("Page 1 of 2")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(query.mock.calls.at(-1)?.[0]).toMatchObject({ page: 1 }));

    await pickOption(user, "Rows per page", "50");
    await waitFor(() =>
      expect(query.mock.calls.at(-1)?.[0]).toMatchObject({ page: 0, pageSize: 50 }),
    );
  });

  it("shows one message, with no filters, when nothing was ever recorded", async () => {
    const query = vi.fn(async (_filter: UsageReportFilter) => report(0));
    renderDialog(query, { snapshot: {} });
    fireEvent.click(screen.getByRole("button", { name: "Open usage" }));
    expect(await screen.findByText(enUsage.dialog.noneTitle)).toBeVisible();
    expect(screen.queryByRole("button", { name: enUsage.dialog.from })).toBeNull();
    expect(screen.getByTestId("usage-this-chat")).toHaveAttribute("data-state", "inactive");
    expect(screen.queryByRole("tooltip")).toBeNull();
    const [{ startMs, endMs }] = query.mock.calls[1];
    expect((endMs - startMs) / 86_400_000).toBe(366);
  });

  it("keeps the filters, and clears them, when they hide the usage there is", async () => {
    const query = vi.fn(async ({ projectIds, startMs, endMs }: UsageReportFilter) =>
      report(projectIds.length === 0 || endMs - startMs > 100 * 86_400_000 ? undefined : 0),
    );
    renderDialog(query, undefined, { projectIds: ["project-x"] });
    fireEvent.click(screen.getByRole("button", { name: "Open usage" }));
    expect(await screen.findByText(enUsage.dialog.emptyTitle)).toBeVisible();
    expect(screen.getByRole("button", { name: enUsage.dialog.from })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: enUsage.dialog.clearFilters }));
    await screen.findByRole("heading", { name: "Providers" });
    expect(query.mock.calls.at(-1)?.[0].projectIds).toEqual([]);
  });

  it("keeps query failures recoverable", async () => {
    const query = vi.fn(async () => {
      throw new Error("database unavailable");
    });
    renderDialog(query);
    fireEvent.click(screen.getByRole("button", { name: "Open usage" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("database unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
  });
});

describe("UsageReportDialog opened by its owner", () => {
  it("opens without a trigger of its own and reports when the reader closes it", async () => {
    const query = vi.fn(async () => report(0));
    const onOpenChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={client}>
        <UsageReportDialog open={false} onOpenChange={onOpenChange} query={query} />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(query).not.toHaveBeenCalled();

    view.rerender(
      <QueryClientProvider client={client}>
        <UsageReportDialog open onOpenChange={onOpenChange} query={query} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(enUsage.dialog.noneTitle)).toBeVisible();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("UsageReportDialog tabs", () => {
  async function openCurrentChat() {
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Open usage" }));
    await user.click(await screen.findByRole("tab", { name: enUsage.dialog.currentChat }));
    return screen.getByRole("tabpanel", { name: enUsage.dialog.currentChat });
  }

  it("opens on Overall and keeps the chat's own usage in Current chat, away from the filters", async () => {
    renderDialog(vi.fn(async (_filter: UsageReportFilter) => report()), {
      snapshot: {
        context: { used: 150_000, size: 200_000 },
        lastTurn: { inputTokens: 1200, outputTokens: 340, steps: 2 },
        session: { inputTokens: 5000, outputTokens: 1000, turns: 3 },
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Open usage" }));
    expect(await screen.findByRole("tab", { name: enUsage.dialog.overall })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: enUsage.dialog.from })).toBeVisible();
    expect(screen.getByTestId("usage-this-chat")).toHaveAttribute("data-state", "inactive");
    cleanup();

    renderDialog(vi.fn(async (_filter: UsageReportFilter) => report()), {
      snapshot: {
        context: { used: 150_000, size: 200_000 },
        lastTurn: { inputTokens: 1200, outputTokens: 340, steps: 2 },
        session: { inputTokens: 5000, outputTokens: 1000, turns: 3 },
      },
    });
    const chat = await openCurrentChat();
    expect(within(chat).getByTestId("ai-run-usage")).toHaveTextContent("1,200");
    expect(within(chat).getByTestId("usage-context")).toHaveTextContent("150,000");
    expect(within(chat).getByTestId("ai-chat-usage")).toHaveTextContent("6,000");
    expect(within(chat).queryByRole("button", { name: enUsage.dialog.from })).toBeNull();
    expect(screen.getByRole("tab", { name: enUsage.dialog.overall })).toHaveAttribute("aria-selected", "false");
  });

  it("offers Refresh plan usage only when the chat can refresh it, and loads the extras once", async () => {
    const onRefreshPlan = vi.fn();
    const loadExtras = vi.fn(async () => ({ budget: { spentUsd: 2, limitUsd: 10 } }));
    renderDialog(vi.fn(async (_filter: UsageReportFilter) => report()), {
      snapshot: { planMarkdown: "**Pro** plan" },
      loadExtras,
      onRefreshPlan,
    });
    const chat = await openCurrentChat();
    fireEvent.click(within(chat).getByRole("button", { name: "Refresh plan usage" }));
    expect(onRefreshPlan).toHaveBeenCalledOnce();
    expect(await within(chat).findByTestId("usage-budget")).toBeVisible();
    fireEvent.mouseDown(screen.getByRole("tab", { name: enUsage.dialog.overall }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: enUsage.dialog.currentChat }));
    expect(loadExtras).toHaveBeenCalledOnce();
  });

  it("says so when the chat has used nothing yet", async () => {
    renderDialog(vi.fn(async (_filter: UsageReportFilter) => report()));
    const chat = await openCurrentChat();
    expect(within(chat).getByText("No usage in this chat yet")).toBeVisible();
  });
});
