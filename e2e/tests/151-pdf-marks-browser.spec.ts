import { existsSync } from "node:fs";
import { type Browser, type BrowserType, expect, type Page, test, webkit } from "@playwright/test";

import { VITE_CLIENT_WITHOUT_TRANSPORT } from "../vite-client-without-transport";

const WRAPPED_BOXES = 3;
const MARK_COUNT = 12 + WRAPPED_BOXES;
const READABLE_CONTRAST = 80;
const SAME_COLOR = 3;
// Dark paper is not quite black, so without the blend a mark on it is a shade off.
const NEAR_COLOR = 10;
const WEBKITGTK =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

interface MarkPixels {
  /** How far the lightest and darkest pixels inside the mark are apart. */
  contrast: number;
  /** The color of the paper around the marked text. */
  paper: number[];
}

async function openFixture(page: Page, query: string) {
  await page.context().route("**/@vite/client", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: VITE_CLIENT_WITHOUT_TRANSPORT }),
  );
  await page.goto(`${process.env.OLEAFLY_BROWSER_TEST_URL ?? "http://localhost:1420"}/e2e/pdf-marks-harness.html${query}`);
  await expect(page.locator("body")).toHaveAttribute("data-fixture-state", "mounted");
  await expect(page.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  await expect(page.locator("[data-page='1'] > canvas.pdf-canvas")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".pdf-mark")).toHaveCount(MARK_COUNT);
}

/** What the inside of each mark looks like on screen. */
async function markPixels(page: Page): Promise<MarkPixels[]> {
  const boxes = await page
    .locator(".pdf-mark")
    .evaluateAll((marks) => marks.map((mark) => mark.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x, y, width, height })));
  const shot = (await page.screenshot({ scale: "css" })).toString("base64");
  return page.evaluate(
    async ({ data, areas }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("No 2D context to read the screenshot");
      context.drawImage(image, 0, 0);
      return areas.map(({ x, y, width, height }) => {
        // Leave out the underline along the bottom, which is always darker than the fill.
        const pixels = context.getImageData(Math.ceil(x), Math.ceil(y), Math.floor(width), Math.floor(height) - 4).data;
        let lightest = 0;
        let darkest = 255;
        const seen = new Map<string, number>();
        for (let at = 0; at < pixels.length; at += 4) {
          const color = `${pixels[at]},${pixels[at + 1]},${pixels[at + 2]}`;
          seen.set(color, (seen.get(color) ?? 0) + 1);
          const light = 0.2126 * pixels[at] + 0.7152 * pixels[at + 1] + 0.0722 * pixels[at + 2];
          lightest = Math.max(lightest, light);
          darkest = Math.min(darkest, light);
        }
        const [paper] = [...seen].reduce((most, next) => (next[1] > most[1] ? next : most), ["0,0,0", 0]);
        return { contrast: lightest - darkest, paper: paper.split(",").map(Number) };
      });
    },
    { data: shot, areas: boxes },
  );
}

async function markedTextStaysReadable(page: Page) {
  for (const query of ["", "?colors=dark"]) {
    await openFixture(page, query);
    await expect
      .poll(async () => Math.min(...(await markPixels(page)).map(({ contrast }) => contrast)), { timeout: 15_000 })
      .toBeGreaterThan(READABLE_CONTRAST);
  }
}

/** The paper colors of a page as another webview would draw it, with or without the blend that WebKitGTK can drop. */
async function paperColors(browser: Browser, query: string, webview: { userAgent?: string; blends: boolean }) {
  const context = await browser.newContext(webview.userAgent ? { userAgent: webview.userAgent } : {});
  try {
    const page = await context.newPage();
    await openFixture(page, query);
    if (!webview.blends) await page.addStyleTag({ content: ".pdf-mark-layer { mix-blend-mode: normal !important; }" });
    await expect
      .poll(async () => Math.min(...(await markPixels(page)).map(({ contrast }) => contrast)), { timeout: 15_000 })
      .toBeGreaterThan(READABLE_CONTRAST);
    return (await markPixels(page)).map(({ paper }) => paper);
  } finally {
    await context.close();
  }
}

function farthestApart(some: readonly number[][], others: readonly number[][]): number {
  return Math.max(...some.flatMap((color, mark) => color.map((channel, at) => Math.abs(channel - others[mark][at]))));
}

test("PDF highlights leave the marked text readable in Chromium", async ({ page }) => {
  await markedTextStaysReadable(page);
});

for (const [colors, query] of [
  ["light", ""],
  ["dark", "?colors=dark"],
] as const) {
  test(`PDF highlights drawn for WebKitGTK have the usual colors on ${colors} pages, even where their boxes overlap`, async ({
    browser,
  }) => {
    const usual = await paperColors(browser, query, { blends: true });
    const wrapped = usual.slice(-WRAPPED_BOXES);
    expect(farthestApart(wrapped, wrapped.map(() => wrapped[0]))).toBeLessThanOrEqual(SAME_COLOR);
    const blended = await paperColors(browser, query, { userAgent: WEBKITGTK, blends: true });
    expect(farthestApart(blended, usual), "with the blend").toBeLessThanOrEqual(SAME_COLOR);
    const unblended = await paperColors(browser, query, { userAgent: WEBKITGTK, blends: false });
    expect(farthestApart(unblended, usual), "without the blend").toBeLessThanOrEqual(NEAR_COLOR);
  });
}

const otherEngines: ReadonlyArray<readonly [string, BrowserType]> = [["WebKit", webkit]];

for (const [name, browserType] of otherEngines) {
  test(`PDF highlights leave the marked text readable in ${name}`, async () => {
    // Ignored on purpose when that Playwright browser was never downloaded on this runner.
    test.skip(!existsSync(browserType.executablePath()), `${name} Playwright browser is not installed on this runner`);
    const browser = await browserType.launch();
    try {
      await markedTextStaysReadable(await browser.newPage());
    } finally {
      await browser.close();
    }
  });
}
