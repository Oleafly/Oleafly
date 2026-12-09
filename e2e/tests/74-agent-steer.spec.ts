import { test, expect } from "../fixtures";
import {
  clickFollowUpAction,
  expectFollowUp,
  expectNoFollowUp,
  fillTextarea,
  openProject,
  openRailTab,
  waitLong,
  type Page,
} from "../helpers";
import { startMockAiServer, type MockAiServer } from "../mock-ai-server";

const TA = '[data-testid="ai-composer-input"]';

let server: MockAiServer;

test.beforeAll(async () => {
  server = await startMockAiServer();
});

test.afterAll(async () => {
  await server?.close();
});

async function connectAndOpenChat(page: Page) {
  await openProject(page, "E2E Doc");
  await expect(page.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  const connected = await page.evaluate<boolean>(
    `window.__aiConnect?.("ollama", ${JSON.stringify(server.url)}, "llama3.2") ?? false`,
  );
  expect(connected, "__aiConnect devtools hook must be present").toBe(true);
  await openRailTab(page, "Research Assistant");
  await expect(page.locator(TA)).toBeVisible({ timeout: 10_000 });
}

async function enterMessage(page: Page, text: string) {
  await fillTextarea(page, TA, text);
  await page.press(TA, "Enter");
}

test("Enter during a stream queues messages that can be steered, discarded, and auto-sent", async ({
  tauriPage,
}) => {
  test.setTimeout(120_000);
  await connectAndOpenChat(tauriPage);

  server.setToolCall(null);
  server.setReply("AGENTSTEERBOUNDARY71");
  server.setStreamDelay(12_000);
  const initialRequestCount = server.requestCount();

  await enterMessage(tauriPage, "Keep this agent turn running.");
  await waitLong(tauriPage, `!!document.querySelector('[aria-label="Stop"]')`, 15_000);
  await expect.poll(() => server.requestCount(), { timeout: 30_000 }).toBe(
    initialRequestCount + 1,
  );

  const steerText = "Apply this direction now";
  await enterMessage(tauriPage, steerText);
  await expectFollowUp(tauriPage, steerText, "Queued for the next turn", 5_000);
  await new Promise<void>((resolve) => setTimeout(resolve, 750));
  expect(server.requestCount()).toBe(initialRequestCount + 1);
  expect(
    await tauriPage.evaluate<boolean>(`[...document.querySelectorAll('[data-message-role="user"]')]
      .some((element) => element.textContent?.includes(${JSON.stringify(steerText)}))`),
  ).toBe(false);
  await clickFollowUpAction(tauriPage, steerText, "agent-follow-up-steer");

  await expectFollowUp(tauriPage, steerText, "Steered into the running turn", 25_000);
  await expect(tauriPage.locator('[aria-label="Stop"]')).toBeVisible();

  await expect(
    tauriPage.locator('[data-message-role="user"]:has([data-testid="steered-message-label"])'),
  ).toBeVisible({ timeout: 25_000 });
  const steeredBubbleText = await tauriPage.evaluate<string>(
    `[...document.querySelectorAll('[data-message-role="user"]')]
      .filter((element) => element.querySelector('[data-testid="steered-message-label"]'))
      .map((element) => element.textContent ?? "")
      .join("\\n")`,
  );
  expect(steeredBubbleText).toContain(steerText);
  await expect(
    tauriPage.locator('[data-testid="steered-message-label"]'),
  ).toHaveCount(1, { timeout: 10_000 });

  const discardText = "Discard this queued direction";
  await enterMessage(tauriPage, discardText);
  await expectFollowUp(tauriPage, discardText, "Queued for the next turn", 5_000);
  await clickFollowUpAction(tauriPage, discardText, "agent-follow-up-discard");
  await expectNoFollowUp(tauriPage, discardText, 5_000);

  const autoSendText = "Send this after the current turn";
  await enterMessage(tauriPage, autoSendText);
  await expectFollowUp(tauriPage, autoSendText, "Queued for the next turn", 5_000);

  await expect.poll(() => server.requestCount(), { timeout: 45_000 }).toBe(
    initialRequestCount + 3,
  );
  await waitLong(
    tauriPage,
    `[...document.querySelectorAll('[data-message-role="user"]')].some((element) => element.textContent?.includes(${JSON.stringify(autoSendText).replace(/</g, "\\u003c")}))`,
    10_000,
  );
  await expectNoFollowUp(tauriPage, autoSendText, 20_000);
  await waitLong(tauriPage, `!document.querySelector('[aria-label="Stop"]')`, 25_000);
  server.setStreamDelay(0);
});
