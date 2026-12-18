import { test, expect } from "../fixtures";
import {
  fillTextarea,
  openOleaflyMcpSettings,
  openProject,
  openRailTab,
  openSettings,
  openWorkFolds,
  setComposerToggle,
  waitLong,
  type Page,
} from "../helpers";
import { startMockAiServer, type MockAiServer } from "../mock-ai-server";

test("AI settings shows the agent tool catalog and PDF capture toggle", async ({ tauriPage }) => {
  // Assert plain-text anchors, NOT the per-tool <code> chips: the
  // tauri-playwright bridge resolves those flakily.
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await openSettings(tauriPage, "ai");
  const instructionsTab = tauriPage.locator('[data-testid="ai-settings-tab-instructions"]');
  await instructionsTab.focus();
  await instructionsTab.press("Enter");

  await expect(tauriPage.getByText("Allow PDF page capture for AI")).toBeVisible({ timeout: 10_000 });

  const toolsTab = tauriPage.locator('[data-testid="ai-settings-tab-tools"]');
  await toolsTab.focus();
  await toolsTab.press("Enter");
  await expect(tauriPage.locator('[data-testid="assistant-tools"]')).toBeVisible({ timeout: 10_000 });
  await expect(tauriPage.getByText("Assistant tools", { exact: true })).toBeVisible();

  await tauriPage.click('[aria-label="Close settings"]');
});

let planServer: MockAiServer | undefined;

const COMPOSER = '[data-testid="ai-composer-input"]';
const STATUS = '[data-testid="agent-status-pill"]';
const PLAN_MARK = '[data-testid="ai-composer-controls"] [data-testid="ai-plan-mode"][aria-pressed="true"]';

test.afterAll(async () => {
  await planServer?.close();
});

async function connectMockAndOpenChat(page: Page, server: MockAiServer) {
  await openProject(page, "E2E Doc");
  await expect(page.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  const connected = await page.evaluate<boolean>(
    `window.__aiConnect?.("ollama", ${JSON.stringify(server.url)}, "llama3.2") ?? false`,
  );
  expect(connected, "__aiConnect devtools hook must be present").toBe(true);
  await openRailTab(page, "Research Assistant");
  await expect(page.locator(COMPOSER)).toBeVisible({ timeout: 10_000 });
}

async function sendAndSettle(page: Page, text: string, marker: string) {
  await fillTextarea(page, COMPOSER, text);
  await page.press(COMPOSER, "Enter");
  await waitLong(
    page,
    `document.body.innerText.includes(${JSON.stringify(marker)}) && !document.querySelector('[aria-label="Stop"]')`,
    45_000,
  );
}

async function clickStatusButton(page: Page, label: string) {
  await page.waitForFunction(
    `(() => {
      const button = Array.from(document.querySelectorAll(${JSON.stringify(`${STATUS} button`)}))
        .find((candidate) => candidate.textContent.trim() === ${JSON.stringify(label)} && !candidate.disabled);
      if (!button) return false;
      button.click();
      return true;
    })()`,
    10_000,
  );
}

async function statusButtons(page: Page): Promise<string[]> {
  return page.evaluate<string[]>(
    `Array.from(document.querySelectorAll(${JSON.stringify(`${STATUS} button`)})).map((button) => button.textContent.trim())`,
  );
}

test("the run status line counts the steps from the todos store", async ({ tauriPage }) => {
  planServer = await startMockAiServer();
  await connectMockAndOpenChat(tauriPage, planServer);
  planServer.setToolCall(null);
  planServer.setReply("STATUSREADY50");
  await sendAndSettle(tauriPage, "Reply with the status marker.", "STATUSREADY50");

  await tauriPage.evaluate(`window.__agentTodosSet?.([
    { id: "1", content: "E2E plan step A", status: "completed" },
    { id: "2", content: "E2E plan step B", status: "in_progress" },
    { id: "3", content: "E2E plan step C", status: "pending" },
  ])`);

  const status = tauriPage.locator(STATUS);
  await expect(status).toBeVisible({ timeout: 5_000 });
  await expect(status).toContainText("1/3 done");
  await expect(status).not.toContainText("E2E plan step A");

  await tauriPage.evaluate(`window.__agentTodosClear?.()`);
  await tauriPage.waitForFunction(
    `!document.querySelector('[data-testid="agent-status-pill"]')`,
    5_000,
  );
});

test("agent sticky memory persists to storage and reloads on reopen", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await openRailTab(tauriPage, "Research Assistant");

  await tauriPage.evaluate(`window.__agentMemoryClear?.()`);

  const marker = `E2E always use British English ${Date.now().toString(36)}`;
  await expect
    .poll(
      async () =>
        tauriPage.evaluate<boolean>(
          `(() => {
             window.__agentMemoryAdd?.(${JSON.stringify(marker)});
             return Object.keys(localStorage)
               .filter((k) => k.startsWith("oleafly.agent-memory."))
               .some((k) => (localStorage.getItem(k) || "").includes(${JSON.stringify(marker)}));
           })()`,
        ),
      { timeout: 8_000 },
    )
    .toBe(true);

  const reloaded = await tauriPage.evaluate<string[]>(`(() => {
    const k = Object.keys(localStorage).find((x) => x.startsWith("oleafly.agent-memory."));
    if (!k) return [];
    const pid = k.slice("oleafly.agent-memory.".length);
    localStorage.setItem(
      k,
      JSON.stringify([{ id: "m-e2e-disk", content: "reloaded from storage E2E", createdAt: 1 }]),
    );
    window.__agentMemoryLoad?.(pid);
    return window.__agentMemoryList?.() ?? [];
  })()`);
  expect(reloaded).toContain("reloaded from storage E2E");
  expect(reloaded, "reopen must re-read storage, not keep stale in-memory notes").not.toContain(
    marker,
  );

  await tauriPage.evaluate(`window.__agentMemoryClear?.()`);
});

test("agent handoff hook is available and stores a prompt", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await openRailTab(tauriPage, "Research Assistant");

  const marker = `E2E handoff prompt ${Date.now().toString(36)}`;
  const hasHook = await tauriPage.evaluate<boolean>(
    `typeof window.__agentHandoff === 'function'`,
  );
  expect(hasHook).toBe(true);

  await tauriPage.evaluate(
    `window.__agentHandoff?.(${JSON.stringify(marker)}, false)`,
  );

  const hasInput = await tauriPage.evaluate<boolean>(
    `!!document.querySelector('[data-testid="ai-composer-input"], textarea[placeholder*="Describe a figure"]')`,
  );
  if (hasInput) {
    // waitForFunction with an IIFE hangs the tauri bridge deep in a long
    // session (30s timeout); poll a plain evaluate instead.
    await expect
      .poll(
        async () =>
          tauriPage.evaluate<string>(
            `document.querySelector('[data-testid="ai-composer-input"], textarea[placeholder*="Describe a figure"]')?.value ?? ""`,
          ),
        { timeout: 8_000 },
      )
      .toContain(marker);
  }
});

test("MCP activity rail tab appears only when the server is running", async ({
  tauriPage,
}) => {
  test.setTimeout(60_000);
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });

  await openOleaflyMcpSettings(tauriPage);
  const mcpToggle = tauriPage.locator('[data-testid="mcp-enable-toggle"]');
  if ((await mcpToggle.getAttribute("aria-checked")) === "true") {
    await mcpToggle.click();
    await expect(tauriPage.locator('[data-testid="mcp-status"]')).toContainText("Off", {
      timeout: 15_000,
    });
  }
  await tauriPage.click('[aria-label="Close settings"]');
  await expect(tauriPage.locator('[aria-label="MCP activity"]')).toHaveCount(0);

  await openOleaflyMcpSettings(tauriPage);
  await tauriPage.click('[data-testid="mcp-enable-toggle"]');
  await expect(tauriPage.locator('[data-testid="mcp-status"]')).toContainText("Running", {
    timeout: 15_000,
  });
  await tauriPage.click('[aria-label="Close settings"]');

  await openRailTab(tauriPage, "Explorer");
  await expect(tauriPage.locator('[aria-label="MCP activity"]')).toBeVisible({
    timeout: 10_000,
  });
  await openRailTab(tauriPage, "MCP activity");
  await expect(tauriPage.getByTestId("mcp-activity-panel")).toBeVisible();
  await expect(tauriPage.getByText("Waiting for external agents")).toBeVisible();

  await openOleaflyMcpSettings(tauriPage);
  await tauriPage.click('[data-testid="mcp-enable-toggle"]');
  await tauriPage.click('[aria-label="Close settings"]');
  await tauriPage.waitForFunction(
    `!document.querySelector('[aria-label="MCP activity"]')`,
    10_000,
  );
});

test("plan mode proposes a plan, waits for approval, then works through it", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  planServer ??= await startMockAiServer();
  await connectMockAndOpenChat(tauriPage, planServer);

  await setComposerToggle(tauriPage, "ai-plan-mode", false);
  await expect(tauriPage.locator(PLAN_MARK)).toHaveCount(0);
  await setComposerToggle(tauriPage, "ai-plan-mode", true);
  await expect(tauriPage.locator(PLAN_MARK)).toBeVisible();

  const steps = [
    { id: "title", content: "E2E plan: retitle main.tex", status: "pending" },
    { id: "abstract", content: "E2E plan: shorten the abstract", status: "pending" },
  ];
  planServer.setReply("PLANFALLBACK");
  planServer.setToolCall({ name: "update_todos", args: { todos: steps }, then: "PLANREADY51" });
  await sendAndSettle(tauriPage, "Retitle the document and shorten the abstract.", "PLANREADY51");

  const status = tauriPage.locator(STATUS);
  await expect(status).toHaveAttribute("data-plan-status", "awaiting", { timeout: 10_000 });
  await expect(status).toContainText("Awaiting approval");
  await expect(status).toContainText("0/2 done");
  const buttons = await statusButtons(tauriPage);
  expect(buttons).toContain("Revise");
  expect(buttons).toContain("Approve plan");
  await expect(
    tauriPage.locator('textarea[placeholder="Describe what to change in the plan"]'),
  ).toBeVisible();

  await openWorkFolds(tauriPage);
  await expect(tauriPage.locator('[data-testid="todo-rows"] [data-todo-status="pending"]')).toHaveCount(2, {
    timeout: 10_000,
  });

  planServer.setToolCall({
    name: "update_todos",
    args: { todos: steps.map((step) => ({ ...step, status: "completed" })) },
    then: "PLANDONE52",
  });
  await clickStatusButton(tauriPage, "Approve plan");

  await waitLong(
    tauriPage,
    `document.body.innerText.includes('PLANDONE52') && !document.querySelector('[aria-label="Stop"]')`,
    45_000,
  );
  expect(await statusButtons(tauriPage)).not.toContain("Approve plan");
  await openWorkFolds(tauriPage);
  await waitLong(
    tauriPage,
    `document.querySelectorAll('[data-testid="todo-rows"] [data-todo-status="completed"]').length >= 2`,
    10_000,
  );
  await expect(tauriPage.locator(PLAN_MARK)).toBeVisible();
  await expect(tauriPage.locator(COMPOSER)).toBeVisible();

  planServer.setToolCall(null);
  await setComposerToggle(tauriPage, "ai-plan-mode", false);
  await expect(tauriPage.locator(PLAN_MARK)).toHaveCount(0);
});
