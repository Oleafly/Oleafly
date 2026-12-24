import { test, expect } from "../fixtures";
import type { TauriPage } from "@srsholmes/tauri-playwright";
import { activatePreviewControl, closePreviewMenus, openExportMenu, openZoomMenu, pressVisibleMenuItem } from "../preview-menu";
import {
  compileAndProbe,
  createBlankProject,
  createProjectFromTemplate,
  getCompiledPdfProbe,
  openProject,
  openSettings,
  readCompiledPdfBase64,
  readProjectBase64,
  revealLibraryProject,
  setEditorContent,
  shownPreview,
  showView,
} from "../helpers";

const OPEN_OVERFLOW = `(() => {
  const trigger = document.querySelector('[aria-label="More preview controls"]');
  if (!(trigger instanceof HTMLElement)) return false;
  trigger.focus();
  trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  return true;
})()`;

const CLOSE_OVERFLOW = `document.dispatchEvent(
  new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
)`;

/**
 * The current page, however the toolbar is presenting it. Below the collapse
 * threshold the navigation group moves into the overflow menu, which reports
 * "Page N of M" on a submenu trigger and has no page-number input (see the
 * renderMenu comment in PreviewPane). WebView2 lays the bar out wider than
 * WebKit, so Windows collapses at window sizes where Linux and macOS do not.
 */
async function pageValue(tauriPage: TauriPage): Promise<string> {
  const field = tauriPage.locator('[aria-label="Page number"]');
  if (await field.isVisible()) {
    return await tauriPage.evaluate<string>(
      `document.querySelector('[aria-label="Page number"]').value`,
    );
  }
  await tauriPage.evaluate(OPEN_OVERFLOW);
  await expect(tauriPage.getByRole("menu")).toBeVisible();
  const reported = await tauriPage.evaluate<string>(
    `(() => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find(
        (el) => /^Page \\d+ of \\d+$/.test((el.textContent || "").trim()),
      );
      return item ? (item.textContent || "").trim().split(" ")[1] : "";
    })()`,
  );
  await tauriPage.evaluate(CLOSE_OVERFLOW);
  return reported;
}

async function expectPage(tauriPage: TauriPage, expected: string) {
  const deadline = Date.now() + 15_000;
  let seen = "";
  for (;;) {
    seen = await pageValue(tauriPage);
    if (seen === expected) return;
    if (Date.now() > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  expect(seen).toBe(expected);
}

async function stepPage(tauriPage: TauriPage, label: "Next page" | "Previous page") {
  const inline = tauriPage.locator(`[aria-label="${label}"]`);
  if (await inline.isVisible()) {
    await inline.click();
    return;
  }
  await tauriPage.evaluate(OPEN_OVERFLOW);
  await expect(tauriPage.getByRole("menu")).toBeVisible();
  await tauriPage.evaluate(
    `(() => {
      const trigger = [...document.querySelectorAll('[role="menuitem"]')].find(
        (el) => /^Page \\d+ of \\d+$/.test((el.textContent || "").trim()),
      );
      trigger?.click();
      return !!trigger;
    })()`,
  );
  await tauriPage.waitForFunction(
    `[...document.querySelectorAll('[role="menuitem"]')].some(
      (el) => (el.textContent || "").trim() === ${JSON.stringify(label)},
    )`,
    10_000,
  );
  await tauriPage.evaluate(
    `(() => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find(
        (el) => (el.textContent || "").trim() === ${JSON.stringify(label)},
      );
      item?.click();
      return !!item;
    })()`,
  );
  await tauriPage.evaluate(CLOSE_OVERFLOW);
}

async function selectPageLayout(
  tauriPage: TauriPage,
  label: "Single page view" | "Two-page view",
  value: "single" | "double",
) {
  await activatePreviewControl(tauriPage, label);
  await expect(tauriPage.getByTestId("preview-pane")).toHaveAttribute(
    "data-preview-layout",
    value,
  );
}

async function openSavePdfDialog(tauriPage: TauriPage) {
  await activatePreviewControl(tauriPage, "Save PDF to project");
}

test.beforeEach(async ({ tauriPage }) => {
  test.setTimeout(240_000);
  await expect(
    tauriPage.locator('[data-testid="library"][data-projects-loaded="true"]'),
  ).toBeVisible({ timeout: 30_000 });
  const hasBaseline = await revealLibraryProject(tauriPage, "E2E Doc");
  if (hasBaseline) {
    await openProject(tauriPage, "E2E Doc");
  } else {
    await createBlankProject(tauriPage, "E2E Doc");
  }
  await showView(tauriPage, "split");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await expect(tauriPage.getByTestId("compile-status")).toHaveAttribute("data-severity", "ok", {
    timeout: 180_000,
  });
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible({ timeout: 30_000 });
  await expect(tauriPage.locator('[data-testid="compile-button"]')).toBeEnabled({ timeout: 60_000 });
});

function zoomPercent(page: Parameters<typeof openZoomMenu>[0]) {
  return page.evaluate<number>(
    `Math.round(Number(document.querySelector('[data-page="1"]')?.style.getPropertyValue('--scale-factor')) * 100)`,
  );
}

async function chooseZoom(page: Parameters<typeof openZoomMenu>[0], label: string) {
  await openZoomMenu(page);
  await pressVisibleMenuItem(page, label, "Enter");
}

test("zoom controls change the zoom level", async ({ tauriPage }) => {
  const zoom = () => zoomPercent(tauriPage);
  await chooseZoom(tauriPage, "100%");
  await expect.poll(zoom).toBe(100);
  const activate = async (label: "Zoom in" | "Zoom out") => {
    const inline = tauriPage.locator(`[aria-label="${label}"]`);
    if (await inline.isVisible()) await inline.click();
    else await chooseZoom(tauriPage, label);
  };
  await activate("Zoom in");
  await expect.poll(zoom).toBe(120);
  await activate("Zoom out");
  await expect.poll(zoom).toBe(100);
});

test("zoom menu applies presets and calculated fit scales", async ({ tauriPage }) => {
  const zoom = () => zoomPercent(tauriPage);

  for (const preset of ["25%", "50%", "75%", "100%", "150%", "200%", "400%"]) {
    await chooseZoom(tauriPage, preset);
    await expect.poll(zoom).toBe(Number(preset.slice(0, -1)));
  }
  await expect(tauriPage.locator('[aria-label="Zoom in"]')).toBeDisabled();
  await chooseZoom(tauriPage, "100%");
  await expect.poll(zoom).toBe(100);
  await tauriPage.locator('[aria-label="Zoom in"]').click();
  await expect.poll(zoom).toBe(120);
  await tauriPage.locator('[aria-label="Zoom out"]').click();
  await expect.poll(zoom).toBe(100);

  await chooseZoom(tauriPage, "Fit to width");
  const widthScale = await zoom();
  expect(widthScale).toBeGreaterThanOrEqual(25);
  expect(widthScale).toBeLessThan(400);

  await chooseZoom(tauriPage, "Fit to height");
  const heightScale = await zoom();
  expect(heightScale).toBeGreaterThanOrEqual(25);
  expect(heightScale).toBeLessThan(400);
});

test("one-page documents hide the layout toggles and bound page navigation", async ({
  tauriPage,
}) => {
  await expect(tauriPage.locator('[aria-label="Two-page view"]')).not.toBeVisible();
  await expect(tauriPage.locator('[aria-label="Single page view"]')).not.toBeVisible();
  if (await tauriPage.evaluate<boolean>(OPEN_OVERFLOW)) {
    await expect(tauriPage.getByRole("menu")).toBeVisible();
    await expect(tauriPage.locator('[role="menuitemradio"]')).not.toBeVisible();
    await closePreviewMenus(tauriPage);
  }
  await expect(tauriPage.locator('[aria-label="Previous page"]')).toBeDisabled();
  await expect(tauriPage.locator('[aria-label="Next page"]')).toBeDisabled();

  // The page position, however the toolbar is currently showing it. Below the
  // collapse threshold the navigation group moves into the overflow menu, and
  // that form deliberately has no page-number input - it reports "Page N of M"
  // instead (see the renderMenu comment in PreviewPane). Asserting on the input
  // alone therefore fails purely because the window is narrow, which is what
  // WebView2 does at the same size that WebKit still fits.
  const pageField = tauriPage.locator('[aria-label="Page number"]');
  if (await pageField.isVisible()) {
    await expect(pageField).toHaveValue("1");
    return;
  }
  const moreControls = tauriPage.locator('[aria-label="More preview controls"]');
  await expect(moreControls).toBeVisible();
  await moreControls.focus();
  await moreControls.press("Enter");
  await expect(tauriPage.getByRole("menu")).toBeVisible();
  await expect(tauriPage.getByText("Page 1 of 1", { exact: true })).toBeVisible();
  await tauriPage.evaluate(
    `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
  );
});

test("multi-page layout, previous/next, and direct page jump all navigate", async ({
  tauriPage,
}) => {
  await tauriPage.click('[aria-label="Home"]');
  await expect(tauriPage.getByTestId("library")).toBeVisible({ timeout: 30_000 });
  await createBlankProject(tauriPage, `E2E Preview Pages ${Date.now().toString(36)}`);
  await setEditorContent(
    tauriPage,
    String.raw`\documentclass{article}
\begin{document}
Page one
\newpage
Page two
\newpage
Page three
\end{document}
`,
  );
  await compileAndProbe(tauriPage, 150_000);
  await tauriPage.waitForFunction(
    `(document.body.innerText || '').includes('of 3')`,
    120_000,
  );

  await expectPage(tauriPage, "1");
  await stepPage(tauriPage, "Next page");
  await expectPage(tauriPage, "2");
  await stepPage(tauriPage, "Next page");
  await expectPage(tauriPage, "3");
  await stepPage(tauriPage, "Previous page");
  await expectPage(tauriPage, "2");
  // Pages 1 and 2 share the first row, which goes by the page on its left.
  await selectPageLayout(tauriPage, "Two-page view", "double");
  await expectPage(tauriPage, "1");
  await selectPageLayout(tauriPage, "Single page view", "single");
  await stepPage(tauriPage, "Next page");
  await expectPage(tauriPage, "2");

  const pageField = tauriPage.locator('[aria-label="Page number"]');
  if (await pageField.isVisible()) {
    await tauriPage.fill('[aria-label="Page number"]', "1");
    await tauriPage.press('[aria-label="Page number"]', "Enter");
    await expectPage(tauriPage, "1");
    for (const invalid of ["", "0", "999", "not-a-page"]) {
      await tauriPage.fill('[aria-label="Page number"]', invalid);
      await tauriPage.press('[aria-label="Page number"]', "Enter");
      await expectPage(tauriPage, "1");
    }
  } else {
    await stepPage(tauriPage, "Previous page");
    await expectPage(tauriPage, "1");
  }
  await selectPageLayout(tauriPage, "Two-page view", "double");
  await stepPage(tauriPage, "Next page");
  await expectPage(tauriPage, "3");
  await stepPage(tauriPage, "Previous page");
  await expectPage(tauriPage, "1");
  await selectPageLayout(tauriPage, "Single page view", "single");
});

test("invert colors toggles on and off", async ({ tauriPage }) => {
  const pane = tauriPage.getByTestId("preview-pane");
  const initial = await pane.getAttribute("data-preview-inverted");
  expect(["true", "false"]).toContain(initial);
  await activatePreviewControl(tauriPage, "Invert PDF preview colors");
  await expect(pane).toHaveAttribute("data-preview-inverted", initial === "true" ? "false" : "true");
  await activatePreviewControl(tauriPage, "Invert PDF preview colors");
  await expect(pane).toHaveAttribute("data-preview-inverted", initial!);
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible();
});

test("the Logs and PDF tabs switch between the compile log and the preview", async ({ tauriPage }) => {
  await tauriPage.click('[data-testid="preview-mode-logs"]');
  await expect(tauriPage.locator('[data-testid="preview-mode-logs"]')).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(tauriPage.getByText("Copy log")).toBeVisible();
  await tauriPage.click('[data-testid="preview-mode-pdf"]');
  await expect(tauriPage.locator('[data-testid="preview-mode-pdf"]')).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible();
  await tauriPage.click('[data-testid="preview-mode-logs"]');
  await tauriPage.click('[data-testid="preview-mode-logs"]');
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible();
});

test("save PDF writes the exact compiled bytes at the requested relative path and reports failures", async ({
  tauriPage,
}) => {
  const compiledBase64 = await readCompiledPdfBase64(tauriPage);
  expect((await getCompiledPdfProbe(tauriPage)).text).toContain("Introduction");
  await openSavePdfDialog(tauriPage);
  const name = `e2e-saved-${Date.now().toString(36)}.pdf`;
  const path = `exports/${name}`;
  await tauriPage.fill('[aria-label="Project save name"]', path);
  await tauriPage.getByText("Save", { exact: true }).click();
  await tauriPage.waitForFunction(
    `!document.querySelector('[role="dialog"][aria-labelledby="save-preview-title"]')`,
    20_000,
  );
  const savedBase64 = await readProjectBase64(tauriPage, path);
  expect(savedBase64).toBe(compiledBase64);
  expect(Buffer.from(savedBase64, "base64").subarray(0, 5).toString("ascii")).toBe("%PDF-");

  await openSavePdfDialog(tauriPage);
  await tauriPage.fill('[aria-label="Project save name"]', "../outside-project.pdf");
  await tauriPage.getByText("Save", { exact: true }).click();
  await expect(tauriPage.getByText("Couldn't save into the project.", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(tauriPage.locator('[aria-label="Project save name"]')).toBeVisible();
});

const SYNC_ROW = '[data-testid="preview-sync-toggle"]';

async function expectSyncedPdf(page: TauriPage, path: string) {
  await expect
    .poll(
      async () => {
        const synced = await readProjectBase64(page, path).catch(() => "");
        return synced !== "" && synced === (await readCompiledPdfBase64(page));
      },
      { timeout: 30_000 },
    )
    .toBe(true);
}

async function createCompiledProject(page: TauriPage, name: string) {
  await page.click('[aria-label="Home"]');
  await createBlankProject(page, name);
  await showView(page, "split");
  await expect(page.getByTestId("compile-status")).toHaveAttribute("data-severity", "ok", {
    timeout: 180_000,
  });
  await expect(page.locator(".pdf-canvas")).toBeVisible({ timeout: 30_000 });
}

async function expectSyncChecked(page: TauriPage, checked: boolean) {
  await openExportMenu(page);
  await expect(page.locator(SYNC_ROW)).toHaveAttribute("aria-checked", String(checked));
}

async function openPdfSettings(page: TauriPage) {
  await openSettings(page, "appearance");
  await page.press('[data-testid="appearance-tab-pdf"]', "Enter");
  await expect(page.getByTestId("settings-pdf-sync-default")).toBeVisible({ timeout: 10_000 });
}

async function changeEveryProject(page: TauriPage, summary: string) {
  await page.click('[data-testid="settings-pdf-sync-apply"]');
  await expect(page.locator('[role="alertdialog"]')).toBeVisible();
  await page.click('[role="alertdialog"] button[data-modal-initial-focus]');
  await expect(page.getByTestId("settings-pdf-sync-existing")).toContainText(summary, {
    timeout: 60_000,
  });
}

test("sync PDF on compiles can be turned on for one project, for new ones, and for all", async ({
  tauriPage,
}) => {
  test.setTimeout(480_000);
  const run = Date.now().toString(36);
  const byDefault = tauriPage.getByTestId("settings-pdf-sync-default");
  const row = tauriPage.locator(SYNC_ROW);

  // A failed attempt can leave the default on.
  await openPdfSettings(tauriPage);
  if ((await byDefault.getAttribute("aria-checked")) === "true") await byDefault.click();
  await expect(byDefault).toHaveAttribute("aria-checked", "false");
  await tauriPage.click('[aria-label="Close settings"]');

  await createCompiledProject(tauriPage, `Plain ${run}`);
  await expectSyncChecked(tauriPage, false);
  await row.click();
  await expect(row).toHaveAttribute("aria-checked", "true");
  await expectSyncedPdf(tauriPage, `Plain_${run}.pdf`);
  await tauriPage.keyboard.press("Escape");
  await expect(tauriPage.locator('[data-testid="preview-stale-badge"]')).not.toBeVisible();
  await expectSyncChecked(tauriPage, true);
  await row.click();
  await expect(row).toHaveAttribute("aria-checked", "false");
  await tauriPage.keyboard.press("Escape");

  await openPdfSettings(tauriPage);
  await expect(byDefault).toHaveAttribute("aria-checked", "false");
  await byDefault.click();
  await expect(byDefault).toHaveAttribute("aria-checked", "true");
  await tauriPage.click('[aria-label="Close settings"]');
  await expectSyncChecked(tauriPage, false);
  await tauriPage.keyboard.press("Escape");

  await createCompiledProject(tauriPage, `Synced ${run}`);
  await expectSyncedPdf(tauriPage, `Synced_${run}.pdf`);
  await expectSyncChecked(tauriPage, true);
  await tauriPage.keyboard.press("Escape");

  await openPdfSettings(tauriPage);
  await changeEveryProject(tauriPage, "Sync PDF on compiles is on in every project.");
  await byDefault.click();
  await expect(byDefault).toHaveAttribute("aria-checked", "false");
  await changeEveryProject(tauriPage, "Sync PDF on compiles is off in every project.");
  await tauriPage.click('[aria-label="Close settings"]');
  await expectSyncChecked(tauriPage, false);
  await tauriPage.keyboard.press("Escape");
});

test("save image writes a real nonblank PNG at the requested relative path", async ({
  tauriPage,
}) => {
  await tauriPage.click('[aria-label="Home"]');
  await createProjectFromTemplate(
    tauriPage,
    "diagram",
    `E2E preview image ${Date.now().toString(36)}`,
  );
  await showView(tauriPage, "split");
  await expect(tauriPage.getByTestId("compile-status")).toHaveAttribute(
    "data-severity",
    "ok",
    { timeout: 180_000 },
  );
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible({ timeout: 30_000 });
  await activatePreviewControl(tauriPage, "Save image to project");
  const path = `renders/result-${Date.now().toString(36)}.png`;
  await tauriPage.fill('[aria-label="Project save name"]', path);
  await tauriPage.getByText("Save", { exact: true }).click();
  await tauriPage.waitForFunction(
    `!document.querySelector('[role="dialog"][aria-labelledby="save-preview-title"]')`,
    30_000,
  );
  const png = Buffer.from(await readProjectBase64(tauriPage, path), "base64");
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(png.readUInt32BE(16)).toBeGreaterThan(0);
  expect(png.readUInt32BE(20)).toBeGreaterThan(0);
  const nonblank = await tauriPage.evaluate<number>(
    `(async () => {
      const bytes = Uint8Array.from(
        atob(${JSON.stringify(png.toString("base64"))}),
        char => char.charCodeAt(0)
      );
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        if (
          pixels[index + 3] > 0 &&
          (pixels[index] < 245 || pixels[index + 1] < 245 || pixels[index + 2] < 245)
        ) count += 1;
      }
      bitmap.close();
      return count;
    })()`,
  );
  expect(nonblank).toBeGreaterThan(100);
});

test("copy log writes the exact visible payload and log scrolling reaches both boundaries", async ({
  tauriPage,
}) => {
  await tauriPage.click('[data-testid="preview-mode-logs"]');
  const raw = await tauriPage.evaluate<string>(
    `window.__e2eRenderedCompileLog ?? ""`,
  );
  expect(raw.length).toBeGreaterThan(0);
  expect(await tauriPage.evaluate<boolean>(
    `(() => {
      window.__e2eCopiedLog = null;
      try {
        Object.defineProperty(navigator.clipboard, "writeText", {
          configurable: true,
          value: async text => { window.__e2eCopiedLog = text; }
        });
        return true;
      } catch {
        return false;
      }
    })()`,
  )).toBe(true);
  await tauriPage.getByText("Copy log").click();
  await expect(tauriPage.getByText("Copied")).toBeVisible();
  expect(await tauriPage.evaluate<string>(`window.__e2eCopiedLog ?? ""`)).toBe(raw);

  await tauriPage.evaluate(
    `(() => {
      const box = document.querySelector('[data-testid="compile-log-scroll"]');
      box.style.flex = "none";
      box.style.height = "80px";
      box.scrollTop = Math.floor(box.scrollHeight / 2);
      return true;
    })()`,
  );
  await tauriPage.click('[aria-label="Scroll to bottom"]');
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(await tauriPage.evaluate<boolean>(
    `(() => {
      const box = document.querySelector('[data-testid="compile-log-scroll"]');
      return box.scrollTop >= box.scrollHeight - box.clientHeight - 1;
    })()`,
  )).toBe(true);
  await tauriPage.click('[aria-label="Scroll to top"]');
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(await tauriPage.evaluate<number>(
    `document.querySelector('[data-testid="compile-log-scroll"]').scrollTop`,
  )).toBeLessThanOrEqual(1);
  await tauriPage.click('[data-testid="preview-mode-pdf"]');
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible();
});

test("fullscreen controls hide, restore, and exit the preview toolbar", async ({
  tauriPage,
}) => {
  const fullscreen = () => tauriPage.evaluate<boolean>(`document.fullscreenElement !== null`);
  await activatePreviewControl(tauriPage, "Fullscreen preview");
  await expect.poll(fullscreen, { timeout: 10_000 }).toBe(true);
  await activatePreviewControl(tauriPage, "Hide toolbar");
  await expect(tauriPage.locator('[aria-label="Show toolbar"]')).toBeVisible();
  await tauriPage.click('[aria-label="Show toolbar"]');
  await expect(tauriPage.locator('[data-testid="preview-mode-pdf"]')).toBeVisible();
  await activatePreviewControl(tauriPage, "Exit fullscreen");
  await expect.poll(fullscreen, { timeout: 10_000 }).toBe(false);
});

test("open-in-window control creates the detached preview window and reattaches it", async ({
  tauriPage,
}) => {
  await activatePreviewControl(tauriPage, "Open the PDF in a new window");
  const preview = await shownPreview(tauriPage);
  expect(preview.targetWindow).toBe("preview");

  await expect
    .poll(async () => preview.evaluate(`!!document.querySelector('[data-testid="preview-reattach"]')`))
    .toBe(true);
  await preview.evaluate(
    `setTimeout(() => document.querySelector('[data-testid="preview-reattach"]').click(), 0)`,
  );
  await expect
    .poll(async () => (await tauriPage.listWindows()).some((window) => window.label === "preview" && window.visible))
    .toBe(false);
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible({ timeout: 15_000 });
  expect(
    await tauriPage.evaluate<string | null>(
      `import("/src/store/files.ts").then(({ useFilesStore }) =>
        localStorage.getItem("oleafly.preview.detached." + useFilesStore.getState().projectId)
      )`,
    ),
  ).toBe("false");
});
