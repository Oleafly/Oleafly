import { test, expect } from "../fixtures";
import { closeAssistant, fillTextarea, openProject, selectWord, waitLong, type Page } from "../helpers";
import { startMockAiServer, type MockAiServer } from "../mock-ai-server";

let server: MockAiServer;

test.beforeAll(async () => {
  server = await startMockAiServer();
});
test.afterAll(async () => {
  await server?.close();
});

const KEEP = "Keep every LaTeX command exactly as it is.";
const QUOTES = "Don't change anything inside quotation marks.";
const ACTIONS = '[data-testid="inline-ai-actions"] button';
const PROMPT = '[data-testid="inline-ai-composer"] textarea';

async function connectWithSavedInstructions(page: Page) {
  await openProject(page, "E2E Doc");
  await expect(page.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  const ok = await page.evaluate<boolean>(
    `window.__aiConnect?.("ollama", ${JSON.stringify(server.url)}, "llama3.2") ?? false`,
  );
  expect(ok, "__aiConnect devtools hook must be present").toBe(true);
  await page.evaluate(
    `import("/src/lib/tauri.ts").then(async ({ getConfig, setConfig }) => {
      const cfg = await getConfig();
      const next = {
        ...cfg,
        ai_system_prompt: "Always write in British English.",
        ai_saved_instructions: [
          { id: "e2e-keep", name: "Keep commands", text: ${JSON.stringify(KEEP)} },
          { id: "e2e-quotes", name: "Quoted text", text: ${JSON.stringify(QUOTES)} },
        ],
        ai_saved_instruction_uses: {},
      };
      await setConfig(next);
      window.dispatchEvent(new CustomEvent("oleafly:ai-config-changed", { detail: next }));
      return true;
    })`,
  );
  await page.evaluate(
    `import("/src/store/inlineEdit.ts").then(({ useInlineEditStore }) => {
      useInlineEditStore.getState().reset();
    })`,
  );
  await closeAssistant(page);
}

async function savedConfig(page: Page) {
  return page.evaluate<{ names: string[]; uses: Record<string, number> }>(
    `import("/src/lib/tauri.ts").then(async ({ getConfig }) => {
      const cfg = await getConfig();
      return {
        names: (cfg.ai_saved_instructions ?? []).map((entry) => entry.name),
        uses: cfg.ai_saved_instruction_uses ?? {},
      };
    })`,
  );
}

async function restoreWrite(page: Page, written: string) {
  await page.evaluate(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      const from = view.state.doc.toString().indexOf(${JSON.stringify(written)});
      if (from >= 0) view.dispatch({ changes: { from, to: from + ${written.length}, insert: "Write" } });
      return true;
    })`,
  );
}

async function openOnFirstLine(page: Page) {
  await page.evaluate(
    `Promise.all([
      import("/src/components/editor/cm/controller.ts"),
      import("/src/store/inlineEdit.ts"),
    ]).then(([{ getEditorView }, { useInlineEditStore }]) => {
      const view = getEditorView();
      const line = view.state.doc.line(1);
      view.dispatch({ selection: { anchor: line.from, head: line.to } });
      useInlineEditStore.getState().open({ from: line.from, to: line.to, original: line.text });
      return true;
    })`,
  );
  await expect(page.locator(PROMPT)).toBeVisible({ timeout: 10_000 });
}

test("a saved instruction runs from the Ask AI box and counts its use", async ({ tauriPage }) => {
  test.setTimeout(90_000);
  await connectWithSavedInstructions(tauriPage);
  server.setToolCall(null);
  server.setReply("```latex\nRewritten\n```");
  server.resetRequests();

  await selectWord(tauriPage, "Write");
  await tauriPage.getByText("Ask AI", { exact: true }).click();
  const saved = tauriPage.locator(ACTIONS).filter({ hasText: "Quoted text" });
  await expect(saved).toBeVisible({ timeout: 10_000 });
  await expect(tauriPage.locator(ACTIONS).filter({ hasText: "Improve writing" })).toBeVisible();
  await saved.click();
  await expect(tauriPage.locator('button[data-testid="inline-ai-accept"]')).toBeVisible({ timeout: 30_000 });

  const body = server.requestBodies().at(-1) ?? "";
  expect(body).toContain("inside quotation marks");
  expect(body).not.toContain("exactly as it is");
  expect(body).toContain("USER_PREFERENCES");
  expect(body).toContain("Always write in British English.");
  expect(body).toContain("Context before:");
  expect(body).not.toContain("Context after:");

  await tauriPage.locator('button[data-testid="inline-ai-accept"]').click();
  await waitLong(tauriPage, `document.querySelector(".cm-content")?.textContent?.includes("Rewritten") === true`, 10_000);
  expect(await tauriPage.locator(".cm-content").textContent()).not.toContain("```");
  await expect.poll(async () => (await savedConfig(tauriPage)).uses, { timeout: 10_000 }).toEqual({ "e2e-quotes": 1 });
  await restoreWrite(tauriPage, "Rewritten");
});

test("a typed instruction can be saved from the review and refined into a second version", async ({ tauriPage }) => {
  test.setTimeout(90_000);
  await connectWithSavedInstructions(tauriPage);
  server.setToolCall(null);
  server.setReply("Rewritten again");
  server.resetRequests();

  await openOnFirstLine(tauriPage);
  await fillTextarea(tauriPage, PROMPT, "Use a formal tone throughout");
  await tauriPage.locator(PROMPT).press("Enter");
  await expect(tauriPage.locator('button[data-testid="inline-ai-accept"]')).toBeVisible({ timeout: 30_000 });
  expect(server.requestBodies().at(-1) ?? "").toContain("Instruction: Use a formal tone throughout");

  await tauriPage.locator('[data-testid="inline-ai-more"]').click();
  await tauriPage.waitForFunction(
    `(() => {
      const item = document.querySelector('[role="menu"][data-state="open"] [data-testid="inline-ai-save-instruction"]');
      if (!(item instanceof HTMLElement) || item.getClientRects().length === 0) return false;
      item.click();
      return true;
    })()`,
    10_000,
  );
  await expect.poll(async () => (await savedConfig(tauriPage)).names, { timeout: 10_000 }).toEqual([
    "Keep commands",
    "Quoted text",
    "Use a formal tone throughout",
  ]);

  server.setReply("Shorter again");
  await fillTextarea(tauriPage, PROMPT, "Shorter");
  await tauriPage.locator(PROMPT).press("Enter");
  await expect(tauriPage.getByText("Version 2 of 2", { exact: true })).toBeVisible({ timeout: 30_000 });
  const refine = server.requestBodies().at(-1) ?? "";
  expect(refine).toContain("Your last revision of the selected text:");
  expect(refine).toContain("Rewritten again");
  expect(refine).toContain("Instruction: Shorter");

  await tauriPage.locator('button[data-testid="inline-ai-reject"]').click();
  await expect(tauriPage.locator(".cm-inline-prompt")).toHaveCount(0);
});
