import { existsSync } from "node:fs";
import { type Browser, expect, type Page, test, webkit } from "@playwright/test";

const BASE_URL = process.env.OLEAFLY_BROWSER_TEST_URL ?? "http://localhost:1420";

type Engine = "latex" | "typst";
type Snapshot = { doc: string; head: number };
type Harness = {
  mount(engine: Engine, doc: string, caret: number, operators: boolean): void;
  snapshot(): Snapshot;
};

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${BASE_URL}/e2e/script-groups-harness.html`);
  await page.waitForFunction(() => document.body.dataset.fixtureState === "mounted", null, { timeout: 60_000 });
  return errors;
}

async function mount(page: Page, engine: Engine, marked: string, operators = false): Promise<void> {
  const caret = marked.indexOf("|");
  const doc = marked.slice(0, caret) + marked.slice(caret + 1);
  await page.evaluate(
    ([kind, text, at, withOperators]) =>
      (window as unknown as { __scriptGroups: Harness }).__scriptGroups.mount(
        kind as Engine,
        text as string,
        at as number,
        withOperators as boolean,
      ),
    [engine, doc, caret, operators] as const,
  );
}

async function marked(page: Page): Promise<string> {
  const { doc, head } = await page.evaluate(() =>
    (window as unknown as { __scriptGroups: Harness }).__scriptGroups.snapshot(),
  );
  return `${doc.slice(0, head)}|${doc.slice(head)}`;
}

async function typeKeys(page: Page, text: string): Promise<void> {
  for (const character of text) await page.keyboard.type(character);
}

async function scriptsGroupAsTyped(page: Page): Promise<string[]> {
  const errors = await open(page);

  await mount(page, "latex", "|");
  await typeKeys(page, "$x^10 + y_ij = e^-x$ done");
  expect(await marked(page)).toBe("$x^{10} + y_{ij} = e^{-x}$ done|");

  await mount(page, "latex", "$|$");
  await typeKeys(page, "a^(0) + e^-x^2 + x_\\mathrm{max} + \\sum_i=1^n + \\frac{a^(0)}{2}");
  expect(await marked(page)).toBe(
    "$a^{(0)} + e^{-x^2} + x_{\\mathrm{max}} + \\sum_{i=1}^n + \\frac{a^{(0)}}{2}|$",
  );

  await mount(page, "latex", "$|$");
  await typeKeys(page, "e^x+y + x^n+1 + 2^n-1 + x_i+1 + a_n/2 + (x_i,y)");
  expect(await marked(page)).toBe("$e^x+y + x^n+1 + 2^n-1 + x_i+1 + a_n/2 + (x_i,y)|$");

  await mount(page, "latex", "$|$");
  await typeKeys(page, "x_iy_i + X^TX + x^2y + a^n+b^n + x_1,x_2 + \\sum_{i=1}^nx_i");
  expect(await marked(page)).toBe("$x_iy_i + X^TX + x^2y + a^n+b^n + x_1,x_2 + \\sum_{i=1}^nx_i|$");

  await mount(page, "latex", "\\begin{equation}\n  |\n\\end{equation}");
  await typeKeys(page, "\\label{eq_ab} \\text{a_bc} x_ab}");
  expect(await marked(page)).toBe("\\begin{equation}\n  \\label{eq_ab} \\text{a_bc} x_{ab}|\n\\end{equation}");

  await mount(page, "typst", "$|$");
  await typeKeys(page, "x^-1 + e^-pi + x^10 + e^x+y + x^1/2 + sin(x^-1)");
  expect(await marked(page)).toBe("$x^(-1) + e^(-pi) + x^10 + e^x+y + x^1/2 + sin(x^(-1))|$");
  return errors;
}

async function operatorsStayInScripts(page: Page): Promise<string[]> {
  const errors = await open(page);

  await mount(page, "latex", "$|$", true);
  await typeKeys(page, "e^x+y + 2^n+1 + x_i-1 + e^x +y + x_1+x_2 + a^2+b^2 + x_i+1^2");
  expect(await marked(page)).toBe("$e^{x+y} + 2^{n+1} + x_{i-1} + e^x +y + x_1+x_2 + a^2+b^2 + x_{i+1}^2|$");

  await mount(page, "typst", "$|$", true);
  await typeKeys(page, "e^x+y + x^10+1 + e^-x^2/2 + x_1+x_2");
  expect(await marked(page)).toBe("$e^(x+y) + x^(10+1) + e^(-x^2/2) + x_1+x_2|$");
  return errors;
}

async function keysShapeTheGroup(page: Page): Promise<string[]> {
  const errors = await open(page);

  await mount(page, "latex", "$|$");
  await typeKeys(page, "x^ab");
  await page.keyboard.press("Backspace");
  expect(await marked(page)).toBe("$x^a|$");
  await typeKeys(page, "c");
  expect(await marked(page)).toBe("$x^{ac|}$");
  await page.keyboard.press("ControlOrMeta+z");
  expect(await marked(page)).toBe("$x^ac|$");

  await mount(page, "latex", "$|$");
  await typeKeys(page, "a^(0");
  await page.keyboard.press("Backspace");
  expect(await marked(page)).toBe("$a^{(|)}$");
  await page.keyboard.press("Backspace");
  expect(await marked(page)).toBe("$a^|$");

  await mount(page, "latex", "\\[\n  |\n\\]");
  await typeKeys(page, "x^ab");
  await page.keyboard.press("Enter");
  await typeKeys(page, "y");
  expect(await marked(page)).toBe("\\[\n  x^{ab}\n  y|\n\\]");
  return errors;
}

test.describe("subscript and superscript groups in Chromium", () => {
  test("groups multi-character scripts as they are typed", async ({ page }) => {
    expect(await scriptsGroupAsTyped(page)).toEqual([]);
  });

  test("Backspace, undo and Enter shape the group", async ({ page }) => {
    expect(await keysShapeTheGroup(page)).toEqual([]);
  });

  test("keeps operators in the script when that is switched on", async ({ page }) => {
    expect(await operatorsStayInScripts(page)).toEqual([]);
  });
});

test.describe("subscript and superscript groups in WebKit", () => {
  // WebKit is skipped on purpose until CI installs it next to Chromium.
  test.skip(!existsSync(webkit.executablePath()), "WebKit is not installed for Playwright on this machine");

  let browser: Browser;
  test.beforeAll(async () => {
    browser = await webkit.launch();
  });
  test.afterAll(async () => {
    await browser.close();
  });

  async function inWebKit(run: (page: Page) => Promise<string[]>): Promise<string[]> {
    const page = await browser.newPage();
    try {
      return await run(page);
    } finally {
      await page.close();
    }
  }

  test("groups multi-character scripts as they are typed", async () => {
    expect(await inWebKit(scriptsGroupAsTyped)).toEqual([]);
  });

  test("Backspace, undo and Enter shape the group", async () => {
    expect(await inWebKit(keysShapeTheGroup)).toEqual([]);
  });

  test("keeps operators in the script when that is switched on", async () => {
    expect(await inWebKit(operatorsStayInScripts)).toEqual([]);
  });
});
