import { expect, type FrameLocator, type Locator, type Page, test, type TestInfo } from "@playwright/test";

const BASE = process.env.OLEAFLY_BROWSER_TEST_URL ?? "http://localhost:1420";

test.use({ actionTimeout: 15_000 });

interface Side {
  name: "pane" | "window";
  frame: FrameLocator;
  root: Locator;
}

interface Parity {
  sides: [Side, Side];
  main: FrameLocator;
  preview: FrameLocator;
}

async function openParity(
  page: Page,
  { width = 900, theme = "light", start = "pdf", extra = "" }: { width?: number; theme?: string; start?: string; extra?: string } = {},
): Promise<Parity> {
  await page.setViewportSize({ width: width * 2 + 40, height: 900 });
  await page.goto(`${BASE}/e2e/preview-two-window-harness.html?w=${width}&mw=${width}&parity=1&theme=${theme}&start=${start}${extra}`);
  await expect(page.locator("body")).toHaveAttribute("data-fixture-state", "mounted");
  const main = page.frameLocator("iframe[data-frame=main]");
  const preview = page.frameLocator("iframe[data-frame=preview]");
  await expect(main.getByTestId("main-window")).toBeVisible({ timeout: 30_000 });
  const pane = main.getByTestId("preview-pane");
  const win = preview.getByTestId("detached-preview-window");
  await expect(pane).toBeVisible({ timeout: 30_000 });
  await expect(win).toBeVisible({ timeout: 30_000 });
  return {
    main,
    preview,
    sides: [
      { name: "pane", frame: main, root: pane },
      { name: "window", frame: preview, root: win },
    ],
  };
}

async function bothReady(parity: Parity) {
  for (const side of parity.sides) {
    await expect(side.frame.getByTestId("pdf-renderer"), side.name).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  }
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
}

function refused(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __twoWindow: { state: { refused: string[] } } }).__twoWindow.state.refused);
}

function mainCall<T>(page: Page, name: string): Promise<T> {
  const frame = page.frame({ name: "main" });
  if (!frame) throw new Error("the main frame is missing");
  return frame.evaluate(async (method) => {
    const harness = (window as unknown as { __main: Record<string, () => unknown> }).__main;
    return JSON.parse(JSON.stringify((await harness[method]()) ?? null));
  }, name) as Promise<T>;
}

const WINDOW_ONLY = new Set([
  "Open in new window",
  "Open the PDF in a new window",
  "Dock it back",
  "Keep above the main window",
  "More preview controls",
  "Scroll the editor and the PDF together",
]);

async function toolbarLabels(side: Side): Promise<string[]> {
  return side.root
    .locator("button[aria-label], input[aria-label]")
    .evaluateAll((elements) =>
      elements
        .filter((element) => !element.closest("[data-testid=compile-button], fieldset[data-tour=project-compile]"))
        .map((element) => (element.getAttribute("aria-label") ?? "").replace(/\d+/gu, "#")),
    )
    .then((labels) => [...new Set(labels.filter((label) => !WINDOW_ONLY.has(label)))].sort());
}

async function exportRows(side: Side): Promise<string[]> {
  const menu = side.frame.getByRole("menu");
  await expect(async () => {
    if (!(await menu.isVisible())) await side.root.getByRole("button", { name: "Export" }).click();
    await expect(menu, side.name).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 15_000 });
  const rows = await side.frame
    .locator('[role="menu"] [role^="menuitem"]')
    .evaluateAll((elements) => elements.map((element) => element.textContent?.trim() ?? ""));
  await side.frame.locator("body").press("Escape");
  return rows;
}

test.afterEach(async ({ page }) => {
  expect(await refused(page)).toEqual([]);
});

for (const width of [900, 1400]) {
  for (const theme of ["light", "dark"] as const) {
    test(`the shown PDF has the same toolbar and More menu in both windows at ${width}px in ${theme}`, async ({ page }, info) => {
      const parity = await openParity(page, { width, theme });
      await bothReady(parity);
      const [pane, win] = parity.sides;
      expect(await toolbarLabels(win)).toEqual(await toolbarLabels(pane));
      await shot(page, info, `pdf-${width}-${theme}`);
      const menus: string[][] = [];
      for (const side of parity.sides) {
        const more = side.root.getByRole("button", { name: "More preview controls" });
        if ((await more.count()) === 0) {
          menus.push([]);
          continue;
        }
        await more.click();
        const items = await side.frame
          .locator('[role="menu"] [role^="menuitem"]')
          .evaluateAll((elements) => elements.map((element) => element.textContent?.trim() ?? ""));
        menus.push(items.filter((item) => !WINDOW_ONLY.has(item)));
        if (side.name === "window") await shot(page, info, `more-${width}-${theme}`);
        await side.frame.locator("body").press("Escape");
      }
      expect(menus[1]).toEqual(menus[0]);
    });
  }
}

test("a failed compile shows the same log, Ask AI, offer and retry in both windows", async ({ page }, info) => {
  const parity = await openParity(page, { start: "failed" });
  for (const side of parity.sides) {
    await expect(side.frame.getByTestId("compile-log-scroll"), side.name).toContainText("Undefined control sequence.");
    await expect(side.root.getByRole("button", { name: "Ask AI" }), side.name).toBeVisible();
    await expect(side.frame.getByTestId("log-compile-offer"), side.name).toHaveText("Choose engine");
  }
  await shot(page, info, "failed-logs");
  for (const side of parity.sides) {
    await side.root.getByTestId("preview-mode-pdf").click();
    await expect(side.root.getByRole("alert"), side.name).toContainText("The compile stopped at line 4");
    await expect(side.frame.getByTestId("preview-compile-offer"), side.name).toBeVisible();
  }
  await shot(page, info, "failed-pdf");
  await parity.preview.getByRole("button", { name: "Retry compile" }).click();
  await expect.poll(() => mainCall<number>(page, "recompiles")).toBe(1);
  await parity.main.getByRole("button", { name: "Retry compile" }).click();
  await expect.poll(() => mainCall<number>(page, "recompiles")).toBe(2);
  await parity.preview.getByTestId("preview-compile-offer").click();
  await expect.poll(() => mainCall<boolean>(page, "enginePickerOpen")).toBe(true);
});

for (const theme of ["light", "dark"] as const) {
  test(`a first compile with errors shows its partial PDF in both windows in ${theme}`, async ({ page }, info) => {
    const parity = await openParity(page, { start: "partial", theme });
    await bothReady(parity);
    for (const side of parity.sides) {
      await expect(side.root.getByTestId("preview-partial-badge"), side.name).toHaveText("Partial PDF");
      await expect(side.frame.getByTestId("preview-stale-badge"), side.name).toHaveCount(0);
      await expect(side.root.getByRole("button", { name: "Retry compile" }), side.name).toHaveCount(0);
      expect(await exportRows(side), side.name).toContain("Download partial PDF");
    }
    await shot(page, info, `partial-${theme}`);
    for (const side of parity.sides) {
      await side.root.getByTestId("preview-partial-badge").click();
      await expect(side.frame.getByTestId("compile-log-scroll"), side.name).toContainText("not set up for use with LaTeX");
      await side.root.getByTestId("preview-mode-pdf").click();
      await expect(side.frame.getByTestId("pdf-renderer"), side.name).toHaveAttribute("data-pdf-state", "ready");
    }
  });

  test(`the first compile shows the same staged startup in both windows in ${theme}`, async ({ page }, info) => {
    const parity = await openParity(page, { start: "compiling", theme });
    for (const side of parity.sides) {
      await expect(side.frame.getByRole("status", { name: /Document startup/ }), side.name).toBeVisible();
      await expect(side.frame.getByText("Producing and verifying PDF output"), side.name).toBeVisible();
    }
    await shot(page, info, `startup-${theme}`);
  });

  test(`an outdated PDF shows the same stale pill in both windows in ${theme}`, async ({ page }, info) => {
    const parity = await openParity(page, { theme });
    await bothReady(parity);
    await page.frame({ name: "main" })?.evaluate(() => (window as unknown as { __main: { makeStale: () => void } }).__main.makeStale());
    for (const side of parity.sides) {
      const pill = side.frame.getByTestId("preview-stale-badge");
      await expect(pill, side.name).toBeVisible();
      await pill.hover();
      await expect(side.frame.getByRole("tooltip"), side.name).toContainText("Showing project revision 2. The active project is revision 3.");
      await expect(side.frame.getByText("Stale, non-current PDF.", { exact: false }), side.name).toBeAttached();
    }
    await shot(page, info, `stale-${theme}`);
    await parity.preview.getByTestId("preview-stale-badge").click();
    await expect.poll(() => mainCall<number>(page, "recompiles")).toBe(1);
  });

  test(`an image project offers the same PNG actions in both windows in ${theme}`, async ({ page }, info) => {
    const parity = await openParity(page, { start: "image", theme });
    await bothReady(parity);
    for (const side of parity.sides) {
      expect(await exportRows(side), side.name).toEqual(expect.arrayContaining(["Download image", "Save image to project"]));
      await expect(side.root.getByRole("button", { name: /^Annotations/ }), side.name).toHaveCount(0);
    }
    await shot(page, info, `image-${theme}`);
  });

  test(`a document built as a web page shows the same page in both windows in ${theme}`, async ({ page }, info) => {
    const parity = await openParity(page, { start: "html", theme });
    for (const side of parity.sides) {
      await expect(side.frame.getByTestId("html-output-panel").locator("iframe"), side.name).toBeVisible({ timeout: 30_000 });
      expect(await exportRows(side), side.name).toContain("Save HTML to project");
    }
    await shot(page, info, `html-${theme}`);
  });
}

test("the outline, Find and the PDF keys work the same in both windows", async ({ page }, info) => {
  const parity = await openParity(page);
  await bothReady(parity);
  const modifier = process.platform === "darwin" ? "Meta" : "Control";
  for (const side of parity.sides) {
    await side.root.getByRole("button", { name: "Document outline", exact: true }).click();
    await expect(side.frame.locator("#pdf-outline-panel"), side.name).not.toHaveAttribute("inert", "");
    await expect(side.frame.getByText("This PDF does not contain a document outline."), side.name).toBeVisible();
  }
  await shot(page, info, "outline");
  for (const side of parity.sides) {
    await side.frame.getByRole("button", { name: "Close document outline" }).click();
    const scroller = side.frame.locator("[data-pdf-scroll-root]");
    await scroller.click({ position: { x: 4, y: 4 } });
    await scroller.press(`${modifier}+f`);
    await expect(side.frame.locator("#pdf-search-panel input"), side.name).toBeFocused();
    await side.frame.locator("#pdf-search-panel input").fill("capillary");
    await expect(side.frame.locator("#pdf-search-panel"), side.name).toContainText("1/1");
  }
  await shot(page, info, "find");
  for (const side of parity.sides) {
    await side.frame.locator("#pdf-search-panel input").press("Escape");
    await expect(side.frame.locator("#pdf-search-panel"), side.name).toHaveCount(0);
    const sheet = side.frame.locator("[data-page='1']").first();
    const before = await sheet.boundingBox();
    const scroller = side.frame.locator("[data-pdf-scroll-root]");
    await scroller.focus();
    await scroller.press(`${modifier}+Shift+r`);
    await expect.poll(async () => {
      const after = await sheet.boundingBox();
      return before && after ? after.width > after.height === before.height > before.width : false;
    }, { message: side.name }).toBe(true);
  }
});

test("a review shows the same marks, bar and view switch in both windows", async ({ page }, info) => {
  const parity = await openParity(page);
  await bothReady(parity);
  await parity.main.getByTestId("open-turn-review").click();
  for (const side of parity.sides) {
    await expect(side.frame.getByTestId("pdf-review-view"), side.name).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => side.frame.locator(".pdf-mark").count(), { timeout: 30_000, message: side.name }).toBeGreaterThan(0);
  }
  await shot(page, info, "review-preview");
  await parity.preview.getByTestId("pdf-review-view-diff").click();
  for (const side of parity.sides) {
    await expect(side.frame.getByTestId("pdf-review-view"), side.name).toHaveAttribute("data-value", "diff");
    await expect(side.frame.locator("#pdf-review-panel"), side.name).toBeVisible();
  }
  await shot(page, info, "review-diff");
});

async function pageClearOfPanels(side: Side) {
  return side.frame.locator("[data-pdf-scroll-root]").evaluate((scroller) => {
    const box = scroller.getBoundingClientRect();
    const notes = document.querySelector("[data-testid=pdf-annotations-dock]")?.getBoundingClientRect() ?? null;
    const dock = document.querySelector("#pdf-review-panel")?.getBoundingClientRect() ?? null;
    const sheets = [...document.querySelectorAll("[data-page]")].map((sheet) => sheet.getBoundingClientRect());
    const visible = sheets.map((sheet) => ({
      left: Math.max(sheet.left, box.left),
      right: Math.min(sheet.right, box.right),
      top: Math.max(sheet.top, box.top),
      bottom: Math.min(sheet.bottom, box.bottom),
    }));
    const overlaps = (panel: DOMRect | null) =>
      panel !== null &&
      visible.some((part) => part.right > panel.left + 1 && part.left < panel.right - 1 && part.bottom > panel.top && part.top < panel.bottom);
    return {
      notesBeside: notes !== null && box.right <= notes.left + 1,
      dockBeside: dock === null || box.left >= dock.right - 1,
      covered: overlaps(notes) || overlaps(dock),
      scrollsSideways: scroller.scrollWidth > scroller.clientWidth,
      zoom: document.querySelector("[aria-label^='Zoom '][aria-label$=' percent']")?.getAttribute("aria-label") ?? "",
    };
  });
}

for (const [width, theme] of [[900, "light"], [1400, "dark"]] as const) {
  test(`the Annotations panel never covers the page in either window, fit to width or at a fixed zoom, at ${width}px in ${theme}`, async ({ page }, info) => {
    const parity = await openParity(page, { width, theme, extra: "&notes=1" });
    await bothReady(parity);
    for (const side of parity.sides) {
      const fitted = await pageClearOfPanels(side);
      await side.root.getByRole("button", { name: /^Annotations( \S+)?$/ }).click();
      await expect(side.frame.locator("#pdf-annotations-panel"), side.name).toBeVisible();
      await expect.poll(async () => (await pageClearOfPanels(side)).zoom, { message: side.name }).not.toBe(fitted.zoom);
      const clear = await pageClearOfPanels(side);
      expect(clear.notesBeside, side.name).toBe(true);
      expect(clear.covered, side.name).toBe(false);
      expect(clear.scrollsSideways, side.name).toBe(false);
    }
    await shot(page, info, `notes-fit-${width}-${theme}`);
    if (width >= 1400) {
      await parity.main.getByTestId("open-turn-review").click();
      await expect(parity.preview.getByTestId("pdf-review-view")).toBeVisible({ timeout: 30_000 });
      for (const side of parity.sides) {
        await expect.poll(() => side.frame.locator(".pdf-mark").count(), { timeout: 30_000, message: side.name }).toBeGreaterThan(0);
      }
      await parity.preview.getByTestId("pdf-review-view-both").click();
      for (const side of parity.sides) {
        await expect(side.frame.getByTestId("pdf-review-view"), side.name).toHaveAttribute("data-value", "both");
        await expect(side.frame.locator("#pdf-review-panel"), side.name).toBeVisible();
        const both = await pageClearOfPanels(side);
        expect(both.covered, side.name).toBe(false);
        expect(both.dockBeside, side.name).toBe(true);
      }
      await shot(page, info, `review-dock-${width}-${theme}`);
      await parity.preview.getByRole("button", { name: /^Annotations( \S+)?$/ }).click();
      await expect(parity.preview.locator("#pdf-annotations-panel")).toBeVisible();
      for (const side of parity.sides) {
        await expect(side.frame.getByTestId("pdf-review-view"), side.name).toHaveAttribute("data-value", "preview");
      }
      await parity.main.getByRole("button", { name: /^Annotations( \S+)?$/ }).click();
      for (const side of parity.sides) {
        await expect(side.frame.locator("#pdf-annotations-panel"), side.name).toBeVisible();
        const notes = await pageClearOfPanels(side);
        expect(notes.covered, side.name).toBe(false);
        expect(notes.notesBeside, side.name).toBe(true);
      }
      await shot(page, info, `notes-review-${width}-${theme}`);
    }
    for (const side of parity.sides) {
      for (let step = 0; step < 4; step++) await side.root.getByRole("button", { name: "Zoom in" }).click();
      const zoomed = await pageClearOfPanels(side);
      expect(zoomed.notesBeside, side.name).toBe(true);
      expect(zoomed.covered, side.name).toBe(false);
      expect(zoomed.scrollsSideways, side.name).toBe(true);
    }
    await shot(page, info, `notes-zoom-${width}-${theme}`);
  });
}
