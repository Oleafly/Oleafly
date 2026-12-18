import { test, expect } from "../fixtures";
import {
  clickAssistantMenuItem,
  closeChatUsage,
  createBlankProject,
  expectCompletedReadFile,
  fillTextarea,
  openChatUsage,
  openProject,
  openRailTab,
  waitLong,
  type Page,
} from "../helpers";

const HOST = process.env.E2E_OLLAMA_HOST || "http://localhost:11434";
const MODEL = process.env.E2E_OLLAMA_MODEL || "llama3.2:3b";

const PROJECT = "Agent Ollama";
const TA = '[data-testid="ai-composer-input"]';

const REPLY_TIMEOUT = 120_000;

let available = false;

test.beforeAll(async () => {
  try {
    const response = await fetch(`${HOST}/v1/models`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return;
    const body = (await response.json()) as { data?: { id: string }[] };
    available = (body.data ?? []).some((m) => m.id === MODEL);
  } catch {
    available = false;
  }
});

async function openOllamaProject(page: Page) {
  const exists = await page.evaluate<boolean>(
    `document.body.innerText.includes(${JSON.stringify(PROJECT)})`,
  );
  if (exists) {
    await openProject(page, PROJECT);
  } else {
    await createBlankProject(page, PROJECT);
  }
  await expect(page.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
}

async function connectOllama(page: Page, host = HOST) {
  const ok = await page.evaluate<boolean>(`
    (async () => {
      const { getConfig, setConfig } = await import("/src/lib/tauri.ts");
      const cfg = await getConfig();
      await setConfig({
        ...cfg,
        ai_keys: { ...cfg.ai_keys, ollama: ${JSON.stringify(host)} },
        ai_provider: "ollama",
        ai_model: ${JSON.stringify(MODEL)},
      });
      window.dispatchEvent(new CustomEvent("oleafly:ai-config-changed"));
      return true;
    })()
  `);
  expect(ok).toBe(true);
}

async function openChat(page: Page) {
  await openRailTab(page, "Research Assistant");
  await expect(page.locator(TA)).toBeVisible({ timeout: 10_000 });
}

async function ask(page: Page, text: string) {
  await fillTextarea(page, TA, text);
  await page.press(TA, "Enter");
}

const TOOLS = '[data-testid="assistant-tools"]';

async function openTools(page: Page) {
  await clickAssistantMenuItem(page, "Tools");
  await waitLong(page, `!!document.querySelector('${TOOLS} [data-testid="assistant-tools-Files-toggle"]')`, 20_000);
}

async function closeTools(page: Page) {
  await page.click('[data-testid="settings-close"]');
  await waitLong(page, `!document.querySelector('[data-testid="settings-close"]')`, 10_000);
}

async function limitTools(page: Page, readFile = false) {
  await openTools(page);
  await page.getByText("Disable all", { exact: true }).click();
  await waitLong(page, `!document.querySelector('${TOOLS} [role="switch"][aria-checked="true"]')`, 10_000);
  if (readFile) {
    await page.click('[data-testid="assistant-tools-Files-toggle"]');
    await waitLong(page, `!!document.querySelector('${TOOLS} [aria-label="Enable read_file"]')`, 10_000);
    await page.click(`${TOOLS} [aria-label="Enable read_file"]`);
    await waitLong(page, `document.querySelector('${TOOLS} [aria-label="Enable read_file"]')?.getAttribute("aria-checked") === "true"`, 10_000);
  }
  await closeTools(page);
}

async function waitForRun(page: Page, timeoutMs = REPLY_TIMEOUT) {
  await waitLong(page, `!!document.querySelector('[aria-label="Stop"]')`, 30_000);
  await waitLong(page, `!document.querySelector('[aria-label="Stop"]')`, timeoutMs);
}

test.describe("local Ollama", () => {
  test.beforeEach(() => {
    // Ignored on purpose when no local Ollama daemon serves the model.
    test.skip(!available, `no Ollama daemon at ${HOST} serving ${MODEL}`);
  });

  test("lists locally pulled models with no credential configured", async ({ tauriPage }) => {
    test.setTimeout(REPLY_TIMEOUT);
    await openOllamaProject(tauriPage);
    await connectOllama(tauriPage);

    const models = await tauriPage.evaluate<{ id: string }[]>(`
      (async () => {
        const { agentListModels } = await import("/src/lib/tauri.ts");
        return await agentListModels({ providerId: "ollama" });
      })()
    `);

    expect(models.length, "no local models were listed").toBeGreaterThan(0);
    expect(models.map((m) => m.id)).toContain(MODEL);
  });

  test("streams a real reply from a local model", async ({ tauriPage }) => {
    test.setTimeout(REPLY_TIMEOUT);
    await openOllamaProject(tauriPage);
    await connectOllama(tauriPage);
    await openChat(tauriPage);

    await limitTools(tauriPage);
    await ask(tauriPage, "Reply with exactly this word and nothing else: pineapple");
    await waitLong(
      tauriPage,
      `Array.from(document.querySelectorAll('[data-message-role="assistant"]')).at(-1)?.textContent.includes("pineapple") && !document.querySelector('[aria-label="Stop"]')`,
      REPLY_TIMEOUT,
    );
  });

  test("records the usage frame a local daemon reports", async ({ tauriPage }) => {
    test.setTimeout(REPLY_TIMEOUT);
    await openOllamaProject(tauriPage);
    await connectOllama(tauriPage);
    await openChat(tauriPage);

    await limitTools(tauriPage);
    await ask(tauriPage, "Say OK.");
    await waitForRun(tauriPage);

    await openChatUsage(tauriPage);
    const usage = tauriPage.getByTestId("ai-run-usage");
    await expect(usage).toBeVisible({ timeout: 10_000 });
    expect(await usage.textContent()).toMatch(/[1-9]/);
    await closeChatUsage(tauriPage);
  });

  test("runs a tool call against the project on a local model", async ({ tauriPage }) => {
    test.setTimeout(REPLY_TIMEOUT);
    await openOllamaProject(tauriPage);
    await connectOllama(tauriPage);
    await openChat(tauriPage);

    await limitTools(tauriPage, true);
    await ask(tauriPage, "Use the read_file tool to read main.tex. Then say DONE.");
    await waitForRun(tauriPage);
    await expectCompletedReadFile(tauriPage);
    await openTools(tauriPage);
    await tauriPage.getByText("Enable all", { exact: true }).click();
    await closeTools(tauriPage);
  });

  test("a host pasted with a trailing slash still reaches the daemon", async ({ tauriPage }) => {
    test.setTimeout(REPLY_TIMEOUT);
    await openOllamaProject(tauriPage);

    await connectOllama(tauriPage, `${HOST}/`);

    const models = await tauriPage.evaluate<{ id: string }[]>(`
      (async () => {
        const { agentListModels } = await import("/src/lib/tauri.ts");
        return await agentListModels({ providerId: "ollama" });
      })()
    `);
    expect(models.length).toBeGreaterThan(0);
  });

  test("the host is stored and shown, never treated as a secret", async ({ tauriPage }) => {
    test.setTimeout(REPLY_TIMEOUT);
    await openOllamaProject(tauriPage);
    await connectOllama(tauriPage);

    const stored = await tauriPage.evaluate<string>(`
      (async () => {
        const { getConfig } = await import("/src/lib/tauri.ts");
        return (await getConfig()).ai_keys.ollama || "";
      })()
    `);
    expect(stored).toBe(HOST);
  });
});
