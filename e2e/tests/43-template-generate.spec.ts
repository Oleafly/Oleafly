import { test, expect } from "../fixtures";
import { fillTextarea, openGallery, waitLong } from "../helpers";
import { startMockAiServer, type MockAiServer } from "../mock-ai-server";

let server: MockAiServer;

test.beforeAll(async () => {
  server = await startMockAiServer();
});
test.afterAll(async () => {
  await server?.close();
});

const MODAL = '[data-testid="template-generate-modal"]';
const COMPOSER = `${MODAL} [data-testid="ai-composer-input"]`;
const DESCRIPTION = "A short markdown note template";
const DRAFT = {
  name: "E2E Generated Note",
  engine: "markdown",
  description: "Generated during e2e.",
  source: "---\ntitle: Generated\n---\n\n# Generated Note\n\nBody.\n",
};

test("generate with AI chats a template into the library", async ({ tauriPage }) => {
  test.setTimeout(150_000);
  const ok = await tauriPage.evaluate<boolean>(
    `window.__aiConnect?.("ollama", ${JSON.stringify(server.url)}, "llama3.2") ?? false`,
  );
  expect(ok, "__aiConnect devtools hook must be present").toBe(true);
  server.setToolCall({ name: "set_template", args: DRAFT, then: "Here is a first draft of your note template." });
  try {
    await openGallery(tauriPage);
    await expect(tauriPage.locator('[data-testid="generate-template-with-ai"]')).toBeVisible({
      timeout: 20_000,
    });
    await tauriPage.click('[data-testid="generate-template-with-ai"]');
    await expect(tauriPage.locator(MODAL)).toBeVisible();
    await tauriPage.click('[data-testid="template-generate-kind-other"]');
    await tauriPage.click('[data-testid="template-generate-next"]');
    await fillTextarea(tauriPage, '[data-testid="template-generate-input"]', DESCRIPTION);
    await expect(tauriPage.locator('[data-testid="template-generate-request"]')).toContainText(DESCRIPTION);
    await tauriPage.click('[data-testid="template-generate-review"]');

    await waitLong(
      tauriPage,
      `(document.querySelector(${JSON.stringify(COMPOSER)})?.value ?? "").includes(${JSON.stringify(DESCRIPTION)})`,
      30_000,
    );
    await tauriPage.press(COMPOSER, "Enter");

    await expect(tauriPage.locator('[data-testid="template-generate-preview"]')).toBeVisible({ timeout: 30_000 });
    await waitLong(
      tauriPage,
      `(() => {
        const save = document.querySelector('[data-testid="template-generate-save"]');
        return !!save && !save.disabled && document.querySelector(${JSON.stringify(MODAL)}).innerText.includes(${JSON.stringify(DRAFT.name)});
      })()`,
      60_000,
    );
    await tauriPage.click('[data-testid="template-generate-save"]');
    await waitLong(
      tauriPage,
      `!!document.querySelector('[data-testid="template-card-e2e-generated-note"]')`,
      20_000,
    );
  } finally {
    server.setToolCall(null);
  }
});
