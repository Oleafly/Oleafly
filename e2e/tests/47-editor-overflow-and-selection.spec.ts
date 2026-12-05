import { test, expect } from "../fixtures";
import {
  caretIn,
  clickToolbarControl,
  closeAssistant,
  openProject,
  pressGlobal,
  selectWord,
} from "../helpers";

test("toolbar overflow menu surfaces controls that don't fit the bar", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  // The LaTeX toolbar mounts once engine/file-type detection resolves, which
  // can land a beat after .cm-content itself. On a narrow CI window Bold can
  // already sit in overflow at mount, so accept either the bar control or the
  // overflow trigger as proof the toolbar exists.
  await tauriPage.waitForFunction(
    `!!document.querySelector('[aria-label="Bold"][aria-keyshortcuts]')
      || !!document.querySelector('[aria-label="More formatting options"]')`,
    10_000,
  );

  await tauriPage.evaluate(
    `(() => {
      const anchor = document.querySelector('[aria-label="Bold"][aria-keyshortcuts]')
        || document.querySelector('[aria-label="More formatting options"]');
      // The anchor's direct parent is the Tooltip wrapper <span>, not the
      // toolbar's measured flex container - walk up to the element that
      // actually has the fitCount ResizeObserver attached (it uniquely
      // carries both flex-1 and overflow-hidden in this toolbar).
      const container = anchor && anchor.closest('.overflow-hidden');
      if (!container) throw new Error('toolbar container not found');
      container.style.width = '20px';
      container.style.flex = 'none';
      return true;
    })()`,
  );
  await tauriPage.waitForFunction(
    `(() => {
      const bar = document.querySelector('[aria-label="More formatting options"]');
      return !!bar && !document.querySelector('[aria-label="Bold"][aria-keyshortcuts]');
    })()`,
    10_000,
  );
  await tauriPage.evaluate(
    `document.querySelector('[aria-label="More formatting options"]').click()`,
  );
  await tauriPage.waitForFunction(
    `document.body.innerText.includes('Bold') && document.body.innerText.includes('Italic')`,
    10_000,
  );
});

test("forward SyncTeX switches to split view and locates the PDF position", async ({
  tauriPage,
}) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await tauriPage.evaluate(
    `import("/src/store/settings.ts").then(({ useSettingsStore }) =>
      useSettingsStore.getState().setViewMode("split"),
    )`,
  );
  await closeAssistant(tauriPage);
  await pressGlobal(tauriPage, "Enter", { meta: true });
  await expect(tauriPage.getByTestId("compile-status")).toHaveAttribute("data-severity", "ok", {
    timeout: 90_000,
  });

  await tauriPage.click('[aria-label="Source View"]');
  await expect(tauriPage.locator('[aria-label="Source View"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(tauriPage.locator(".pdf-canvas")).toBeHidden();

  await caretIn(tauriPage, "here.", 1, "end");
  await clickToolbarControl(tauriPage, '[aria-label="Go to PDF (SyncTeX)"]', "Go to PDF (SyncTeX)");
  await expect(tauriPage.locator('[aria-label="Split View"]')).toHaveAttribute(
    "aria-pressed",
    "true",
    { timeout: 10_000 },
  );
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible({ timeout: 20_000 });

  await tauriPage.click('[aria-label="Split View"]');
});

test("selecting text in the editor reveals the Ask AI action bubble", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });

  await tauriPage.evaluate(
    `(() => {
      window.__lastAiSelectionPrompt = null;
      window.addEventListener('oleafly:ai-selection-action', (e) => {
        window.__lastAiSelectionPrompt = e.detail.prompt;
      }, { once: true });
      return true;
    })()`,
  );

  await selectWord(tauriPage, "Write");
  await tauriPage.waitForFunction(`window.getSelection().toString() === 'Write'`, 5_000);
  const bubble = tauriPage.getByText("Ask AI", { exact: true });
  await expect(bubble).toBeVisible({ timeout: 5_000 });

  await bubble.click();
  await expect(tauriPage.getByText("Paraphrase", { exact: true })).toBeVisible();
  await expect(tauriPage.getByText("Improve Writing", { exact: true })).toBeVisible();
  await expect(tauriPage.getByText("Fix Grammar & Style", { exact: true })).toBeVisible();
  await expect(tauriPage.getByText("Expand & Elaborate", { exact: true })).toBeVisible();
  await expect(tauriPage.getByText("Find References", { exact: true })).toBeVisible();

  await tauriPage.getByText("Improve Writing", { exact: true }).click();
  await tauriPage.waitForFunction(`typeof window.__lastAiSelectionPrompt === 'string'`, 5_000);
  const detail = await tauriPage.evaluate<string>(`window.__lastAiSelectionPrompt`);
  expect(detail).toContain("Write");

  await tauriPage.waitForFunction(
    `import("/src/store/inlineEdit.ts").then(({ useInlineEditStore }) => {
      const session = useInlineEditStore.getState().session;
      return !!session && session.original === "Write"
        && session.instruction.startsWith("Improve the clarity");
    })`,
    5_000,
  );
  expect(
    await tauriPage.evaluate<string>(
      `import("/src/store/settings.ts").then(({ useSettingsStore }) =>
        useSettingsStore.getState().railTab)`,
    ),
  ).not.toBe("ai");

  await tauriPage.evaluate(
    `import("/src/store/inlineEdit.ts").then(({ useInlineEditStore }) =>
      useInlineEditStore.getState().reset())`,
  );
});
