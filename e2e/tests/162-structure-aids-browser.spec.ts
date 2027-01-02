import { existsSync } from "node:fs";
import type { EditorView } from "@codemirror/view";
import { type Browser, expect, type Page, test, webkit } from "@playwright/test";

const BASE_URL = process.env.OLEAFLY_BROWSER_TEST_URL ?? "http://localhost:1420";
const FOLD_KEY = process.platform === "darwin" ? "Meta+Alt+BracketLeft" : "Control+Shift+BracketLeft";
const UNDO_KEY = process.platform === "darwin" ? "Meta+z" : "Control+z";

const PAPER = String.raw`\documentclass{article}
\newcommand{\important}[1]{%
  \textbf{\textcolor{red}{#1}}%
}
\begin{filecontents}[overwrite]{refs.bib}
@article{sample2024,
  title = {A {Nested} title},
  url = {https://oleafly.edu/a%20b},
}
\end{filecontents}
\begin{document}
\begin{proof}
First we write the claim.
\begin{align*}
x^2 &= x \cdot x \\
    &\ge 0.
\end{align*}
This ends the proof.
\end{proof}
\begin{figure}
An image with no end.

\section{Next}
\end{document}`;

const BOOK = Array.from({ length: 1_200 }, (_, index) => `Line ${index + 1} of a long chapter.`).join("\n");

interface Harness {
  mount(files: Record<string, string>, options?: Record<string, unknown>): Promise<void>;
  set(settings: Record<string, unknown>): Promise<void>;
  settled(): Promise<void>;
  askName(): Promise<void>;
  view(): EditorView;
}

interface Row {
  top: number;
  bottom: number;
}

type WindowWithHarness = Window & { __aids: Harness };

const mount = (page: Page, files: Record<string, string>, options: Record<string, unknown> = {}) =>
  page.evaluate(
    ([given, chosen]) => (window as unknown as WindowWithHarness).__aids.mount(given, chosen),
    [files, options] as const,
  );
const set = (page: Page, settings: Record<string, unknown>) =>
  page.evaluate((values) => (window as unknown as WindowWithHarness).__aids.set(values), settings);
const settled = (page: Page) => page.evaluate(() => (window as unknown as WindowWithHarness).__aids.settled());

const cursorLine = (page: Page) =>
  page.evaluate(() => {
    const { state } = (window as unknown as WindowWithHarness).__aids.view();
    return state.doc.lineAt(state.selection.main.head).number;
  });

function row(page: Page, line: number): Promise<Row> {
  return page.evaluate((number) => {
    const numbers = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")];
    const cell = numbers.find((element) => element.textContent === String(number) && element.clientHeight > 0);
    if (!cell) throw new Error(`line ${number} is not on screen`);
    const { top, bottom } = cell.getBoundingClientRect();
    return { top, bottom };
  }, line);
}

async function clickLine(page: Page, line: number, at = 20): Promise<void> {
  const { top, bottom } = await row(page, line);
  const { x } = (await page.locator(".cm-content").boundingBox())!;
  await page.mouse.click(x + at, (top + bottom) / 2);
  await settled(page);
}

async function expectRailLine(page: Page, kind: "current" | "parent", first: number, last: number): Promise<void> {
  const from = await row(page, first);
  const to = await row(page, last);
  await expect
    .poll(async () => {
      const box = await page.locator(`.cm-railLine-${kind}`).boundingBox();
      return box && [Math.abs(box.y - from.top) < 1.5, Math.abs(box.y + box.height - to.bottom) < 1.5];
    })
    .toEqual([true, true]);
}

async function pointAtRail(page: Page, kind: "current" | "parent", line: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator(`.cm-railLine-${kind}`).boundingBox())!;
  const { top, bottom } = await row(page, line);
  const point = { x: box.x + box.width / 2, y: (top + bottom) / 2 };
  await page.mouse.move(point.x, point.y);
  return point;
}

function marks(page: Page): Promise<Record<string, number[]>> {
  return page.evaluate(() => {
    const found: Record<string, number[]> = {};
    const numbers = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")];
    for (const kind of ["added", "modified", "deleted"]) {
      for (const mark of document.querySelectorAll(`.cm-changeMark-${kind}`)) {
        const { top, bottom } = mark.closest(".cm-gutterElement")!.getBoundingClientRect();
        const cell = numbers.find((element) => {
          const box = element.getBoundingClientRect();
          return Math.abs(box.top - top) < 1 && Math.abs(box.bottom - bottom) < 1;
        });
        (found[kind] ??= []).push(Number(cell?.textContent));
      }
    }
    return found;
  });
}

async function foldsBibtexAndBraceGroups(page: Page): Promise<void> {
  await mount(page, { "main.tex": PAPER });
  const colors = await page.evaluate(() => {
    const colorOf = (text: string) => {
      const spans = [...document.querySelectorAll(".cm-line span")].filter((span) => span.childElementCount === 0);
      const span = spans.find((element) => element.textContent?.trim() === text);
      return span ? getComputedStyle(span).color : `no ${text}`;
    };
    return ["@article", "sample2024", "title"].map(colorOf);
  });
  expect(new Set(colors).size).toBe(3);
  expect(colors.join()).not.toContain("no ");

  const { top, bottom } = await row(page, 6);
  const arrow = await page.evaluate(
    ([from, to]) => {
      const cells = [...document.querySelectorAll(".cm-foldGutter .cm-gutterElement")];
      const cell = cells.find((element) => {
        const box = element.getBoundingClientRect();
        return box.top >= from - 1 && box.bottom <= to + 1 && element.querySelector(".cm-fold-marker");
      });
      const box = cell?.querySelector(".cm-fold-marker")?.getBoundingClientRect();
      return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
    },
    [top, bottom] as const,
  );
  expect(arrow).not.toBeNull();
  await page.mouse.click(arrow!.x, arrow!.y);
  await expect(page.locator(".cm-foldPlaceholder")).toHaveCount(1);
  await expect(page.locator(".cm-line", { hasText: "Nested" })).toHaveCount(0);
  await expect(page.locator(".cm-line", { hasText: "sample2024" })).toHaveText(/^@article\{sample2024,.*\}$/);

  await clickLine(page, 2);
  await page.keyboard.press(FOLD_KEY);
  await expect(page.locator(".cm-foldPlaceholder")).toHaveCount(2);
  await expect(page.locator(".cm-line", { hasText: "important" })).toHaveText(/^\\newcommand\{\\important\}\[1\]\{.*\}$/);
}

async function railFollowsTheBlock(page: Page): Promise<void> {
  await mount(page, { "main.tex": PAPER }, { settings: { blockRail: "blockAndParent" } });
  await clickLine(page, 15);
  await expectRailLine(page, "current", 14, 17);
  await expectRailLine(page, "parent", 12, 19);

  const point = await pointAtRail(page, "current", 15);
  await expect(page.locator(".cm-fold-label")).toHaveText("align* · lines 14–17");
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => cursorLine(page)).toBe(17);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => cursorLine(page)).toBe(14);
  await page.keyboard.type("% ");
  await expect(page.locator(".cm-line", { hasText: "align*" }).first()).toHaveText(String.raw`% \begin{align*}`);
  await page.keyboard.press(UNDO_KEY);

  await clickLine(page, 21);
  await expect(page.locator(".cm-railLine-current.cm-railLine-unclosed")).toBeVisible();
  await pointAtRail(page, "current", 20);
  await expect(page.locator(".cm-fold-label")).toHaveText("figure · line 20 · not closed");

  await clickLine(page, 1);
  await expect(page.locator(".cm-railLine-current")).toBeHidden();
  await set(page, { blockRail: "block" });
  await clickLine(page, 15);
  await expectRailLine(page, "current", 14, 17);
  await expect(page.locator(".cm-railLine-parent")).toBeHidden();
}

async function marksShowEdits(page: Page): Promise<void> {
  await mount(page, { "main.tex": PAPER }, { settings: { changeMarks: true } });
  await expect.poll(() => marks(page)).toEqual({});
  await clickLine(page, 13);
  await page.keyboard.press("End");
  await page.keyboard.type(" Really.");
  await expect.poll(() => marks(page)).toEqual({ modified: [13] });
  await page.keyboard.press("Enter");
  await page.keyboard.type("One more line.");
  await expect.poll(() => marks(page)).toEqual({ modified: [13], added: [14] });

  await page.evaluate(() => {
    const view = (window as unknown as WindowWithHarness).__aids.view();
    const { from, to } = view.state.doc.line(19);
    view.dispatch({ changes: { from, to: to + 1 }, userEvent: "delete.line" });
  });
  await expect.poll(() => marks(page)).toEqual({ modified: [13], added: [14], deleted: [18] });

  for (let press = 0; press < 6; press += 1) await page.keyboard.press(UNDO_KEY);
  await expect.poll(() => marks(page)).toEqual({});
}

async function aidsTurnOnOneByOne(page: Page): Promise<void> {
  const aids = [
    [{ blockRail: "block" }, { blockRail: "off" }, ".cm-gutterRail"],
    [{ changeMarks: true }, { changeMarks: false }, ".cm-gutterRail"],
    [{ indentGuides: true }, { indentGuides: false }, ".cm-guides"],
    [{ bracketColors: true }, { bracketColors: false }, ".cm-bracket-1"],
    [{ minimap: true }, { minimap: false }, ".cm-minimap"],
  ] as const;
  await mount(page, { "main.tex": PAPER });
  const textStart = async () => (await page.locator(".cm-line").first().boundingBox())!.x;
  const start = await textStart();
  for (const [on, off, selector] of aids) {
    await expect(page.locator(selector)).toHaveCount(0);
    await set(page, on);
    await expect(page.locator(selector).first()).toBeAttached();
    await set(page, off);
    await expect(page.locator(selector)).toHaveCount(0);
    expect(await textStart()).toBeCloseTo(start, 1);
  }
}

async function minimapMovesThroughTheFile(page: Page): Promise<void> {
  await mount(page, { "main.tex": BOOK }, { settings: { minimap: true }, room: "36px" });
  const minimap = page.locator(".cm-minimap");
  await expect(minimap).toBeVisible();
  const box = (await minimap.boundingBox())!;
  const editor = (await page.locator(".cm-editor").boundingBox())!;
  const text = (await page.locator(".cm-content").boundingBox())!;
  expect(text.x + text.width).toBeLessThanOrEqual(box.x + 1);
  expect(box.x + box.width).toBeLessThanOrEqual(editor.x + editor.width - 35);

  const scroll = () => page.evaluate(() => document.querySelector(".cm-scroller")!.scrollTop);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 40);
  await expect.poll(scroll).toBeGreaterThan(1_000);
  const slider = (await page.locator(".cm-minimapSlider").boundingBox())!;
  const before = await scroll();
  await page.mouse.move(slider.x + slider.width / 2, slider.y + slider.height / 2);
  await page.mouse.down();
  await page.mouse.move(slider.x + slider.width / 2, box.y - 200, { steps: 8 });
  await page.mouse.up();
  expect(before).toBeGreaterThan(0);
  await expect.poll(scroll).toBe(0);

  await mount(page, { "main.tex": BOOK }, { settings: { minimap: true }, width: 420 });
  await expect(page.locator(".cm-minimap")).toBeHidden();
}

async function enterStaysInTheDialog(page: Page): Promise<void> {
  await mount(page, { "main.tex": PAPER });
  await clickLine(page, 13);
  await page.keyboard.press("End");
  const text = () => page.evaluate(() => (window as unknown as WindowWithHarness).__aids.view().state.doc.toString());
  await page.evaluate(() => (window as unknown as WindowWithHarness).__aids.askName());
  const box = page.getByRole("dialog").getByRole("textbox");
  await expect(box).toBeFocused();
  await page.keyboard.type("new name");
  await page.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(page.locator(".cm-content")).toBeFocused();
  expect(await text()).toBe(PAPER);
  await page.keyboard.type(" Next.");
  await expect.poll(text).toBe(PAPER.replace("the claim.", "the claim. Next."));
}

const SCENARIOS: Record<string, (page: Page) => Promise<void>> = {
  "BibTeX entries and brace groups fold in a LaTeX file": foldsBibtexAndBraceGroups,
  "the rail follows the block around the cursor": railFollowsTheBlock,
  "marks show what changed since the file was opened": marksShowEdits,
  "each aid turns on and off by itself": aidsTurnOnOneByOne,
  "the minimap moves through the file": minimapMovesThroughTheFile,
  "Enter in a dialog types nothing into the text": enterStaysInTheDialog,
};

async function run(page: Page, scenario: (page: Page) => Promise<void>): Promise<void> {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto(`${BASE_URL}/e2e/structure-aids-harness.html`);
  await page.waitForFunction(() => document.body.dataset.fixtureState === "mounted", null, { timeout: 60_000 });
  await scenario(page);
  expect(errors).toEqual([]);
}

for (const [name, scenario] of Object.entries(SCENARIOS)) {
  test(name, ({ page }) => run(page, scenario));

  test(`${name} in WebKit`, async () => {
    // Ignored on purpose when that Playwright browser was never downloaded on this runner.
    test.skip(!existsSync(webkit.executablePath()), "Playwright WebKit is not installed");
    let browser: Browser | null = null;
    try {
      browser = await webkit.launch();
      await run(await browser.newPage(), scenario);
    } finally {
      await browser?.close();
    }
  });
}
