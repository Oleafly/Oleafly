import { expect, type Frame, type FrameLocator, type Locator, type Page, test, type TestInfo } from "@playwright/test";

const BASE = process.env.OLEAFLY_BROWSER_TEST_URL ?? "http://localhost:1420";
const MAIN = "project-1";
const PREVIEW = "preview-project-1";

test.use({ actionTimeout: 15_000 });

interface Side {
  name: "pane" | "window";
  frame: FrameLocator;
  root: Locator;
  handle: () => Frame;
}

interface Harness {
  main: FrameLocator;
  preview: FrameLocator;
  mainFrame: () => Frame;
  previewFrame: () => Frame;
  sides: Side[];
}

interface Spot {
  page: number;
  fraction: number;
}

interface Router {
  __twoWindow: {
    emit: (to: string | null, event: string, payload: unknown) => void;
    state: {
      focused: string[];
      closed: string[];
      refused: string[];
      zoomed: { frame: string; value: number }[];
      covered: { frame: string; covered: boolean }[];
      delivered: { to: string; event: string; payload: Record<string, unknown> }[];
      assistant: { asked: string[] };
    };
  };
}

const POSITION = "oleafly.pdf.page.two-window-fixture";

async function open(page: Page, { width = 900, parity = false, extra = "" } = {}): Promise<Harness> {
  await page.setViewportSize({ width: parity ? width * 2 + 40 : width + 660, height: 900 });
  const shared = parity ? `&parity=1&mw=${width}` : "";
  await page.goto(`${BASE}/e2e/preview-two-window-harness.html?w=${width}${shared}${extra}`);
  await expect(page.locator("body")).toHaveAttribute("data-fixture-state", "mounted");
  const main = page.frameLocator("iframe[data-frame=main]");
  const preview = page.frameLocator("iframe[data-frame=preview]");
  await expect(main.getByTestId("main-window")).toBeVisible({ timeout: 30_000 });
  await expect(preview.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  const frameNamed = (name: string) => () => {
    const found = page.frame({ name });
    if (!found) throw new Error(`the ${name} frame is missing`);
    return found;
  };
  const sides: Side[] = [{ name: "window", frame: preview, root: preview.getByTestId("detached-preview-window"), handle: frameNamed("preview") }];
  if (parity) {
    await expect(main.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
    sides.unshift({ name: "pane", frame: main, root: main.getByTestId("preview-pane"), handle: frameNamed("main") });
  }
  return { main, preview, mainFrame: frameNamed("main"), previewFrame: frameNamed("preview"), sides };
}

function mainCall<T>(harness: Harness, name: string, ...args: unknown[]): Promise<T> {
  return harness.mainFrame().evaluate(
    async ([method, rest]) => {
      const api = (window as unknown as { __main: Record<string, (...input: unknown[]) => unknown> }).__main;
      return JSON.parse(JSON.stringify((await api[method as string](...(rest as unknown[]))) ?? null));
    },
    [name, args] as const,
  ) as Promise<T>;
}

function router(page: Page) {
  return page.evaluate(() => {
    const { state } = (window as unknown as Router).__twoWindow;
    return {
      focused: [...state.focused],
      closed: [...state.closed],
      refused: [...state.refused],
      zoomed: state.zoomed.map((entry) => `${entry.frame} ${entry.value}`),
      covered: state.covered.map((entry) => `${entry.frame} ${entry.covered}`),
      asked: [...state.assistant.asked],
      workspaces: state.delivered.filter((entry) => entry.event === "preview:workspace").map((entry) => entry.payload),
    };
  });
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
}

function zoomOf(side: Side): Promise<string | null> {
  return side.root.locator("[aria-label^='Zoom '][aria-label$=' percent']").first().getAttribute("aria-label");
}

function spotOf(frame: Frame): Promise<Spot | null> {
  return frame.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>("[data-pdf-scroll-root]");
    if (!scroller) return null;
    const top = scroller.getBoundingClientRect().top;
    const wrap = [...scroller.querySelectorAll<HTMLElement>("[data-page]")].find((element) => element.getBoundingClientRect().bottom > top + 1);
    if (!wrap) return null;
    const rect = wrap.getBoundingClientRect();
    return { page: Number(wrap.dataset.page), fraction: (top - rect.top) / rect.height };
  });
}

function scrollTo(frame: Frame, spot: Spot): Promise<void> {
  return frame.evaluate(({ page, fraction }) => {
    const scroller = document.querySelector<HTMLElement>("[data-pdf-scroll-root]");
    const wrap = scroller?.querySelector<HTMLElement>(`[data-page="${page}"]`);
    if (!scroller || !wrap) throw new Error("no page to scroll to");
    scroller.scrollTop += wrap.getBoundingClientRect().top - scroller.getBoundingClientRect().top + fraction * wrap.getBoundingClientRect().height;
  }, spot);
}

async function expectSpot(frame: Frame, wanted: Spot, message: string) {
  await expect
    .poll(async () => {
      const spot = await spotOf(frame);
      return spot !== null && spot.page === wanted.page && Math.abs(spot.fraction - wanted.fraction) < 0.04;
    }, { message, timeout: 10_000 })
    .toBe(true);
}

function standsStill(frame: Frame): Promise<void> {
  return frame.evaluate(
    () =>
      new Promise((resolve) => {
        const scroller = document.querySelector<HTMLElement>("[data-pdf-scroll-root]");
        let before = "";
        let frames = 0;
        const look = () => {
          const now = `${scroller?.scrollTop} ${scroller?.scrollHeight}`;
          frames = now === before ? frames + 1 : 0;
          before = now;
          if (frames < 30) requestAnimationFrame(look);
          else resolve();
        };
        look();
      }),
  );
}

function visibleControls(side: Side): Promise<string[]> {
  return side.root
    .locator("button[aria-label], input[aria-label]")
    .evaluateAll((elements) =>
      elements
        .filter((element) => !element.closest("[data-testid=compile-button], fieldset[data-tour=project-compile]") && (element as HTMLElement).offsetParent !== null)
        .map((element) => element.getAttribute("aria-label") ?? "")
        .filter((label) => !/^Zoom \d+ percent$|^Logs(,.*)?$/.test(label)),
    );
}

test.afterEach(async ({ page }) => {
  expect((await router(page)).refused).toEqual([]);
});

for (const width of [640, 900]) {
  test(`fit to width gives the same zoom in both windows, and the outline floats over the page in both at ${width}px`, async ({ page }, info) => {
    const harness = await open(page, { width, parity: true, extra: "&notes=1" });
    const [pane, win] = harness.sides;
    await expect.poll(() => zoomOf(win)).toBe(await zoomOf(pane));
    for (const side of harness.sides) {
      const fitted = await zoomOf(side);
      await side.root.getByRole("button", { name: "Document outline", exact: true }).click();
      await expect(side.frame.locator("#pdf-outline-panel"), side.name).toBeVisible();
      await expect(side.frame.getByText("This PDF does not contain a document outline."), side.name).toBeVisible();
      expect(await zoomOf(side), side.name).toBe(fitted);
      const layout = () =>
        side.handle().evaluate(() => {
          const scroller = document.querySelector("[data-pdf-scroll-root]") as HTMLElement;
          const box = scroller.getBoundingClientRect();
          const outline = document.querySelector("#pdf-outline-panel")?.getBoundingClientRect();
          return { over: outline !== undefined && outline.left < box.right && outline.right > box.left, sideways: scroller.scrollWidth > scroller.clientWidth };
        });
      await expect.poll(layout, { message: side.name }).toEqual({ over: true, sideways: false });
    }
    await expect.poll(() => zoomOf(win)).toBe(await zoomOf(pane));
    await shot(page, info, `outline-${width}`);
    for (const side of harness.sides) {
      await side.root.getByRole("button", { name: /^Annotations( \S+)?$/ }).click();
      await expect(side.frame.locator("#pdf-annotations-panel"), side.name).toBeVisible();
      const share = await side.handle().evaluate(() => {
        const scroller = (document.querySelector("[data-pdf-scroll-root]") as HTMLElement).getBoundingClientRect();
        const notes = (document.querySelector("[data-testid=pdf-annotations-dock]") as HTMLElement).getBoundingClientRect();
        const whole = notes.right - scroller.left;
        return { page: scroller.width / whole, clear: scroller.right <= notes.left + 1 };
      });
      expect(share.clear, side.name).toBe(true);
      expect(share.page, side.name).toBeGreaterThanOrEqual(0.39);
    }
    await shot(page, info, `outline-notes-${width}`);
  });

  test(`the toolbar keeps the same controls through a compile in both windows at ${width}px`, async ({ page }, info) => {
    const harness = await open(page, { width, parity: true });
    await mainCall(harness, "settled");
    for (const side of harness.sides) await expect(side.frame.getByTestId("compile-status"), side.name).toBeVisible();
    await page.waitForTimeout(300);
    const before = await Promise.all(harness.sides.map(visibleControls));
    await mainCall(harness, "compiling");
    for (const side of harness.sides) await expect(side.frame.getByTestId("compile-status"), side.name).toHaveCount(0);
    await page.waitForTimeout(300);
    await shot(page, info, `toolbar-compiling-${width}`);
    expect(await Promise.all(harness.sides.map(visibleControls))).toEqual(before);
    await mainCall(harness, "settled");
    await page.waitForTimeout(300);
    expect(await Promise.all(harness.sides.map(visibleControls))).toEqual(before);
    await shot(page, info, `toolbar-settled-${width}`);
  });
}

test("keys pressed in the detached window reach the main window, raise it when the result shows there, and the interface zoom matches", async ({ page }, info) => {
  const harness = await open(page, { parity: true });
  const scroller = harness.preview.locator("[data-pdf-scroll-root]");
  const press = async (key: string) => {
    await scroller.focus();
    await scroller.press(key);
  };
  const flags = () => mainCall<Record<string, unknown>>(harness, "flags");
  const raised = async () => (await router(page)).focused.filter((label) => label === MAIN).length;

  await press("ControlOrMeta+k");
  await expect.poll(flags).toMatchObject({ paletteOpen: true });
  await expect.poll(raised).toBe(1);
  await press("ControlOrMeta+/");
  await expect.poll(flags).toMatchObject({ hotkeysOpen: true });
  await press("ControlOrMeta+b");
  await expect.poll(flags).toMatchObject({ showTree: false });
  await expect.poll(raised).toBe(3);
  await press("ControlOrMeta+Enter");
  await expect.poll(() => mainCall<number>(harness, "recompiles")).toBe(1);
  expect(await raised()).toBe(3);

  const zoomedTo = async (frame: string) => (await router(page)).zoomed.filter((entry) => entry.startsWith(`${frame} `)).at(-1);
  await press("ControlOrMeta+=");
  await expect.poll(flags).toMatchObject({ appZoom: 110 });
  await expect.poll(() => zoomedTo(PREVIEW)).toBe(`${PREVIEW} 1.1`);
  await expect.poll(() => zoomedTo(MAIN)).toBe(`${MAIN} 1.1`);
  await harness.main.getByTestId("main-editor").locator(".cm-content").press("ControlOrMeta+0");
  await expect.poll(flags).toMatchObject({ appZoom: 100 });
  await expect.poll(() => zoomedTo(PREVIEW)).toBe(`${PREVIEW} 1`);
  await expect.poll(() => zoomedTo(MAIN)).toBe(`${MAIN} 1`);

  for (const side of harness.sides) {
    const box = side.frame.locator("[data-pdf-scroll-root]");
    await box.focus();
    const top = await box.evaluate((element) => element.scrollTop);
    await box.press("PageDown");
    await expect.poll(() => box.evaluate((element) => element.scrollTop), { message: side.name }).toBeGreaterThan(top);
  }
  await shot(page, info, "keys");
});

test("scroll position and zoom follow the PDF from the detached window to the pane and back, and through a reload", async ({ page }, info) => {
  const harness = await open(page, { extra: "&mw=700" });
  const win = harness.sides[0];
  await win.root.getByRole("button", { name: /^Zoom \d+ percent$/ }).click();
  await harness.preview.getByRole("menuitem", { name: "150%" }).click();
  await expect.poll(() => zoomOf(win)).toBe("Zoom 150 percent");
  await scrollTo(harness.previewFrame(), { page: 2, fraction: 0.4 });
  await expectSpot(harness.previewFrame(), { page: 2, fraction: 0.4 }, "window");
  await page.waitForTimeout(400);

  await mainCall(harness, "dockBack");
  const pane = harness.main.getByTestId("preview-pane");
  await expect(harness.main.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  await expect.poll(() => pane.locator("[aria-label^='Zoom '][aria-label$=' percent']").first().getAttribute("aria-label")).toBe("Zoom 150 percent");
  await expectSpot(harness.mainFrame(), { page: 2, fraction: 0.4 }, "pane after docking back");
  await shot(page, info, "scroll-docked");

  await scrollTo(harness.mainFrame(), { page: 1, fraction: 0.3 });
  await expectSpot(harness.mainFrame(), { page: 1, fraction: 0.3 }, "pane");
  await mainCall(harness, "detach");
  await expect(harness.main.getByTestId("preview-pane")).toHaveCount(0);
  await harness.previewFrame().evaluate(() => {
    Object.assign(window, { beforeReload: true });
    location.reload();
  });
  await expect
    .poll(() =>
      harness
        .previewFrame()
        .evaluate(() => !("beforeReload" in window) && document.body.dataset.fixtureState === "mounted")
        .catch(() => false),
    )
    .toBe(true);
  await expect(harness.preview.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  await expect.poll(() => zoomOf(win)).toBe("Zoom 150 percent");
  await expectSpot(harness.previewFrame(), { page: 1, fraction: 0.3 }, "window after a reload");
  await shot(page, info, "scroll-detached-again");
});

test("Zen's compile log opens in the detached window, and the log streams there as appended text", async ({ page }, info) => {
  const harness = await open(page);
  await mainCall(harness, "zenLog");
  await expect(harness.preview.getByTestId("compile-log-scroll")).toBeVisible();
  const state = await router(page);
  expect(state.focused).toContain(PREVIEW);
  expect(state.closed).toEqual([]);
  await expect(harness.main.getByTestId("preview-pane")).toHaveCount(0);

  await mainCall(harness, "compiling");
  await mainCall(harness, "resetLog", "This is pdfTeX, Version 3.141592653\n");
  for (const line of ["(./main.tex\n", "LaTeX2e <2025-06-01>\n", "Output written on main.pdf (2 pages).\n"]) {
    await mainCall(harness, "appendLog", line);
    await page.waitForTimeout(150);
  }
  await expect(harness.preview.getByTestId("compile-log-scroll")).toContainText("Output written on main.pdf (2 pages).");
  await expect(harness.preview.getByTestId("compile-log-scroll")).toContainText("This is pdfTeX");
  const sent = (await router(page)).workspaces;
  const appended = sent.filter((payload) => typeof payload.logAppend === "string");
  expect(appended.length).toBeGreaterThanOrEqual(3);
  expect(appended.every((payload) => !("log" in payload))).toBe(true);
  expect(appended.map((payload) => payload.logAppend).join("")).toContain("(./main.tex\nLaTeX2e <2025-06-01>\nOutput written");
  await shot(page, info, "zen-log");
});

function emitTo(page: Page, to: string, event: string, payload: unknown): Promise<void> {
  return page.evaluate(([target, name, body]) => (window as unknown as Router).__twoWindow.emit(target as string, name as string, body), [to, event, payload] as const);
}

async function reloaded(frame: () => Frame): Promise<void> {
  await expect
    .poll(() =>
      frame()
        .evaluate(() => !("beforeReload" in window) && document.body.dataset.fixtureState === "mounted")
        .catch(() => false),
    )
    .toBe(true);
}

test("the detached window steps below its main window while the palette or a dialog is open there, and comes back above after", async ({ page }, info) => {
  const harness = await open(page);
  const covered = async () => (await router(page)).covered;
  await expect.poll(covered).toEqual([`${MAIN} false`]);
  const scroller = harness.preview.locator("[data-pdf-scroll-root]");
  await scroller.focus();
  await scroller.press("ControlOrMeta+k");
  const palette = harness.main.locator("[cmdk-input]");
  await expect(palette).toBeVisible();
  await expect.poll(covered).toEqual([`${MAIN} false`, `${MAIN} true`]);
  expect((await router(page)).focused).toContain(MAIN);
  await shot(page, info, "palette-in-main");
  await palette.press("Escape");
  await expect(palette).toBeHidden();
  await expect.poll(covered).toEqual([`${MAIN} false`, `${MAIN} true`, `${MAIN} false`]);

  await mainCall(harness, "confirm");
  const dialog = harness.main.getByRole("alertdialog");
  await expect(dialog).toContainText("Discard the draft?");
  await expect.poll(covered).toEqual([`${MAIN} false`, `${MAIN} true`, `${MAIN} false`, `${MAIN} true`]);
  await shot(page, info, "dialog-in-main");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(covered).toEqual([`${MAIN} false`, `${MAIN} true`, `${MAIN} false`, `${MAIN} true`, `${MAIN} false`]);

  await mainCall(harness, "dockBack");
  await mainCall(harness, "confirm");
  await expect(harness.main.getByRole("alertdialog")).toBeVisible();
  await page.waitForTimeout(300);
  expect(await covered()).toHaveLength(5);
});

test("a menu, a select or the editor's right-click menu in the main window steps the detached window below it too, and above again once it closes", async ({ page }, info) => {
  const harness = await open(page);
  const covered = async () => (await router(page)).covered;
  await expect.poll(covered).toEqual([`${MAIN} false`]);
  await harness.main.getByTestId("main-editor").click({ button: "right", position: { x: 40, y: 20 } });
  const menu = harness.main.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Go to PDF/u })).toBeVisible();
  await expect.poll(covered).toEqual([`${MAIN} false`, `${MAIN} true`]);
  await shot(page, info, "context-menu-in-main");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect.poll(covered).toEqual([`${MAIN} false`, `${MAIN} true`, `${MAIN} false`]);
  await page.waitForTimeout(300);
  expect(await covered()).toHaveLength(3);
});

for (const mode of ["unmounted", "kept mounted"] as const) {
  test(`the newest reading spot wins in every direction at two zooms, with the docked pane ${mode} while detached`, async ({ page }, info) => {
    const harness = await open(page, { extra: `&pane=1&mw=700${mode === "kept mounted" ? "&keep=1" : ""}` });
    const windowUrl = harness.previewFrame().url();
    const closeWindow = () => harness.previewFrame().goto("about:blank");
    const openWindow = async () => {
      await mainCall(harness, "detach");
      await harness.previewFrame().goto(windowUrl);
      await reloaded(harness.previewFrame);
      await expect(harness.preview.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
    };
    const paneReady = () =>
      expect(harness.main.locator("[data-testid=preview-pane]:visible [data-testid=pdf-renderer]")).toHaveAttribute("data-pdf-state", "ready", {
        timeout: 30_000,
      });
    const paneZoom = () => harness.main.locator("[data-testid=preview-pane] [aria-label^='Zoom '][aria-label$=' percent']").first().getAttribute("aria-label");
    await closeWindow();
    await paneReady();
    await page.waitForTimeout(500);

    await scrollTo(harness.mainFrame(), { page: 1, fraction: 0.3 });
    await page.waitForTimeout(500);
    const paneZoomShown = await paneZoom();
    await openWindow();
    await expectSpot(harness.previewFrame(), { page: 1, fraction: 0.3 }, "detach: the window opens where the pane was");
    expect(await zoomOf(harness.sides[0])).not.toEqual(paneZoomShown);

    await scrollTo(harness.previewFrame(), { page: 1, fraction: 0.8 });
    await page.waitForTimeout(500);
    await mainCall(harness, "dockBack");
    await closeWindow();
    await paneReady();
    await expectSpot(harness.mainFrame(), { page: 1, fraction: 0.8 }, "Dock it back: the pane shows the window's spot");
    await shot(page, info, `scroll-dock-back-${mode.replace(" ", "-")}`);

    await scrollTo(harness.mainFrame(), { page: 2, fraction: 0.2 });
    await page.waitForTimeout(500);
    await openWindow();
    await expectSpot(harness.previewFrame(), { page: 2, fraction: 0.2 }, "detach again: the window opens at the pane's newer spot");

    await scrollTo(harness.previewFrame(), { page: 1, fraction: 0.55 });
    await closeWindow();
    await mainCall(harness, "dockBack");
    await paneReady();
    await expectSpot(harness.mainFrame(), { page: 1, fraction: 0.55 }, "close button right after a scroll: the pane shows the window's last spot");

    await mainCall(harness, "detach");
    await harness.previewFrame().goto(windowUrl);
    await reloaded(harness.previewFrame);
    await expect(harness.preview.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
    await expectSpot(harness.previewFrame(), { page: 1, fraction: 0.55 }, "reopen: the window opens at the last spot");
    await scrollTo(harness.previewFrame(), { page: 2, fraction: 0.1 });
    await page.waitForTimeout(500);

    await page.goto(page.url().replace("&pane=1", ""));
    await expect(page.locator("body")).toHaveAttribute("data-fixture-state", "mounted");
    await expect(harness.preview.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
    await expectSpot(harness.previewFrame(), { page: 2, fraction: 0.1 }, "project reopened detached: the window opens at the last spot");
  });
}

test("the compile log loads when the project opens and shows at once on the first Logs click, in both windows", async ({ page }, info) => {
  const fetched = new Set<string>();
  page.on("request", (request) => {
    if (request.url().includes("/src/components/editor/LogPane.tsx")) fetched.add(request.frame().name());
  });
  const harness = await open(page, { parity: true });
  await expect.poll(() => [...fetched].sort()).toEqual(["main", "preview"]);
  await page.waitForTimeout(300);
  for (const side of harness.sides) {
    await side.root.getByTestId("preview-mode-logs").click();
    await expect(side.frame.getByTestId("compile-log-scroll"), side.name).toBeVisible({ timeout: 250 });
    await expect(side.frame.getByRole("status", { name: "Loading…" }), side.name).toHaveCount(0);
  }
  await shot(page, info, "logs-first-click");
});

test("a first log load that is still on its way shows a spinner in both windows, never a blank area", async ({ page }, info) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/src/components/editor/LogPane.tsx*", async (route) => {
    await held;
    await route.continue();
  });
  const harness = await open(page, { parity: true });
  for (const side of harness.sides) {
    await side.root.getByTestId("preview-mode-logs").click();
    await expect(side.frame.getByRole("status", { name: "Loading…" }), side.name).toBeVisible();
    await expect(side.frame.getByRole("status", { name: "Loading…" }).locator(".animate-spin"), side.name).toBeVisible();
  }
  await shot(page, info, "logs-loading");
  release();
  for (const side of harness.sides) await expect(side.frame.getByTestId("compile-log-scroll"), side.name).toBeVisible();
});

const REMEMBERED: Spot = { page: 2, fraction: 0.2 };

function rememberSpot(page: Page) {
  return page.addInitScript(
    ([key, spot]) => {
      const writes: string[] = [];
      Object.assign(window, { positionWrites: writes });
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(this: Storage, name: string, value: string) {
        if (name === key) writes.push(value);
        original.call(this, name, value);
      };
      if (window === window.top) localStorage.setItem(key, JSON.stringify(spot));
    },
    [POSITION, REMEMBERED] as const,
  );
}

async function expectRemembered(page: Page, harness: Harness) {
  for (const side of harness.sides) await expectSpot(side.handle(), REMEMBERED, side.name);
  await page.waitForTimeout(600);
  for (const side of harness.sides) {
    const writes = await side.handle().evaluate(() => (window as unknown as { positionWrites: string[] }).positionWrites);
    expect(writes.map((value) => JSON.parse(value).page), side.name).not.toContain(1);
  }
  const kept = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), POSITION);
  expect(kept.page).toBe(REMEMBERED.page);
}

const fitted = (side: Side) => expect.poll(() => zoomOf(side), side.name).not.toBe("Zoom 100 percent");

test("opening the PDF goes back to the remembered spot without first recording the top of page 1, in both windows", async ({ page }) => {
  await rememberSpot(page);
  await expectRemembered(page, await open(page, { parity: true }));
});

test("a PDF whose page sizes arrive late still fits both windows and ends at the remembered spot", async ({ page }) => {
  await rememberSpot(page);
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    const held: (() => void)[] = [];
    Worker.prototype.postMessage = function postMessage(this: Worker, message: { action?: string; data?: { pageIndex?: number } }, ...rest: unknown[]) {
      const go = () => Reflect.apply(send, this, [message, ...rest]);
      if (message?.action === "GetPage" && message.data?.pageIndex) held.push(go);
      else go();
    };
    Object.assign(window, {
      sendHeld: () => {
        Worker.prototype.postMessage = send;
        for (const go of held) go();
        return held.length;
      },
    });
  });
  const harness = await open(page, { parity: true });
  for (const side of harness.sides) {
    await standsStill(side.handle());
    expect(await zoomOf(side), side.name).toBe("Zoom 100 percent");
  }
  for (const side of harness.sides) {
    expect(await side.handle().evaluate(() => (window as unknown as { sendHeld: () => number }).sendHeld()), side.name).toBeGreaterThan(0);
  }
  for (const side of harness.sides) await fitted(side);
  await expectRemembered(page, harness);
});

test("the PDF keeps fitting the window after a look at the logs, in both windows", async ({ page }) => {
  const harness = await open(page, { parity: true });
  for (const side of harness.sides) {
    await fitted(side);
    const wide = await zoomOf(side);
    await side.root.getByTestId("preview-mode-logs").click();
    await expect(side.frame.getByTestId("compile-log-scroll"), side.name).toBeVisible();
    await side.root.getByTestId("preview-mode-pdf").click();
    await expect.poll(() => zoomOf(side), side.name).toBe(wide);
    await page.locator(`iframe[data-frame=${side.handle().name()}]`).evaluate((element) => {
      element.style.width = "700px";
    });
    await expect.poll(() => zoomOf(side), side.name).not.toBe(wide);
  }
});

const webkitTest = test.extend({
  page: async ({ playwright }, use) => {
    const browser = await playwright.webkit.launch();
    await use(await browser.newPage());
    await browser.close();
  },
});

webkitTest("fit to width from a high zoom keeps the reader's page in WebKit, which has no scroll anchoring", async ({ page }) => {
  const { sides: [side] } = await open(page, { width: 700, extra: "&pages=6" });
  await fitted(side);
  const width = await zoomOf(side);
  const zoomIn = side.root.getByRole("button", { name: "Zoom in" }).first();
  for (let step = 0; step < 6; step += 1) await zoomIn.click();
  await standsStill(side.handle());
  const place = { page: 4, fraction: 0.3 };
  await scrollTo(side.handle(), place);
  await expectSpot(side.handle(), place, "zoomed in");
  await side.root.locator("[aria-label^='Zoom '][aria-label$=' percent']").first().click();
  await side.frame.getByRole("menuitem", { name: "Fit to width" }).click();
  await expect.poll(() => zoomOf(side)).toBe(width);
  await standsStill(side.handle());
  await expectSpot(side.handle(), place, "fitted to the width");
});

test("the pane leaving the page first at detach keeps the spot it showed, and the window opens there", async ({ page }, info) => {
  const harness = await open(page, { extra: "&pane=1&mw=700" });
  const windowUrl = harness.previewFrame().url();
  await harness.previewFrame().goto("about:blank");
  await expect(harness.main.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  await scrollTo(harness.mainFrame(), { page: 2, fraction: 0.1 });
  await expectSpot(harness.mainFrame(), { page: 2, fraction: 0.1 }, "pane");
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null")?.page, POSITION)).toBe(2);
  await harness.mainFrame().evaluate(() => document.getElementById("root")?.remove());
  await mainCall(harness, "detach");
  await page.waitForTimeout(300);
  const kept = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), POSITION);
  expect(kept.page).toBe(2);
  expect(kept.fraction).toBeGreaterThan(0.05);
  await harness.previewFrame().goto(windowUrl);
  await reloaded(harness.previewFrame);
  await expect(harness.preview.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  await expectSpot(harness.previewFrame(), { page: 2, fraction: 0.1 }, "window after detaching");
  await shot(page, info, "detach-keeps-spot");
});

test("Edit > Undo and Redo from the menu bar act on the text field in focus in the detached window", async ({ page }) => {
  const harness = await open(page, { extra: "&notes=1" });
  const frame = harness.previewFrame();
  await expect(frame.locator(".textLayer span", { hasText: "Oxygen diffuses" }).first()).toBeAttached({ timeout: 15_000 });
  await frame.evaluate(() => {
    const span = [...document.querySelectorAll<HTMLElement>(".textLayer span")].find((candidate) => candidate.textContent?.includes("Oxygen diffuses"));
    const node = span?.firstChild;
    if (!span || !node?.textContent) throw new Error("no text to select");
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, node.textContent.indexOf("diffuses") + "diffuses".length);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  const composer = harness.preview.getByRole("dialog", { name: "New annotation" });
  await composer.getByRole("button", { name: "Comment", exact: true }).click();
  const field = composer.getByRole("textbox");
  await field.pressSequentially("Say how short.");
  await expect(field).toHaveValue("Say how short.");
  await emitTo(page, PREVIEW, "menu://undo", null);
  await expect(field).not.toHaveValue("Say how short.");
  await emitTo(page, PREVIEW, "menu://redo", null);
  await expect(field).toHaveValue("Say how short.");
});

test("a detached window of another version reloads to match its main window, and main runs nothing an older window asks", async ({ page }) => {
  const harness = await open(page);
  await harness.previewFrame().evaluate(() => Object.assign(window, { beforeReload: true }));
  await emitTo(page, PREVIEW, "preview:workspace", { v: 99, projectId: "two-window-fixture", epoch: "newer-main", seq: 1 });
  await reloaded(harness.previewFrame);
  await expect(harness.preview.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  await expect
    .poll(() => harness.previewFrame().evaluate(() => sessionStorage.getItem("oleafly.preview.protocolReload")))
    .toBeNull();

  const before = (await router(page)).workspaces.length;
  await harness.previewFrame().evaluate(async (owner) => {
    const { listenHere } = await import("/src/lib/window-events.ts");
    const replies: unknown[] = [];
    Object.assign(window, { oldReplies: replies });
    await listenHere("preview:reply", ({ payload }: { payload: unknown }) => replies.push(payload));
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const asOld = (payload: Record<string, unknown>) =>
      internals.invoke("plugin:event|emit_to", {
        target: { kind: "WebviewWindow", label: owner },
        event: "preview:command",
        payload: { v: 2, projectId: "two-window-fixture", ...payload },
      });
    await asOld({ action: "shortcut", id: "commandPalette" });
    await asOld({ action: "ready", id: "old-ready" });
  }, MAIN);
  await expect
    .poll(() => harness.previewFrame().evaluate(() => (window as unknown as { oldReplies: { id: string; ok: boolean }[] }).oldReplies))
    .toEqual(expect.arrayContaining([expect.objectContaining({ id: "old-ready", ok: false })]));
  await expect.poll(async () => (await router(page)).workspaces.length).toBeGreaterThan(before);
  expect(await mainCall<{ paletteOpen: boolean }>(harness, "flags")).toMatchObject({ paletteOpen: false });
});

test("the assistant's page reveal runs end to end with a mock provider: the detached window shows the page, never docks back, and the reply says where", async ({ page }, info) => {
  const harness = await open(page);
  await harness.preview.getByTestId("preview-mode-logs").click();
  await expect(harness.preview.getByTestId("compile-log-scroll")).toBeVisible();
  const shown = await mainCall<{ reply: string; toolOutput: string }>(harness, "ask", 2);
  expect(shown.reply).toContain("The PDF is in its own window, so page 2 is shown there. It stayed in its own window.");
  expect(JSON.parse(shown.toolOutput)).toMatchObject({ success: true });
  expect((await router(page)).asked.at(-1)).toContain("Show me page 2 of the PDF.");
  await expect(harness.preview.getByTestId("compile-log-scroll")).toHaveCount(0);
  await expect(harness.preview.getByTestId("detached-preview-window")).toHaveAttribute("data-preview-page", "2");
  await expect.poll(async () => (await spotOf(harness.previewFrame()))?.page).toBe(2);
  await expect(harness.main.getByTestId("main-detached-note")).toBeVisible();
  await expect(harness.main.getByTestId("preview-pane")).toHaveCount(0);
  await shot(page, info, "assistant-reveal");

  const missing = await mainCall<{ reply: string }>(harness, "ask", 40);
  expect(missing.reply).toContain("The PDF is in its own window and is not showing a document there, so its page did not change.");
  const state = await router(page);
  expect(state.closed).toEqual([]);
  expect(state.focused).not.toContain(MAIN);
});
