import { expect, type Page, test } from "@playwright/test";

const BASE_URL = process.env.OLEAFLY_BROWSER_TEST_URL ?? "http://localhost:1420";

// Playwright hides native scrollbars in a headless browser.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

type Box = { x: number; y: number; width: number; height: number };

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${BASE_URL}/e2e/pane-layout-harness.html`);
  await page.waitForFunction(() => document.body.dataset.fixtureState === "mounted", null, { timeout: 60_000 });
  await expect(page.locator("#sidebar")).toBeVisible();
  return errors;
}

function frames(page: Page): Promise<void> {
  return page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

async function settled(page: Page): Promise<void> {
  await frames(page);
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
        .map((animation) => animation.finished.catch(() => undefined)),
    ).then(() => undefined),
  );
  await frames(page);
}

async function run(page: Page, script: string): Promise<unknown> {
  const result = await page.evaluate(`(() => { const h = window.__layout; ${script} })()`);
  await settled(page);
  return result;
}

function arrangement(page: Page): Promise<string> {
  return run(page, "return h.layoutKey(h.panes.getState().layout);") as Promise<string>;
}

async function box(page: Page, id: string): Promise<Box> {
  const found = await page.locator(`[id="${id}"]`).boundingBox();
  if (!found) throw new Error(`${id} has no box`);
  return found;
}

async function widths(page: Page, ids: readonly string[]): Promise<number[]> {
  return Promise.all(ids.map(async (id) => Math.round((await box(page, id)).width)));
}

async function heights(page: Page, ids: readonly string[]): Promise<number[]> {
  return Promise.all(ids.map(async (id) => Math.round((await box(page, id)).height)));
}

async function dragSeparator(page: Page, id: string, dx: number, dy: number) {
  const handle = await box(page, id);
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

function near(actual: number, expected: number) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(2);
}

test.describe("project pane layout", () => {
  test("opens a project's sidebar at the width of seven view icons, whatever width was saved", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto(`${BASE_URL}/e2e/pane-layout-harness.html`);
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem(
        "react-resizable-panels:oleafly.workspace.p1.horizontal:sidebar:editorpdf:assistant",
        JSON.stringify({ sidebar: 65, editorpdf: 5, assistant: 30 }),
      );
    });
    const errors = await open(page);
    await expect.poll(async () => (await widths(page, ["sidebar"]))[0]).toBe(266);
    await run(page, `h.settings.setState({ showTree: false });`);
    await expect(page.locator("#sidebar")).toHaveCount(0);
    await run(page, `h.settings.setState({ showTree: true });`);
    await expect.poll(async () => (await widths(page, ["sidebar"]))[0]).toBe(266);
    expect(errors).toEqual([]);
  });

  test("keeps the sizes the user dragged when a pane moves away and back", async ({ page }) => {
    const errors = await open(page);
    await dragSeparator(page, "h-tree", 80, 0);
    await dragSeparator(page, "h-mid", -100, 0);
    const band = await widths(page, ["sidebar", "editorpdf", "assistant"]);
    const editor = await widths(page, ["editor"]);
    await run(page, `h.settings.setState({ terminalOpen: true }); h.panes.getState().move("terminal", { kind: "pane", pane: "pdf", side: "bottom" });`);
    await expect(page.locator("#terminal")).toBeVisible();
    expect(await widths(page, ["sidebar", "editorpdf", "assistant"])).toEqual(band);
    expect(await widths(page, ["editor"])).toEqual(editor);
    await run(page, `h.panes.getState().move("terminal", { kind: "edge", side: "bottom" });`);
    await expect(page.locator("#v-terminal")).toBeVisible();
    expect(await widths(page, ["sidebar", "editorpdf", "assistant"])).toEqual(band);
    expect(await widths(page, ["editor"])).toEqual(editor);
    expect(errors).toEqual([]);
  });

  test("resizes the two panes on either side of a separator after a reorder in the same row", async ({ page }) => {
    const errors = await open(page);
    await page.setViewportSize({ width: 2000, height: 900 });
    await run(page, `h.panes.getState().move("sidebar", { kind: "pane", pane: "assistant", side: "right" });`);
    await expect(page.locator("#sep-assistant-sidebar")).toBeVisible();
    const [document, assistant, sidebar] = await widths(page, ["editorpdf", "assistant", "sidebar"]);
    await dragSeparator(page, "sep-assistant-sidebar", -60, 0);
    const [documentAfter, assistantAfter, sidebarAfter] = await widths(page, ["editorpdf", "assistant", "sidebar"]);
    near(documentAfter ?? 0, document ?? 0);
    near((assistantAfter ?? 0) + 60, assistant ?? 0);
    near(sidebarAfter ?? 0, (sidebar ?? 0) + 60);
    expect(errors).toEqual([]);
  });

  test("lets the user resize the assistant moved below a closed terminal", async ({ page }) => {
    const errors = await open(page);
    await run(page, `h.panes.getState().move("assistant", { kind: "edge", side: "bottom" });`);
    const separator = page.locator("[data-separator]").last();
    await expect(separator).toBeVisible();
    const id = (await separator.getAttribute("id")) ?? "";
    const [before] = await heights(page, ["assistant"]);
    await dragSeparator(page, id, 0, -80);
    const [after] = await heights(page, ["assistant"]);
    near(after ?? 0, (before ?? 0) + 80);
    expect(errors).toEqual([]);
  });

  test("keeps the sidebar at the width the user dragged it to while the assistant closes and opens", async ({ page }) => {
    const errors = await open(page);
    await page.setViewportSize({ width: 2000, height: 1200 });
    await run(page, "h.settings.setState({ viewMode: 'editor' });");
    await dragSeparator(page, "h-tree", 60, 0);
    const [widened] = await widths(page, ["sidebar"]);
    await run(page, "h.settings.setState({ assistantOpen: false });");
    expect((await widths(page, ["sidebar"]))[0]).toBe(widened);
    await run(page, "h.settings.setState({ assistantOpen: true });");
    expect((await widths(page, ["sidebar"]))[0]).toBe(widened);
    await run(page, "h.settings.setState({ assistantOpen: false });");
    await dragSeparator(page, "h-tree", -600, 0);
    expect((await widths(page, ["sidebar"]))[0]).toBe(266);
    expect(errors).toEqual([]);
  });

  test("slides an opening pane in while the panes beside it give way in the same frames", async ({ page }) => {
    const errors = await open(page);
    await run(page, "h.settings.setState({ viewMode: 'editor', assistantOpen: false });");
    const frames = (await page.evaluate(async () => {
      const width = (selector: string) => Math.round(document.querySelector(selector)?.getBoundingClientRect().width ?? 0);
      const read = () => [width("#sidebar"), width('[data-testid="editor-body"]'), width("#assistant")];
      const harness = (window as unknown as { __layout: { settings: { setState: (state: object) => void } } }).__layout;
      harness.settings.setState({ assistantOpen: true });
      const seen: number[][] = [];
      for (let frame = 0; frame < 12; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => setTimeout(resolve, 0));
        seen.push(read());
      }
      return seen;
    })) as number[][];
    const moving = frames.filter(([, editor = 0, assistant = 0], index) => {
      const [, editorBefore = 0, assistantBefore = 0] = frames[index - 1] ?? [];
      return index > 0 && editor < editorBefore && assistant > assistantBefore;
    });
    expect(moving.length).toBeGreaterThanOrEqual(3);
    expect(new Set(frames.map(([sidebar]) => sidebar)).size).toBe(1);
    expect(errors).toEqual([]);
  });

  test("leaves the arrangement alone after a short drag on a pane header", async ({ page }) => {
    const errors = await open(page);
    const before = await arrangement(page);
    const bar = await box(page, "editor");
    await page.mouse.move(bar.x + bar.width / 2, bar.y + 10);
    await page.mouse.down();
    await page.mouse.move(bar.x + bar.width / 2 + 8, bar.y + 10, { steps: 4 });
    await expect(page.locator("[data-pane-reorder='dragging']")).toBeVisible();
    await expect(page.locator("[data-pane-drop]")).toHaveCount(0);
    await page.mouse.up();
    expect(await arrangement(page)).toBe(before);
    expect(errors).toEqual([]);
  });

  test("keeps an open terminal open when the arrangement is reset", async ({ page }) => {
    const errors = await open(page);
    await run(page, `h.settings.setState({ terminalOpen: true }); h.panes.getState().move("sidebar", { kind: "edge", side: "right" });`);
    await expect(page.locator("#terminal")).toBeVisible();
    await run(page, `h.panes.getState().reset();`);
    await expect(page.locator("#v-terminal")).toBeVisible();
    await expect(page.locator("#terminal")).toBeVisible();
    expect(await run(page, "return h.settings.getState().terminalOpen;")).toBe(true);
    expect(errors).toEqual([]);
  });

  test("saves a layout, then brings back its arrangement and sizes after a rearrange", async ({ page }) => {
    const errors = await open(page);
    await run(page, `h.panes.getState().move("assistant", { kind: "pane", pane: "pdf", side: "bottom" });`);
    await dragSeparator(page, "h-tree", 120, 0);
    const saved = await arrangement(page);
    const sizes = await widths(page, ["sidebar", "editorpdf"]);
    await run(page, `h.saved.getState().save("Review");`);
    await run(page, `h.panes.getState().reset(); h.settings.setState({ showTree: false });`);
    await expect(page.locator("#sidebar")).toHaveCount(0);
    await run(page, `h.saved.getState().apply(h.saved.getState().layouts[0].id);`);
    await expect(page.locator("#sidebar")).toBeVisible();
    expect(await arrangement(page)).toBe(saved);
    const after = await widths(page, ["sidebar", "editorpdf"]);
    near(after[0] ?? 0, sizes[0] ?? 0);
    near(after[1] ?? 0, sizes[1] ?? 0);
    expect(errors).toEqual([]);
  });

  for (const { scrollbar, scroller, separator } of [
    { scrollbar: "a drawn", scroller: "overlay-scroller", separator: "h-mid" },
    { scrollbar: "a native", scroller: "native-scroller", separator: "h-tree" },
  ]) {
    test(`shows ${scrollbar} scrollbar under the pointer and drags it instead of the separator beside it`, async ({ page }) => {
      const errors = await open(page);
      await page.clock.install();
      const list = page.getByTestId(scroller);
      const shown = () =>
        list.evaluate((element) => {
          const drawn = element.parentElement?.querySelector<HTMLElement>("[data-overlay-scrollbar]");
          return drawn ? drawn.style.opacity === "1" : element.hasAttribute("data-scrollbar-shown");
        });
      const highlighted = () => page.locator(`[id="${separator}"][data-separator="hover"]`).count();
      const scrollTop = () => list.evaluate((element) => element.scrollTop);
      const area = await list.boundingBox();
      if (!area) throw new Error("the scroller has no box");
      const edge = area.x + area.width;
      const y = area.y + 12;
      const before = await widths(page, ["sidebar", "editor", "pdf"]);

      await page.mouse.move(edge - 60, y);
      expect(await shown()).toBe(false);
      await page.mouse.move(edge - 4, y);
      await expect.poll(shown).toBe(true);
      expect(await highlighted()).toBe(0);
      await page.clock.runFor(900);
      expect(await shown()).toBe(true);

      await page.mouse.wheel(0, 120);
      await expect.poll(scrollTop).toBeGreaterThan(0);
      await list.evaluate((element) => element.scrollTo(0, 0));

      await page.mouse.down();
      await page.mouse.move(edge - 4, y + 100, { steps: 5 });
      await page.mouse.move(edge + 30, y + 200, { steps: 5 });
      expect(await highlighted()).toBe(0);
      await page.mouse.up();
      expect(await scrollTop()).toBeGreaterThan(200);
      expect(await widths(page, ["sidebar", "editor", "pdf"])).toEqual(before);

      for (const onHandle of [edge + 5, edge - 1]) {
        await page.mouse.move(onHandle, y);
        await expect.poll(highlighted).toBe(1);
        await page.mouse.move(edge - 4, y);
        await expect.poll(highlighted).toBe(0);
      }
      await page.mouse.move(edge - 60, y);
      await expect.poll(shown).toBe(false);

      await dragSeparator(page, separator, 40, 0);
      expect(await widths(page, ["sidebar", "editor", "pdf"])).not.toEqual(before);
      expect(errors).toEqual([]);
    });
  }

  test("keeps scrollbars in view while the setting asks for it, and hides them again after", async ({ page }) => {
    const errors = await open(page);
    await page.clock.install();
    const inView = () =>
      page.evaluate(() => {
        const drawn = document.querySelector("[data-overlay-scrollbar]");
        const native = document.querySelector('[data-testid="native-scroller"]');
        if (!drawn || !native) throw new Error("a scroller is missing");
        return [
          getComputedStyle(drawn).opacity === "1",
          getComputedStyle(native).getPropertyValue("--ofl-scroll-thumb") !== "transparent",
        ];
      });
    await page.mouse.move(2, 2);
    expect(await inView()).toEqual([false, false]);

    await run(page, "h.settings.getState().setAlwaysShowScrollbars(true);");
    expect(await inView()).toEqual([true, true]);
    await page.clock.runFor(900);
    expect(await inView()).toEqual([true, true]);

    await run(page, "h.settings.getState().setAlwaysShowScrollbars(false);");
    expect(await inView()).toEqual([false, false]);
    expect(errors).toEqual([]);
  });

  for (const arrangement of ["nested", "flat"] as const) {
    test(`detaching the PDF gives the editor its space and docking it back restores its size, keeping the sidebar where the user put it, cycle after cycle (${arrangement})`, async ({ page }) => {
      const errors = await open(page);
      await run(page, "h.settings.setState({ assistantOpen: false });");
      if (arrangement === "flat") {
        await run(
          page,
          `h.panes.getState().setLayout({ id: "vertical", direction: "column", sizes: [72, 28], children: [{ id: "horizontal", direction: "row", sizes: [20, 45, 35], children: [{ pane: "sidebar" }, { pane: "editor" }, { pane: "pdf" }] }, { pane: "terminal" }] });`,
        );
      }
      await expect(page.locator("#pdf")).toBeVisible();
      const separator = arrangement === "flat" ? "sep-sidebar-editor" : "h-tree";
      await dragSeparator(page, separator, 60, 0);
      const first = await widths(page, ["sidebar", "editor", "pdf"]);
      let docked = first;
      for (let cycle = 0; cycle < 4; cycle += 1) {
        await run(page, "h.settings.setState({ viewMode: 'editor' });");
        await expect(page.locator("#pdf")).toHaveCount(0);
        const [sidebar, editor] = await widths(page, ["sidebar", "editor"]);
        near(sidebar ?? 0, docked[0] ?? 0);
        near(editor ?? 0, (docked[1] ?? 0) + (docked[2] ?? 0) + 1);
        await dragSeparator(page, separator, cycle % 2 === 0 ? 140 : -90, 0);
        const [dragged] = await widths(page, ["sidebar"]);
        await run(page, "h.settings.setState({ viewMode: 'split' });");
        await expect(page.locator("#pdf")).toBeVisible();
        docked = await widths(page, ["sidebar", "editor", "pdf"]);
        const [kept = 0, editorNow = 0, pdfNow = 0] = docked;
        near(kept, dragged ?? 0);
        const pdfShare = (first[2] ?? 0) / ((first[1] ?? 0) + (first[2] ?? 0));
        near(pdfNow, arrangement === "flat" ? (first[2] ?? 0) : Math.round((editorNow + pdfNow) * pdfShare));
      }
      expect(errors).toEqual([]);
    });
  }
});
