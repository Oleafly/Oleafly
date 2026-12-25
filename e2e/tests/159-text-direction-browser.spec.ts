import { existsSync } from "node:fs";
import { type Browser, expect, type Page, test, webkit } from "@playwright/test";

const BASE_URL = process.env.OLEAFLY_BROWSER_TEST_URL ?? "http://localhost:1420";
const tex = String.raw;

interface Glyph {
  at: number;
  text: string;
  left: number;
  right: number;
  row: number;
}

interface Harness {
  mount(doc: string, options?: Record<string, unknown>): Promise<void>;
  glyphs(line: number): Glyph[];
  direction(line: number): string;
  fonts(line: number): { text: string; family: string; spacing: string }[];
  selectionBoxes(): { left: number; right: number; top: number }[];
  select(anchor: number, head: number): Promise<void>;
  caretBox(): { left: number; top: number; bottom: number } | null;
  head(): number;
  doc(): string;
  setFont(name: string): void;
  settled(): Promise<void>;
}

type WindowWithHarness = Window & { __direction: Harness };

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto(`${BASE_URL}/e2e/text-direction-harness.html`);
  await page.waitForFunction(() => document.body.dataset.fixtureState === "mounted", null, { timeout: 60_000 });
  return errors;
}

function mount(page: Page, doc: string, options: Record<string, unknown> = {}): Promise<void> {
  return page.evaluate(
    ([text, given]) =>
      (window as unknown as WindowWithHarness).__direction.mount(text as string, given as Record<string, unknown>),
    [doc, options] as const,
  );
}

/** Each row as it is seen, from left to right. */
function seen(page: Page, line = 1): Promise<string[]> {
  return page.evaluate((number) => {
    const glyphs = (window as unknown as WindowWithHarness).__direction.glyphs(number);
    const rows: Glyph[][] = [];
    for (const glyph of glyphs) (rows[glyph.row] ??= []).push(glyph);
    return rows.map((row) =>
      row
        .sort((a, b) => a.left - b.left || a.at - b.at)
        .map((glyph) => glyph.text)
        .join(""),
    );
  }, line);
}

const side = (page: Page, line = 1) =>
  page.evaluate((number) => (window as unknown as WindowWithHarness).__direction.direction(number), line);
const head = (page: Page) => page.evaluate(() => (window as unknown as WindowWithHarness).__direction.head());
const docText = (page: Page) => page.evaluate(() => (window as unknown as WindowWithHarness).__direction.doc());
const select = (page: Page, anchor: number, to = anchor) =>
  page.evaluate(
    ([from, end]) => (window as unknown as WindowWithHarness).__direction.select(from, end),
    [anchor, to] as const,
  );

/** What a reader sees for right-to-left text: its letters from right to left. */
const reversed = (text: string) => [...text].reverse().join("");

async function commandsKeepTheirSide(page: Page) {
  const title = "عنوان فارسی";
  await mount(page, tex`\title{${title}}`);
  expect(await side(page)).toBe("ltr");
  expect(await seen(page)).toEqual([tex`\title{${reversed(title)}}`]);

  await mount(page, tex`\section[کوتاه]{اصلی}`);
  expect(await seen(page)).toEqual([tex`\section[${reversed("کوتاه")}]{${reversed("اصلی")}}`]);

  await mount(page, tex`متن \textbf{مهم} ادامه.`);
  expect(await side(page)).toBe("rtl");
  expect(await seen(page)).toEqual([tex`${reversed(" ادامه.")}\textbf{${reversed("مهم")}}${reversed("متن ")}`]);

  await mount(page, tex`\متن{سلام}`);
  expect(await side(page)).toBe("rtl");
  expect(await seen(page)).toEqual([reversed(tex`\متن{سلام}`)]);

  await mount(page, tex`Name & نام & سن \\`);
  expect(await seen(page)).toEqual([tex`Name & ${reversed("نام")} & ${reversed("سن")} \\`]);
}

async function wrappedCommandsReadInOrder(page: Page) {
  const note = Array.from({ length: 14 }, () => "پانویس").join(" ");
  const doc = tex`متن\footnote{${note}} ادامه`;
  await mount(page, doc, { width: 420 });
  const rows = await seen(page);
  expect(rows.length).toBeGreaterThan(1);
  // The name comes straight after the word before it, and the note goes on from there.
  expect(rows[0].endsWith(tex`{\footnote${reversed("متن")}`)).toBe(true);
  expect(rows.at(-1)?.startsWith(reversed(" ادامه"))).toBe(true);

  await mount(page, doc, { width: 1_900 });
  await page.setViewportSize({ width: 2_000, height: 800 });
  expect((await seen(page))[0]).toContain(tex`\footnote{`);
  await page.setViewportSize({ width: 1_000, height: 800 });
}

async function keysFollowTheLine(page: Page) {
  const doc = tex`\textbf{مهم} باشد.`;
  for (const [text, label] of [
    [doc, "a command at the start"],
    [tex`\hline % توضیح`, "a comment at the end"],
    [tex`\item مورد اول`, "an item"],
    ["متن English", "Latin at the end"],
  ]) {
    await mount(page, text);
    await select(page, Math.floor(text.length / 2));
    await page.keyboard.press("Home");
    expect(await head(page), `Home with ${label}`).toBe(0);
    await page.keyboard.press("End");
    expect(await head(page), `End with ${label}`).toBe(text.length);
  }

  const long = Array.from({ length: 30 }, (_, index) => tex`کلمه \emph{word${index}}`).join(" ");
  await mount(page, long, { width: 420 });
  await select(page, 200);
  await page.keyboard.press("Home");
  const start = await head(page);
  await page.keyboard.press("End");
  const end = await head(page);
  expect(start).toBeGreaterThan(0);
  expect(start).toBeLessThan(200);
  expect(end).toBeGreaterThan(200);
  expect(end).toBeLessThan(long.length);

  const sentence = tex`متن \textbf{مهم} ادامه`;
  await mount(page, sentence);
  await select(page, 0);
  const visited = [0];
  for (let step = 0; step < sentence.length; step += 1) {
    const before = await page.evaluate(() => (window as unknown as WindowWithHarness).__direction.caretBox()?.left ?? 0);
    await page.keyboard.press("ArrowLeft");
    const after = await page.evaluate(() => (window as unknown as WindowWithHarness).__direction.caretBox()?.left ?? 0);
    expect(after, `step ${step}`).toBeLessThanOrEqual(before + 1.5);
    visited.push(await head(page));
  }
  expect([...new Set(visited)].sort((a, b) => a - b)).toEqual(
    Array.from({ length: sentence.length + 1 }, (_, index) => index),
  );
}

async function arrowsFollowTheScreen(page: Page) {
  const left = () => page.evaluate(() => (window as unknown as WindowWithHarness).__direction.caretBox()?.left ?? 0);
  for (const [script, text, at] of [
    ["Persian", "سلام دنیا", 6],
    ["Hebrew", "שלום עולם", 6],
    ["Syriac", "ܫܠܡܐ ܥܠܡܐ", 6],
    ["Adlam", "𞤀𞤣𞤤 𞤆𞤵𞤤", 9],
    ["Hanifi Rohingya", "𐴀𐴁𐴃 𐴀𐴁𐴃", 9],
  ] as const) {
    await mount(page, text);
    expect(await side(page), script).toBe("rtl");
    await select(page, at);
    const start = await left();
    await page.keyboard.press("ArrowLeft");
    expect(await left(), `${script}, left`).toBeLessThan(start);
    expect(await head(page), `${script}, left`).toBeGreaterThan(at);
    await page.keyboard.press("ArrowRight");
    expect(await head(page), `${script}, right`).toBe(at);
  }
}

async function typingBuildsTheLine(page: Page) {
  await mount(page, "");
  await page.keyboard.type(tex`\section{`);
  expect(await side(page)).toBe("ltr");
  await page.keyboard.type("مقدمه");
  expect(await docText(page)).toBe(tex`\section{مقدمه}`);
  expect(await side(page)).toBe("ltr");
  expect(await seen(page)).toEqual([tex`\section{${reversed("مقدمه")}}`]);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("متن اول");
  expect(await side(page, 2)).toBe("rtl");
  await page.keyboard.press("Backspace");
  expect(await docText(page)).toBe(`${tex`\section{مقدمه}`}\nمتن او`);
}

/** Keys that queue up behind a slow redraw arrive with no pause between them. */
async function quickTypingStaysInOrder(page: Page) {
  for (let round = 0; round < 12; round += 1) {
    const text = round % 2 ? "שלום עולם טוב" : "این یک متن";
    await mount(page, "");
    for (const letter of text) await page.keyboard.type(letter);
    expect(await docText(page), `round ${round}`).toBe(text);
  }
}

async function selectionCoversOnlyWhatIsSelected(page: Page) {
  const doc = tex`متن. \textbf{مهم} ادامه`;
  await mount(page, doc);
  const to = doc.indexOf("{") + 1;
  await select(page, 3, to);
  const { boxes, glyphs } = await page.evaluate(() => {
    const harness = (window as unknown as WindowWithHarness).__direction;
    return { boxes: harness.selectionBoxes(), glyphs: harness.glyphs(1) };
  });
  for (const glyph of glyphs) {
    const middle = (glyph.left + glyph.right) / 2;
    const covered = boxes.some((box) => middle > box.left && middle < box.right);
    if (glyph.right - glyph.left > 1) expect(covered, `${glyph.at} ${glyph.text}`).toBe(glyph.at >= 3 && glyph.at < to);
  }
}

async function theRtlFontDrawsOnlyRtlText(page: Page) {
  await mount(page, tex`\title{عنوان API 12} % توضیح`);
  const read = () => page.evaluate(() => (window as unknown as WindowWithHarness).__direction.fonts(1));
  const plain = await read();
  expect(new Set(plain.map((run) => run.family)).size).toBe(1);

  await page.evaluate(() => (window as unknown as WindowWithHarness).__direction.setFont("Oleafly Test Naskh"));
  const styled = await read();
  for (const run of styled) {
    // WebKit leaves the quotes out.
    expect(/^"?Oleafly Test Naskh/.test(run.family), run.text).toBe(/[\u0600-\u06ff]/.test(run.text));
  }
  expect(styled.map((run) => run.text).join("")).toBe(tex`\title{عنوان API 12} % توضیح`);
  await page.evaluate(() => (window as unknown as WindowWithHarness).__direction.setFont(""));
  expect(await read()).toEqual(plain);
}

async function everything(page: Page): Promise<string[]> {
  const errors = await open(page);
  await commandsKeepTheirSide(page);
  await wrappedCommandsReadInOrder(page);
  await keysFollowTheLine(page);
  await arrowsFollowTheScreen(page);
  await typingBuildsTheLine(page);
  await quickTypingStaysInOrder(page);
  await selectionCoversOnlyWhatIsSelected(page);
  await theRtlFontDrawsOnlyRtlText(page);
  return errors;
}

test("mixed-direction lines read, move, select and type in order", async ({ page }) => {
  expect(await everything(page)).toEqual([]);
});

test("mixed-direction lines read, move, select and type in order in WebKit", async () => {
  test.skip(!existsSync(webkit.executablePath()), "Playwright WebKit is not installed");
  let browser: Browser | null = null;
  try {
    browser = await webkit.launch();
    expect(await everything(await browser.newPage())).toEqual([]);
  } finally {
    await browser?.close();
  }
});
