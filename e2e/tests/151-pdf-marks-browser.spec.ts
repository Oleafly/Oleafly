import { existsSync } from "node:fs";
import { type BrowserType, expect, type Page, test, webkit } from "@playwright/test";

import { VITE_CLIENT_WITHOUT_TRANSPORT } from "../vite-client-without-transport";

const MARK_COUNT = 12;
const READABLE_CONTRAST = 80;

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

/** How far the lightest and darkest pixels inside each mark are apart, as shown on screen. */
async function markContrasts(page: Page): Promise<number[]> {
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
        for (let at = 0; at < pixels.length; at += 4) {
          const light = 0.2126 * pixels[at] + 0.7152 * pixels[at + 1] + 0.0722 * pixels[at + 2];
          lightest = Math.max(lightest, light);
          darkest = Math.min(darkest, light);
        }
        return lightest - darkest;
      });
    },
    { data: shot, areas: boxes },
  );
}

async function markedTextStaysReadable(page: Page) {
  for (const query of ["", "?colors=dark"]) {
    await openFixture(page, query);
    await expect
      .poll(async () => Math.min(...(await markContrasts(page))), { timeout: 15_000 })
      .toBeGreaterThan(READABLE_CONTRAST);
  }
}

test("PDF highlights leave the marked text readable in Chromium", async ({ page }) => {
  await markedTextStaysReadable(page);
});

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
