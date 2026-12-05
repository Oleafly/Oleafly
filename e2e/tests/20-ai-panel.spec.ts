import { test, expect } from "../fixtures";
import { openProject, openRailTab, type Page } from "../helpers";

async function withoutAProvider(page: Page) {
  const cleared = await page.evaluate<boolean>(
    `import("/src/lib/tauri.ts").then(async ({ getConfig, setConfig }) => {
      const next = { ...(await getConfig()), ai_provider: "", ai_model: "", ai_keys: {} };
      await setConfig(next);
      window.dispatchEvent(new CustomEvent("oleafly:ai-config-changed", { detail: next }));
      return true;
    })`,
  );
  expect(cleared).toBe(true);
}

test("connect-a-provider leads to Settings -> AI", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await withoutAProvider(tauriPage);
  await openRailTab(tauriPage, "Research Assistant");
  await expect(tauriPage.getByText("Connect an AI provider")).toBeVisible();
  await expect(tauriPage.locator('[data-panel][id="assistant"]')).toBeVisible();
  await expect(tauriPage.locator(".cm-content")).toBeVisible();
  await tauriPage.getByText("Connect a provider").click();
  await expect(tauriPage.getByText("Ollama")).toBeVisible({ timeout: 10_000 });
  await tauriPage.click('[aria-label="Close settings"]');
});

test("keyless panel offers the Ollama path into settings", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await withoutAProvider(tauriPage);
  await openRailTab(tauriPage, "Research Assistant");
  await expect(tauriPage.getByText("Run a local model with Ollama")).toBeVisible();
  await tauriPage.getByText("Run a local model with Ollama").click();
  await expect(tauriPage.getByText("Ollama")).toBeVisible({ timeout: 10_000 });
  await tauriPage.click('[aria-label="Close settings"]');
});

test("a stale provider preference does not recommend or expand that provider", async ({
  tauriPage,
}) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await withoutAProvider(tauriPage);

  const configured = await tauriPage.evaluate<boolean>(
    `window.__aiConnect?.("zai", "", "glm-4.5") ?? false`,
  );
  expect(configured, "__aiConnect devtools hook must be present").toBe(true);

  await openRailTab(tauriPage, "Research Assistant");
  await expect(tauriPage.getByText("Connect an AI provider")).toBeVisible();
  await tauriPage.getByText("Connect a provider").click();

  const card = tauriPage.getByTestId("ai-provider-card-zai");
  await expect(card.getByText("Active", { exact: true })).not.toBeVisible();
  await expect(card.getByText("Connected", { exact: true })).not.toBeVisible();
  await expect(card.locator('button[aria-expanded="false"]')).toBeVisible();
  await expect(card.locator('input[type="password"]')).not.toBeVisible();
  await tauriPage.click('[aria-label="Close settings"]');
  await expect(tauriPage.getByText("Connect an AI provider")).toBeVisible();
});
