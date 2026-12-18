import type { TauriPage } from "@srsholmes/tauri-playwright";
import { test, expect } from "../fixtures";
import {
  clickButton,
  createBlankProject,
  fillTextarea,
  openProject,
  openRailTab,
  readProjectText,
  shownPreview,
  waitLong,
  type Page,
} from "../helpers";
import { startMockAiServer, type MockAiServer } from "../mock-ai-server";
import { activatePreviewControl } from "../preview-menu";
import { scriptValue } from "../script-value";

const PROJECT = "Detached Cycle";
const TA = '[data-testid="ai-composer-input"]';
const PREVIEW = '[data-testid="detached-preview-window"]';

const COMPOSER = '[role="dialog"][aria-label="New annotation"]';

let server: MockAiServer;

test.beforeAll(async () => {
  server = await startMockAiServer();
});

test.afterAll(async () => {
  await server?.close();
});

async function openCycleProject(page: TauriPage) {
  await expect(page.locator('[data-testid="library"][data-projects-loaded="true"]')).toBeVisible({ timeout: 30_000 });
  const exists = await page.evaluate<boolean>(`document.body.innerText.includes(${scriptValue(PROJECT)})`);
  if (exists) await openProject(page, PROJECT);
  else await createBlankProject(page, PROJECT);
  await expect(page.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await page.click('[data-testid="toolbar-views"] button[aria-label="Split View"]');
  await expect(page.getByTestId("compile-status")).toHaveAttribute("data-severity", "ok", { timeout: 90_000 });
  const connected = await page.evaluate<boolean>(
    `window.__aiConnect?.("ollama", ${scriptValue(server.url)}, "llama3.2") ?? false`,
  );
  expect(connected, "__aiConnect devtools hook must be present").toBe(true);
  await page.evaluate(`import("/src/store/settings.ts").then(({ useSettingsStore }) => useSettingsStore.getState().setPdfReview(true))`);
}

async function detach(page: TauriPage): Promise<TauriPage> {
  await activatePreviewControl(page, "Open the PDF in a new window");
  const preview = await shownPreview(page);
  await preview.waitForFunction(`document.querySelector('[data-testid="pdf-renderer"]')?.dataset.pdfState === "ready"`, 60_000);
  return preview;
}

async function previewWindows(page: TauriPage) {
  for (;;) {
    const windows = await page.listWindows();
    if (Array.isArray(windows)) return windows.filter((window) => window.label === "preview");
  }
}

async function dockBack(page: TauriPage, preview: TauriPage) {
  await preview.evaluate(`setTimeout(() => document.querySelector('[data-testid="preview-reattach"]')?.click(), 0)`);
  await expect.poll(async () => (await previewWindows(page)).some((window) => window.visible)).toBe(false);
  await page.waitForFunction(`document.querySelector('[data-testid="pdf-renderer"]')?.dataset.pdfState === "ready"`, 60_000);
}

async function ask(page: Page, text: string, marker: string) {
  await openRailTab(page, "Research Assistant");
  await expect(page.locator(TA)).toBeVisible({ timeout: 10_000 });
  await fillTextarea(page, TA, text);
  await page.press(TA, "Enter");
  await waitLong(
    page,
    `document.body.innerText.includes(${scriptValue(marker)}) && !document.querySelector('[aria-label="Stop"]')`,
    60_000,
  );
}

function shows(target: TauriPage, selector: string): Promise<boolean> {
  return target.evaluate<boolean>(`!!document.querySelector(${scriptValue(selector)})`);
}

async function draftIn(target: TauriPage): Promise<string | null> {
  return target.evaluate<string | null>(`document.querySelector('${COMPOSER} textarea')?.value ?? null`);
}

async function press(target: TauriPage, scope: string, label: string) {
  const button = `Array.from(document.querySelector(${scriptValue(scope)})?.querySelectorAll("button") ?? []).find(
    (candidate) => [candidate.textContent?.trim(), candidate.getAttribute("aria-label")].includes(${scriptValue(label)}),
  )`;
  await target.waitForFunction(`!!${button}`, 10_000);
  await target.evaluate(`${button}.click()`);
}

async function reviewTurnOnPdf(page: TauriPage) {
  const actions = '[data-testid="turn-changes-actions"]';
  const button = `document.querySelector('[data-testid="turn-changes-review-pdf"]')`;
  await waitLong(page, `!!${button} || !!document.querySelector('${actions} [aria-label="More actions"]')`, 30_000);
  if (await page.evaluate<boolean>(`!!${button}`)) {
    await page.getByTestId("turn-changes-review-pdf").click();
    return;
  }
  await clickButton(page, actions, "More actions", 10_000, { press: "enter" });
  await clickButton(page, '[role="menu"]', "Review on PDF", 10_000);
}

async function giveThePdfRoom(page: TauriPage, room: boolean) {
  await page.evaluate(
    `import("/src/store/settings.ts").then(({ useSettingsStore }) => { useSettingsStore.setState({ viewMode: ${room ? '"pdf"' : '"split"'}, assistantOpen: ${!room} }); return true; })`,
  );
}

async function openAnnotations(target: TauriPage) {
  const open = await target.evaluate<boolean>(`!!document.querySelector("#pdf-annotations-panel")`);
  if (!open) await target.locator('button[aria-label^="Annotations"][aria-pressed]').click();
  await target.waitForFunction(`!!document.querySelector("#pdf-annotations-panel")`, 15_000);
}

async function selectInPdf(target: TauriPage, wanted: string) {
  await target.waitForFunction(
    `Array.from(document.querySelectorAll('.textLayer span')).some((span) => (span.textContent || '').includes(${scriptValue(wanted)}))`,
    30_000,
  );
  await target.evaluate(`(() => {
    const span = Array.from(document.querySelectorAll('.textLayer span')).find((candidate) => (candidate.textContent || '').includes(${scriptValue(wanted)}));
    const node = span.firstChild;
    const start = node.textContent.indexOf(${scriptValue(wanted)});
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + ${wanted.length});
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  })()`);
}

test("the assistant's page reveal goes to the PDF in its own window, which stays there, and the reply says where", async ({ tauriPage }) => {
  test.setTimeout(180_000);
  const page = tauriPage as TauriPage;
  await openCycleProject(page);
  const preview = await detach(page);
  try {
    server.resetRequests();
    server.setToolCall({ name: "show_location", args: { page: 1 }, then: "REVEALSHOWN31" });
    await ask(page, "Show me the first page of the PDF.", "REVEALSHOWN31");
    expect(server.requestCount(), "the agent must take a second turn with the tool result").toBeGreaterThan(1);
    expect(server.requestBodies().some((body) => body.includes("The PDF is in its own window, so page 1 is shown there."))).toBe(true);
    await expect
      .poll(() => preview.evaluate<string | null>(`document.querySelector('${PREVIEW}')?.getAttribute("data-preview-page") ?? null`))
      .toBe("1");
    expect((await previewWindows(page)).some((window) => window.visible)).toBe(true);
    expect(await shows(page, '[data-testid="preview-pane"]')).toBe(false);
  } finally {
    server.setToolCall(null);
    await dockBack(page, preview);
  }
});

test("a review, a half-written annotation and an AI review run all survive a full detach and dock-back cycle", async ({ tauriPage }) => {
  test.setTimeout(360_000);
  const page = tauriPage as TauriPage;
  await openCycleProject(page);
  const source = await readProjectText(page, "main.tex");
  const changed = source.replace(
    /Write your[^\n]*/u,
    `Write your introduction here, and cite the 1971 hypothesis (attempt ${test.info().retry + 1}).`,
  );
  expect(changed).not.toBe(source);
  server.setToolCall({ name: "write_file", args: { path: "main.tex", content: changed }, then: "TURNWROTE58" });
  await openRailTab(page, "Research Assistant");
  await fillTextarea(page, TA, "Rewrite the first sentence of the introduction.");
  await page.press(TA, "Enter");
  const approve = page.getByTestId("approval-approve");
  await expect(approve).toBeVisible({ timeout: 30_000 });
  await approve.click();
  await waitLong(page, `document.body.innerText.includes("TURNWROTE58") && !document.querySelector('[aria-label="Stop"]')`, 60_000);
  server.setToolCall(null);
  await expect(page.getByTestId("compile-status")).toHaveAttribute("data-severity", "ok", { timeout: 90_000 });

  await reviewTurnOnPdf(page);
  await expect
    .poll(
      () =>
        page.evaluate<string | null>(
          `document.querySelector('[data-testid="preview-pane"]')?.getAttribute("data-preview-review") ?? null`,
        ),
      { timeout: 30_000 },
    )
    .not.toBeNull();
  await page.waitForFunction(`document.querySelectorAll(".pdf-mark").length > 0`, 30_000);

  let preview = await detach(page);
  try {
    await preview.waitForFunction(`!!document.querySelector('[data-testid="pdf-review-view"]')`, 30_000);
    await preview.waitForFunction(`document.querySelectorAll(".pdf-mark").length > 0`, 30_000);
    expect(await shows(page, '[data-testid="preview-pane"]')).toBe(false);

    await selectInPdf(preview, "Introduction");
    await press(preview, COMPOSER, "Comment");
    await fillTextarea(preview, `${COMPOSER} textarea`, "Say which introduction.");
    expect(await draftIn(preview)).toBe("Say which introduction.");

    server.setStreamDelay(45_000);
    server.setReply(
      JSON.stringify([{ path: "main.tex", line: 1, quote: "Introduction", comment: "Name the field here.", replacement: "" }]),
    );
    await openAnnotations(preview);
    await press(preview, "#pdf-annotations-panel", "Review with AI");
    await preview.waitForFunction(`!!document.querySelector('[data-testid="ai-review-status"]')`, 15_000);

    await dockBack(page, preview);
    await giveThePdfRoom(page, true);
    await page.waitForFunction(`!!document.querySelector('[data-testid="pdf-review-view"]')`, 30_000);
    await expect.poll(() => draftIn(page), { timeout: 15_000 }).toBe("Say which introduction.");
    await openAnnotations(page);
    await expect.poll(() => shows(page, '[data-testid="ai-review-status"]'), { timeout: 10_000 }).toBe(true);

    preview = await detach(page);
    await preview.waitForFunction(`!!document.querySelector('[data-testid="pdf-review-view"]')`, 30_000);
    await expect.poll(() => draftIn(preview), { timeout: 15_000 }).toBe("Say which introduction.");
    await openAnnotations(preview);
    await expect
      .poll(() => preview.evaluate<boolean>(`document.body.innerText.includes("Name the field here.")`), { timeout: 90_000 })
      .toBe(true);
    expect(await previewWindows(page)).toHaveLength(1);
  } finally {
    server.setStreamDelay(0);
    server.setReply("MOCKREPLY");
    await dockBack(page, preview);
    await giveThePdfRoom(page, false);
  }
});
