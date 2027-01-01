import { expect, type Frame, type FrameLocator, type Page, test, type TestInfo } from "@playwright/test";

const BASE = process.env.OLEAFLY_BROWSER_TEST_URL ?? "http://localhost:1420";

test.use({ actionTimeout: 15_000 });
const PREVIEW = "preview-project-1";
const MAIN = "project-1";

interface Windows {
  main: FrameLocator;
  preview: FrameLocator;
  mainFrame: Frame;
  previewFrame: Frame;
}

interface BackendView {
  focused: string[];
  closed: string[];
  decisions: Record<string, { decision: string }>;
  undone: string[];
  annotations: { origin: string; comment: string }[];
  kept: boolean;
}

async function openHarness(page: Page, { width = 1000, scenario = "turn", theme = "light", extra = "" } = {}): Promise<Windows> {
  await page.setViewportSize({ width: width + 660, height: 900 });
  await page.goto(`${BASE}/e2e/preview-two-window-harness.html?w=${width}&scenario=${scenario}&theme=${theme}${extra}`);
  await expect(page.locator("body")).toHaveAttribute("data-fixture-state", "mounted");
  const main = page.frameLocator("iframe[data-frame=main]");
  const preview = page.frameLocator("iframe[data-frame=preview]");
  await expect(main.getByTestId("main-window")).toBeVisible({ timeout: 30_000 });
  await expect(preview.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  const mainFrame = page.frame({ name: "main" });
  const previewFrame = page.frame({ name: "preview" });
  if (!mainFrame || !previewFrame) throw new Error("the harness frames are missing");
  return { main, preview, mainFrame, previewFrame };
}

function backend(page: Page): Promise<BackendView> {
  return page.evaluate(() => {
    const state = (window as unknown as { __twoWindow: { state: Record<string, unknown> } }).__twoWindow.state;
    return {
      focused: state.focused as string[],
      closed: state.closed as string[],
      decisions: state.decisions as Record<string, { decision: string }>,
      undone: [...(state.undone as Set<string>)],
      annotations: state.annotations as { origin: string; comment: string }[],
      kept: state.kept !== null,
    };
  });
}

function mainCall<T>(frame: Frame, name: string, ...args: unknown[]): Promise<T> {
  return frame.evaluate(
    async ([method, rest]) => {
      const harness = (window as unknown as { __main: Record<string, (...input: unknown[]) => unknown> }).__main;
      const value = await harness[method as string](...(rest as unknown[]));
      return JSON.parse(JSON.stringify(value ?? null));
    },
    [name, args] as const,
  ) as Promise<T>;
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.waitForTimeout(400);
  await page.locator("iframe[data-frame=preview]").screenshot({ path: info.outputPath(`${name}.png`) });
}

async function chooseView(preview: FrameLocator, view: "preview" | "diff" | "both") {
  await preview.getByTestId(`pdf-review-view-${view}`).click();
  await expect(preview.getByTestId("pdf-review-view")).toHaveAttribute("data-value", view);
}

function bar(preview: FrameLocator) {
  return preview.locator('[data-testid="pdf-review-bar"][aria-label^="Change"]');
}

async function openTurnReview(page: Page, windows: Windows) {
  await windows.main.getByTestId("open-turn-review").click();
  await expect(windows.preview.getByTestId("pdf-review-view")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => windows.preview.locator(".pdf-mark").count(), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(bar(windows.preview)).toBeVisible();
  const state = await backend(page);
  expect(state.focused).toContain(PREVIEW);
  expect(state.closed).toEqual([]);
  await expect(windows.main.getByTestId("main-detached-note")).toBeVisible();
  await expect(windows.main.getByTestId("preview-pane")).toHaveCount(0);
}

async function pressInPreview(windows: Windows, key: string) {
  await windows.previewFrame.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>("[data-pdf-scroll-root]");
    scroller?.focus({ preventScroll: true });
  });
  await windows.preview.locator("[data-pdf-scroll-root]").press(key);
}

async function activeNumber(windows: Windows): Promise<string | null> {
  return bar(windows.preview).getAttribute("aria-label");
}

for (const width of [900, 1400]) {
  for (const theme of ["light", "dark"] as const) {
    test(`a review opened from the main window shows in the detached window at ${width}px in ${theme}`, async ({ page }, info) => {
      const windows = await openHarness(page, { width, theme });
      await openTurnReview(page, windows);
      await shot(page, info, `review-${width}-${theme}-1-start`);
      await chooseView(windows.preview, "diff");
      await expect(windows.preview.locator("#pdf-review-panel")).toBeVisible();
      await shot(page, info, `review-${width}-${theme}-2-diff`);
      await chooseView(windows.preview, "preview");
      await expect(windows.preview.locator("#pdf-review-panel")).toBeHidden();
      await expect(bar(windows.preview)).toBeVisible();
      await pressInPreview(windows, "o");
      await expect(bar(windows.preview).getByRole("button", { name: /enlarge|compare/i })).toBeVisible();
      await shot(page, info, `review-${width}-${theme}-3-original`);
      await bar(windows.preview).getByRole("button", { name: /enlarge|compare/i }).click();
      const compare = windows.preview.locator('[role="dialog"]:not([aria-label^="Change"])');
      await expect(compare).toContainText("Revised");
      await shot(page, info, `review-${width}-${theme}-4-compare`);
      await page.keyboard.press("Escape");
      await expect(compare).toBeHidden();
    });
  }
}

test("every review action works in the detached window, and the main window never pulls the PDF back", async ({ page }, info) => {
  const windows = await openHarness(page);
  const { main, preview, mainFrame } = windows;
  await openTurnReview(page, windows);

  await expect.poll(() => activeNumber(windows)).toBe("Change 1");
  await pressInPreview(windows, "j");
  await expect.poll(() => activeNumber(windows)).toBe("Change 2");
  await pressInPreview(windows, "k");
  await expect.poll(() => activeNumber(windows)).toBe("Change 1");

  await bar(preview).getByRole("button", { name: "Accept" }).click();
  await expect.poll(async () => (await backend(page)).decisions.u0?.decision).toBe("accept");
  await expect.poll(() => activeNumber(windows)).toBe("Change 2");
  await expect(preview.getByTestId("announcer").getByRole("status")).toHaveText("Change 1 accepted");

  await pressInPreview(windows, "r");
  await expect.poll(async () => (await backend(page)).undone).toContain("u1");
  await expect.poll(async () => (await backend(page)).decisions.u1?.decision).toBe("revert");
  await pressInPreview(windows, "u");
  await expect.poll(async () => (await backend(page)).undone).not.toContain("u1");

  await pressInPreview(windows, "n");
  await pressInPreview(windows, "a");
  await expect.poll(async () => Object.keys((await backend(page)).decisions).length).toBeGreaterThan(1);

  await pressInPreview(windows, "c");
  const composer = preview.getByRole("textbox").last();
  await composer.fill("Too strong a claim for an introduction.");
  const [zoom, strip] = await Promise.all([preview.getByTestId("pdf-zoom-bar").boundingBox(), bar(preview).boundingBox()]);
  expect((zoom?.y ?? 0) + (zoom?.height ?? 900), "the zoom control stays off the comment").toBeLessThanOrEqual(strip?.y ?? 0);
  const save = bar(preview).getByRole("button", { name: "Save", exact: true });
  await save.hover();
  await expect(preview.getByRole("tooltip")).toContainText("Save");
  await save.click();
  await expect.poll(async () => (await backend(page)).annotations.map((item) => item.origin)).toEqual(["review"]);
  await shot(page, info, "actions-1-commented");

  await chooseView(preview, "both");
  await preview.getByRole("button", { name: "Accept all" }).click({ timeout: 10_000 });
  await expect
    .poll(async () => Object.values((await backend(page)).decisions).filter((entry) => entry.decision === "accept").length, { timeout: 10_000 })
    .toBe(5);
  await shot(page, info, "actions-2-accepted-all");
  await preview.getByRole("button", { name: "Revert all" }).click({ timeout: 10_000 });
  await expect.poll(async () => (await backend(page)).undone.length, { timeout: 10_000 }).toBe(5);
  await shot(page, info, "actions-3-reverted-all");
  await pressInPreview(windows, "u");
  await expect.poll(async () => (await backend(page)).undone.length, { timeout: 10_000 }).toBe(4);

  await preview.getByRole("button", { name: "Send feedback" }).click();
  await expect.poll(() => mainCall<string | null>(mainFrame, "handoff")).toBe("Here's my review of your changes.");
  await expect(preview.getByText("Feedback sent.")).toBeVisible();

  await preview.getByRole("button", { name: /Latest turn/ }).click();
  await preview.getByRole("menuitemcheckbox").last().click();
  await expect.poll(async () => (await mainCall<{ target: { snapshotId: string } } | null>(mainFrame, "review"))?.target.snapshotId).toBe("snap-0");
  await expect(preview.locator("#pdf-review-panel")).toBeVisible({ timeout: 30_000 });

  await preview.getByRole("button", { name: "End review" }).click();
  await expect(preview.getByTestId("pdf-review-view")).toHaveCount(0);
  await expect.poll(() => mainCall(mainFrame, "review")).toBeNull();
  const after = await backend(page);
  expect(after.closed).toEqual([]);
  expect(after.focused.every((label) => label === PREVIEW || label === MAIN)).toBe(true);
  await expect(main.getByTestId("preview-pane")).toHaveCount(0);
  expect(await mainCall(mainFrame, "detached")).toBe("two-window-fixture");
});

test("a task review shows the task's PDF in the detached window and applies from there", async ({ page }, info) => {
  const windows = await openHarness(page, { scenario: "task" });
  await windows.main.getByTestId("open-task-review").click();
  await expect(windows.preview.getByTestId("pdf-review-view")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => windows.preview.locator(".pdf-mark").count(), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await backend(page)).kept).toBe(true);
  await pressInPreview(windows, "o");
  await expect(bar(windows.preview).getByRole("button", { name: /enlarge|compare/i })).toBeVisible();
  await shot(page, info, "task-1-original");
  await windows.preview.getByRole("button", { name: /Apply/ }).click();
  await expect.poll(() => mainCall<{ taskId: string }[]>(windows.mainFrame, "applied")).toHaveLength(1);
  await expect(windows.preview.getByTestId("pdf-review-view")).toHaveCount(0);
  await expect(windows.preview.getByText(/applied/i)).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`a task applied from the PDF writes only the files its Review tab ticked, in ${theme}`, async ({ page }, info) => {
    const record = "research/task-1";
    const windows = await openHarness(page, { scenario: "task", theme, extra: "&tree=1" });
    const review = windows.main.getByTestId("task-review");
    await expect(review.getByRole("button", { name: "Apply 3 selected" })).toBeVisible({ timeout: 30_000 });
    for (const paper of ["smith-2024.pdf", "smith-2024.txt"]) {
      await expect(review.getByRole("checkbox", { name: `Apply ${record}/papers/${paper}` })).not.toBeChecked();
    }
    await expect(review.getByTestId("research-task-counting")).toHaveCount(0);
    await expect(review.getByTestId("diff-toolbar")).toContainText("Lines added: 71.");
    await review.getByRole("checkbox", { name: `Apply ${record}/handoff.md` }).click();
    await expect(review.getByRole("button", { name: "Apply 2 selected" })).toBeVisible();
    const tree = review.getByRole("complementary");
    await expect(tree.locator("[data-muted]")).toHaveCount(4);
    await expect(review.getByRole("region", { name: `${record}/ledger.tsv` }).getByRole("button", { expanded: false })).toBeVisible();
    const paper = review.getByRole("region", { name: "main.tex" });
    const fold = paper.getByTestId("diff-file-toggle");
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await paper.locator("[data-diff-stat]").first().click({ force: true });
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await paper.locator("[data-diff-stat]").first().click({ force: true });
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await paper.getByRole("button", { name: "Copy path" }).click();
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await page.waitForTimeout(400);
    await page.locator("iframe[data-frame=main]").screenshot({ path: info.outputPath(`task-1-review-tab-${theme}.png`) });

    await review.getByTestId("research-task-review-pdf").click();
    await expect(windows.preview.getByTestId("pdf-review-view")).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => windows.preview.locator(".pdf-mark").count(), { timeout: 30_000 }).toBeGreaterThan(0);
    await chooseView(windows.preview, "both");
    await windows.preview.getByRole("button", { name: "Accept all" }).click({ timeout: 10_000 });
    const apply = windows.preview.getByRole("button", { name: /^Apply \d+ changes? and 1 other file$/ });
    await expect(apply).toBeVisible();
    await shot(page, info, `task-2-apply-${theme}`);
    await apply.click();
    await expect
      .poll(() => mainCall(windows.mainFrame, "applied"))
      .toEqual([{ taskId: "task-1", paths: ["main.tex", `${record}/ledger.tsv`], units: {} }]);

    await expect(review.getByText("Applied", { exact: true })).toHaveCount(2);
    await expect(review.getByRole("alert")).toHaveCount(0);
    await expect(review.getByText("Changed since")).toHaveCount(0);
    await page.waitForTimeout(400);
    await page.locator("iframe[data-frame=main]").screenshot({ path: info.outputPath(`task-3-applied-${theme}.png`) });
  });
}

test("Both turns off in a narrow detached window and says why only on hover", async ({ page }, info) => {
  const windows = await openHarness(page, { width: 640 });
  await openTurnReview(page, windows);
  const both = windows.preview.getByTestId("pdf-review-view-both");
  await expect(both).toHaveAttribute("aria-disabled", "true");
  await expect(both).not.toContainText("Widen");
  await both.hover({ force: true });
  await expect(windows.preview.getByRole("tooltip")).toHaveText("Widen the pane to see the PDF and its changes side by side");
  await shot(page, info, "narrow-both-tooltip");
});

test("a review survives the window reloading and docking back mid-review", async ({ page }) => {
  const windows = await openHarness(page);
  await openTurnReview(page, windows);
  await bar(windows.preview).getByRole("button", { name: "Accept" }).click();
  await expect.poll(async () => (await backend(page)).decisions.u0?.decision).toBe("accept");
  await windows.previewFrame.evaluate(() => location.reload());
  const reloaded = page.frameLocator("iframe[data-frame=preview]");
  await expect(reloaded.getByTestId("pdf-review-view")).toBeVisible({ timeout: 30_000 });
  await expect(reloaded.locator('[data-testid="pdf-review-bar"][aria-label^="Change"]')).toBeVisible({ timeout: 30_000 });
  await mainCall(windows.mainFrame, "dockBack");
  await expect(windows.main.getByTestId("preview-pane")).toBeVisible();
  await expect(windows.main.getByTestId("pdf-review-view")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => windows.main.locator(".pdf-mark").count(), { timeout: 30_000 }).toBeGreaterThan(0);
  expect((await backend(page)).decisions.u0?.decision).toBe("accept");
});

async function watchFlashes(frame: Frame) {
  await frame.evaluate(() => {
    const seen: { page: string | null; top: number }[] = [];
    Object.assign(window, { __flashes: seen });
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement && node.classList.contains("ll-synctex-hl")) {
            const wrap = node.closest<HTMLElement>("[data-page]");
            seen.push({ page: wrap?.dataset.page ?? null, top: Math.round(node.offsetTop) });
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}

function flashes(frame: Frame) {
  return frame.evaluate(() => (window as unknown as { __flashes: { page: string | null; top: number }[] }).__flashes.length);
}

async function syncTexRoundTrip(page: Page, windows: Windows, info: TestInfo, tag: string) {
  const { main, preview, mainFrame, previewFrame } = windows;
  await watchFlashes(previewFrame);
  await mainCall(mainFrame, "placeCaret", 8, "Oxygen");
  await main.getByTestId("main-editor").locator(".cm-content").press("ControlOrMeta+Shift+J");
  await expect.poll(() => flashes(previewFrame)).toBe(1);
  await shot(page, info, `${tag}-1-forward`);

  await main.getByTestId("go-to-pdf").click();
  await expect.poll(() => flashes(previewFrame)).toBe(2);

  await preview.locator("[data-pdf-scroll-root]").press("ControlOrMeta+Shift+J");
  await expect.poll(() => flashes(previewFrame)).toBe(3);

  const line = preview.locator("[data-page='1'] .textLayer span", { hasText: "through VEGF" }).first();
  await line.click();
  await expect.poll(() => mainCall<{ line: number } | null>(mainFrame, "caret").then((caret) => caret?.line)).toBe(7);
  expect((await backend(page)).focused).toContain(MAIN);

  await mainCall(mainFrame, "recompile");
  await mainCall(mainFrame, "forward");
  await expect(preview.locator("[data-page='1']").getByText("(recompiled)")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => flashes(previewFrame), { timeout: 10_000 }).toBe(4);
  await shot(page, info, `${tag}-2-after-recompile`);

  await mainCall(mainFrame, "makeStale");
  await mainCall(mainFrame, "placeCaret", 9, "Oxygen");
  await mainCall(mainFrame, "forward");
  await expect.poll(() => flashes(previewFrame), { timeout: 10_000 }).toBe(5);
  await line.click();
  await expect.poll(() => mainCall<{ line: number } | null>(mainFrame, "caret").then((caret) => caret?.line)).toBe(8);
}

test("SyncTeX goes both ways between the main window and the detached PDF, also right after a recompile and on a stale PDF", async ({ page }, info) => {
  const windows = await openHarness(page);
  await syncTexRoundTrip(page, windows, info, "synctex-latex");
});

test("Typst sync goes both ways between the main window and the detached PDF", async ({ page }, info) => {
  const windows = await openHarness(page, { scenario: "typst" });
  await syncTexRoundTrip(page, windows, info, "synctex-typst");
});

test("words SyncTeX leaves out stay with their change, so nothing is listed as changed elsewhere", async ({ page }) => {
  const windows = await openHarness(page, { extra: "&sync=partial" });
  await openTurnReview(page, windows);
  await chooseView(windows.preview, "diff");
  const panel = windows.preview.locator("#pdf-review-panel");
  await expect(panel.getByText("Nothing else changed.")).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByText("Same words, different formatting")).toHaveCount(0);
  await expect(panel.getByText("tissue, so nearly every cell")).toBeVisible();
  await expect(panel.getByText("can starve them, though tumors adapt quickly.")).toBeVisible();
});

for (const width of [900, 1400]) {
  for (const theme of ["light", "dark"] as const) {
    test(`the review strip sits under the page and never covers its text, and Preview alone can finish the review, at ${width}px in ${theme}`, async ({ page }, info) => {
      const windows = await openHarness(page, { width, theme });
      await openTurnReview(page, windows);
      const scroller = windows.preview.locator("[data-pdf-scroll-root]");
      const strip = windows.preview.getByTestId("pdf-review-bar");
      const clear = async () => {
        const [page, shown] = await Promise.all([scroller.boundingBox(), strip.boundingBox()]);
        return page !== null && shown !== null && shown.y >= page.y + page.height - 1;
      };
      await expect.poll(clear).toBe(true);
      for (let step = 0; step < 3; step += 1) await pressInPreview(windows, "j");
      await expect.poll(() => activeNumber(windows)).toBe("Change 4");
      await pressInPreview(windows, "o");
      await expect(bar(windows.preview).getByRole("button", { name: /enlarge|compare/i })).toBeVisible();
      await expect.poll(clear).toBe(true);
      const mark = windows.preview.locator(".pdf-mark[data-mark-id='u5']").first();
      await expect.poll(async () => {
        const [marked, page] = await Promise.all([mark.boundingBox(), scroller.boundingBox()]);
        return marked !== null && page !== null && marked.y >= page.y && marked.y + marked.height <= page.y + page.height;
      }).toBe(true);
      await shot(page, info, `strip-original-${width}-${theme}`);
      await pressInPreview(windows, "o");

      await chooseView(windows.preview, "preview");
      await expect(windows.preview.locator("#pdf-review-panel")).toHaveCount(0);
      const send = strip.getByRole("button", { name: "Send feedback" });
      await expect(send).toBeVisible();
      await expect.poll(clear).toBe(true);
      await shot(page, info, `strip-preview-${width}-${theme}`);
      await pressInPreview(windows, "a");
      await send.click();
      await expect.poll(() => mainCall<string | null>(windows.mainFrame, "handoff")).not.toBeNull();
    });
  }
}

test("the detached window keeps itself above its project window by default and can stop", async ({ page }) => {
  test.skip(process.platform !== "darwin", "Only macOS lets the PDF window keep itself above its project window");
  const windows = await openHarness(page);
  const button = windows.preview.getByRole("button", { name: "Keep above the main window" });
  if ((await button.count()) > 0) {
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "false");
  } else {
    const more = windows.preview.getByRole("button", { name: "More preview controls" });
    const item = windows.preview.getByRole("menuitemcheckbox", { name: /Keep above the main window/ });
    await more.click();
    await expect(item).toHaveAttribute("aria-checked", "true");
    await item.click();
    await more.click();
    await expect(item).toHaveAttribute("aria-checked", "false");
  }
  const calls = await page.evaluate(() =>
    (window as unknown as { __twoWindow: { state: { calls: { frame: string; cmd: string }[] } } }).__twoWindow.state.calls,
  );
  expect(calls.filter((call) => call.cmd === "preview_keep_above").map((call) => call.frame)).toEqual([PREVIEW, PREVIEW]);
});

test("the annotations list docks beside the page in the main window, title whole, and leaves the page uncovered", async ({ page }) => {
  const windows = await openHarness(page, { extra: "&pane=1&notes=1&mw=900" });
  await expect(windows.main.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  await windows.main.getByRole("button", { name: /^Annotations( \S+)?$/ }).click();
  const panel = windows.main.locator("#pdf-annotations-panel");
  await expect(panel).toBeVisible();
  const [scroller, docked] = await Promise.all([windows.main.locator("[data-pdf-scroll-root]").boundingBox(), panel.boundingBox()]);
  expect(scroller && docked ? scroller.x + scroller.width <= docked.x + 1 : false).toBe(true);
  const title = panel.getByRole("heading", { name: "Annotations" }).locator("span.truncate");
  expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(panel.getByRole("button", { name: /Send to assistant/ })).toBeVisible();
});

interface AnnotationRow {
  id: string;
  kind: string;
  comment: string;
  status: string;
  placement: string;
  origin: string;
  source: { path: string } | null;
}

function annotationRows(page: Page): Promise<AnnotationRow[]> {
  return page.evaluate(
    () => (window as unknown as { __twoWindow: { state: { annotations: AnnotationRow[] } } }).__twoWindow.state.annotations,
  );
}

function harnessState<T>(page: Page, key: string): Promise<T> {
  return page.evaluate(
    (name) => (window as unknown as { __twoWindow: { state: Record<string, unknown> } }).__twoWindow.state[name] as T,
    key,
  );
}

async function selectText(frame: Frame, text: string) {
  await expect(frame.locator(".textLayer span", { hasText: text }).first()).toBeAttached({ timeout: 15_000 });
  await frame.evaluate((wanted) => {
    const span = [...document.querySelectorAll<HTMLElement>(".textLayer span")].find((candidate) =>
      candidate.textContent?.includes(wanted),
    );
    const node = span?.firstChild;
    if (!span || !node?.textContent) throw new Error(`no text "${wanted}" on the PDF`);
    const start = node.textContent.indexOf(wanted);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + wanted.length);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }, text);
}

async function dragRegion(page: Page, frame: FrameLocator) {
  const sheet = await frame.locator("[data-page='1']").first().boundingBox();
  if (!sheet) throw new Error("page 1 is not on screen");
  const from = { x: sheet.x + sheet.width * 0.1, y: sheet.y + sheet.height * 0.18 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + sheet.width * 0.45, from.y + sheet.height * 0.07, { steps: 8 });
  await page.mouse.up();
}

function composer(frame: FrameLocator) {
  return frame.getByRole("dialog", { name: "New annotation" });
}

function annotationsPanel(frame: FrameLocator) {
  return frame.locator("#pdf-annotations-panel");
}

async function openAnnotations(frame: FrameLocator) {
  await frame.getByRole("button", { name: /^Annotations( \S+)?$/ }).click();
  await expect(annotationsPanel(frame)).toBeVisible();
}

async function addNote(frame: Frame, windows: FrameLocator, text: string, kind: string, comment?: string) {
  await selectText(frame, text);
  await composer(windows).getByRole("button", { name: kind, exact: true }).click();
  if (comment !== undefined) await composer(windows).getByRole("textbox").fill(comment);
  await composer(windows).getByRole("button", { name: "Save", exact: true }).click();
  await expect(composer(windows)).toBeHidden();
}

for (const width of [900, 1400]) {
  for (const theme of ["light", "dark"] as const) {
    test(`annotations look and work the same in the detached window at ${width}px in ${theme}`, async ({ page }, info) => {
      const windows = await openHarness(page, { width, theme, extra: "&notes=1" });
      const { preview, previewFrame } = windows;
      await expect.poll(() => preview.locator(".pdf-mark").count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
      await expect(preview.locator(".pdf-mark-badge").first()).toBeVisible();
      await shot(page, info, `annotations-${width}-${theme}-1-marks`);

      await openAnnotations(preview);
      const [scroller, docked] = await Promise.all([
        preview.locator("[data-pdf-scroll-root]").boundingBox(),
        annotationsPanel(preview).boundingBox(),
      ]);
      expect(scroller && docked ? scroller.x + scroller.width <= docked.x + 1 : false).toBe(true);
      await shot(page, info, `annotations-${width}-${theme}-2-panel`);

      await selectText(previewFrame, "Oxygen diffuses only a short distance");
      for (const kind of ["Comment for coauthors", "Comment", "Delete", "Replace", "Insert"]) {
        await expect(composer(preview).getByRole("button", { name: kind, exact: true })).toBeVisible();
      }
      await shot(page, info, `annotations-${width}-${theme}-3-picker`);
      await composer(preview).getByRole("button", { name: "Replace", exact: true }).click();
      await composer(preview).getByRole("textbox").fill("Oxygen reaches only cells near a capillary");
      await shot(page, info, `annotations-${width}-${theme}-4-replace`);
      await composer(preview).getByRole("textbox").press("Escape");
      await expect(composer(preview)).toBeHidden();

      await preview.getByRole("button", { name: "Annotate a region" }).click();
      await dragRegion(page, preview);
      await expect(composer(preview).getByRole("textbox")).toBeVisible();
      await expect(preview.locator('.pdf-mark[data-mark-id="annotation-draft"]').first()).toBeVisible();
      const [drawn, box] = await Promise.all([
        preview.locator('.pdf-mark[data-mark-id="annotation-draft"]').first().boundingBox(),
        composer(preview).boundingBox(),
      ]);
      expect(drawn && box ? box.y >= drawn.y + drawn.height - 1 || box.y + box.height <= drawn.y + 1 : false).toBe(true);
      await shot(page, info, `annotations-${width}-${theme}-5-region`);
    });
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`a note the assistant answered is resolved once its change is accepted, leaves the page, and badges keep to the margin, in ${theme}`, async ({ page }, info) => {
    const windows = await openHarness(page, { theme, extra: "&notes=sent" });
    const { preview } = windows;
    await expect.poll(() => preview.locator(".pdf-mark-badge").count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
    const clearOfText = () =>
      windows.previewFrame.evaluate(() => {
        const page = document.querySelector<HTMLElement>("[data-page='1']");
        const spans = [...(page?.querySelectorAll<HTMLElement>(".textLayer span") ?? [])].filter((span) => span.textContent?.trim());
        const textLeft = Math.min(...spans.map((span) => span.getBoundingClientRect().left));
        const badges = [...(page?.querySelectorAll<HTMLElement>(".pdf-mark-badge") ?? [])];
        return badges.length > 0 && Number.isFinite(textLeft) && badges.every((badge) => badge.getBoundingClientRect().right <= textLeft);
      });
    await expect.poll(clearOfText, { timeout: 10_000 }).toBe(true);
    await shot(page, info, `badges-in-margin-${theme}`);
    await expect.poll(() => preview.locator(".pdf-mark[data-mark-id='a5']").count()).toBeGreaterThan(0);

    await openTurnReview(page, windows);
    await expect.poll(() => activeNumber(windows)).toBe("Change 1");
    await bar(preview).getByRole("button", { name: "Accept change 1" }).click();
    await expect.poll(async () => (await annotationRows(page)).find((row) => row.id === "a5")?.status).toBe("resolved");
    await preview.getByRole("button", { name: "End review" }).click();
    await expect(preview.getByTestId("pdf-review-view")).toHaveCount(0);
    await expect.poll(() => preview.locator(".pdf-mark[data-mark-id='a5']").count()).toBe(0);
    await openAnnotations(preview);
    const panel = annotationsPanel(preview);
    await panel.getByRole("radio", { name: /^Done/ }).click();
    await panel.getByRole("button", { name: "Done", exact: true }).click();
    await expect(panel.getByText("Define angiogenesis in one plain sentence.")).toBeVisible();
    await shot(page, info, `answered-note-resolved-${theme}`);
  });
}

for (const where of ["main window", "detached window"] as const) {
  test(`a section's annotations go to the assistant together from the ${where}`, async ({ page }, info) => {
    const pane = where === "main window";
    const windows = await openHarness(page, { extra: `&notes=sections${pane ? "&pane=1&mw=900" : ""}`, theme: pane ? "light" : "dark" });
    const frame = pane ? windows.main : windows.preview;
    await expect(frame.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
    await openAnnotations(frame);
    const panel = annotationsPanel(frame);
    await expect(panel.getByText("main.tex · Introduction")).toBeVisible();
    await expect(panel.getByText("main.tex · Repair")).toBeVisible();
    await expect(panel.getByText("main.tex · Outlook")).toBeVisible();
    const include = panel.getByRole("checkbox", { name: "Include every open annotation in Introduction" });
    await expect(include).toHaveAttribute("aria-checked", "mixed");
    await expect(panel.getByRole("button", { name: "Send to assistant (2)" })).toBeVisible();
    await page.locator(`iframe[data-frame=${pane ? "main" : "preview"}]`).screenshot({ path: info.outputPath("section-rows.png") });
    await include.click();
    await expect(include).toHaveAttribute("aria-checked", "true");
    await expect(panel.getByRole("button", { name: "Send to assistant (3)" })).toBeVisible();
    await include.click();
    await expect(include).toHaveAttribute("aria-checked", "false");
    await panel.getByRole("button", { name: "Send every open annotation in Introduction to the assistant (2)" }).click();
    await expect.poll(() => mainCall<string[]>(windows.mainFrame, "handoffContext")).toEqual(["1 · main.tex:4", "2 · main.tex:7"]);
  });
}

test("every annotation action works in the detached window", async ({ page }, info) => {
  const windows = await openHarness(page, { extra: "&notes=1" });
  const { preview, previewFrame, mainFrame } = windows;
  await expect.poll(() => preview.locator(".pdf-mark").count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
  await expect.poll(async () => (await annotationRows(page)).find((row) => row.id === "a4")?.placement).toBe("needsPlacing");

  await addNote(previewFrame, preview, "Oxygen diffuses only a short distance", "Comment", "Say how short.");
  await expect
    .poll(async () => (await annotationRows(page)).find((row) => row.comment === "Say how short.")?.source?.path)
    .toBe("main.tex");
  await addNote(previewFrame, preview, "capillaries in a healing wound", "Delete");
  await expect.poll(async () => (await annotationRows(page)).some((row) => row.kind === "delete")).toBe(true);
  await addNote(previewFrame, preview, "current therapy", "Replace", "present treatment");
  await addNote(previewFrame, preview, "questions that remain open", "Insert", " today");
  await expect.poll(async () => (await annotationRows(page)).map((row) => row.kind)).toEqual(
    expect.arrayContaining(["comment", "delete", "replace", "insert"]),
  );

  await preview.getByRole("button", { name: "Annotate a region" }).click();
  await dragRegion(page, preview);
  await composer(preview).getByRole("textbox").fill("What does this paragraph show?");
  await composer(preview).getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => (await annotationRows(page)).some((row) => row.kind === "region")).toBe(true);
  await shot(page, info, "annotation-actions-1-added");

  await openAnnotations(preview);
  const panel = annotationsPanel(preview);
  const choose = (number: number) => panel.getByRole("button", { name: new RegExp(`^Show annotation ${number} on the PDF`) }).click();
  const panelAction = async (name: string) => {
    const direct = panel.getByRole("button", { name, exact: true });
    const more = panel.getByRole("button", { name: "More", exact: true });
    await expect(direct.or(more).first()).toBeVisible();
    const pressed = await direct.click({ timeout: 2_000 }).then(
      () => true,
      () => false,
    );
    if (pressed) return;
    await more.click();
    await preview.getByRole("menuitem", { name }).click();
  };
  const act = async (number: number, name: string) => {
    await panel.getByRole("button", { name: `Actions for annotation ${number}` }).click();
    await panel.getByRole("button", { name }).click();
  };
  await choose(1);
  await act(1, "Mark annotation 1 resolved");
  await expect.poll(async () => (await annotationRows(page)).find((row) => row.id === "a1")?.status).toBe("resolved");
  await panel.getByRole("radio", { name: /^Done/ }).click();
  await panel.getByRole("button", { name: "Done", exact: true }).click();
  await choose(1);
  await act(1, "Reopen annotation 1");
  await expect.poll(async () => (await annotationRows(page)).find((row) => row.id === "a1")?.status).toBe("draft");
  await panel.getByRole("radio", { name: /^Open/ }).click();
  await choose(2);
  await act(2, "Edit annotation 2");
  await panel.getByRole("textbox", { name: "Edit the comment on annotation 2" }).fill("the shared repair program");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => (await annotationRows(page)).find((row) => row.id === "a2")?.comment).toBe("the shared repair program");
  await choose(3);
  await act(3, "Delete annotation 3");
  await expect.poll(async () => (await annotationRows(page)).some((row) => row.id === "a3")).toBe(false);

  await panel.getByRole("button", { name: "Place again" }).click();
  await selectText(previewFrame, "in the body sits close to a capillary");
  await composer(preview).getByRole("button", { name: "Place here" }).click();
  await expect.poll(async () => (await annotationRows(page)).find((row) => row.id === "a4")?.placement).toBe("placed");
  await shot(page, info, "annotation-actions-2-panel");

  await preview.getByRole("button", { name: /^Annotations( \S+)?$/ }).click();
  await expect(preview.locator(".pdf-mark")).toHaveCount(0);
  await preview.getByRole("button", { name: /^Annotations( \S+)?$/ }).click();
  await expect.poll(() => preview.locator(".pdf-mark").count()).toBeGreaterThan(0);

  await panelAction("Export PDF with annotations");
  await expect.poll(async () => (await harnessState<{ dest: string }[]>(page, "exported")).map((call) => call.dest)).toEqual([
    "/exports/angiogenesis-annotated.pdf",
  ]);
  await expect(preview.getByText("Exported the PDF with annotations.")).toBeVisible();

  await panel.getByRole("button", { name: /^Send to assistant/ }).click();
  await expect.poll(() => mainCall<string[]>(mainFrame, "handoffContext")).toEqual(
    expect.arrayContaining(["1", "2", "5 · main.tex:8"]),
  );
  expect((await backend(page)).focused).toContain(MAIN);
  expect(await mainCall<number>(mainFrame, "annotationsHere")).toBeGreaterThan(0);

  await selectText(previewFrame, "through VEGF biology");
  await composer(preview).getByRole("button", { name: "Comment for coauthors" }).click();
  await expect
    .poll(() => mainCall<{ path: string; quote: string } | null>(mainFrame, "commentRequest"))
    .toEqual(expect.objectContaining({ path: "main.tex", quote: "through VEGF biology" }));
  await expect(composer(preview)).toBeHidden();

  await panelAction("Delete all");
  const confirm = preview.getByRole("alertdialog");
  await expect(confirm).toContainText("Delete all annotations in this project?");
  await shot(page, info, "annotation-actions-3-delete-all");
  await confirm.getByRole("button", { name: "Delete all" }).click();
  await expect.poll(async () => (await annotationRows(page)).length).toBe(0);
  await expect(preview.locator(".pdf-mark")).toHaveCount(0);
});

async function holdAi(page: Page, hold: boolean) {
  await page.evaluate((value) => {
    (window as unknown as { __twoWindow: { state: { ai: { hold: boolean } } } }).__twoWindow.state.ai.hold = value;
  }, hold);
}

test("Review with AI runs in the main window, with its progress, Stop and result shown in whichever window has the PDF", async ({ page }, info) => {
  const windows = await openHarness(page, { extra: "&notes=1" });
  const { preview, mainFrame, main } = windows;
  await openAnnotations(preview);
  const panel = annotationsPanel(preview);
  await holdAi(page, true);
  await panel.getByRole("button", { name: "Review with AI" }).click();
  await expect(preview.getByTestId("ai-review-status")).toContainText(/Reviewing .+ with .+\./);
  await expect(panel.getByRole("button", { name: "Review with AI" })).toBeDisabled();
  await shot(page, info, "ai-review-1-running");
  await preview.getByTestId("ai-review-status").getByRole("button", { name: "Stop" }).click();
  await expect(preview.getByTestId("ai-review-status")).toHaveCount(0);
  await expect.poll(() => harnessState<{ cancelled: number }>(page, "ai").then((ai) => ai.cancelled)).toBe(1);

  await holdAi(page, false);
  await panel.getByRole("button", { name: "Review with AI" }).click();
  await expect(preview.getByText(/^2 findings in /).first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await annotationRows(page)).filter((row) => row.origin === "aiReview").length).toBe(2);
  await expect(panel.getByText("Say how short.")).toBeVisible();
  await expect.poll(async () => (await annotationRows(page)).filter((row) => row.origin === "aiReview" && row.placement === "placed").length, {
    timeout: 15_000,
  }).toBe(2);
  await shot(page, info, "ai-review-2-done");

  await holdAi(page, true);
  await panel.getByRole("button", { name: "Review with AI" }).click();
  await expect(preview.getByTestId("ai-review-status")).toBeVisible();
  await mainCall(mainFrame, "dockBack");
  await expect(main.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  await openAnnotations(main);
  await expect(main.getByTestId("ai-review-status")).toContainText(/Reviewing .+ with .+\./);
  await expect(main.getByTestId("ai-review-status").getByRole("button", { name: "Stop" })).toBeVisible();
  await page.evaluate(() => (window as unknown as { __twoWindow: { releaseAi: () => void } }).__twoWindow.releaseAi());
  await expect(main.getByText(/^2 findings in /).first()).toBeVisible({ timeout: 15_000 });
});

test("a half-written annotation moves with the PDF when it docks back and when it detaches again", async ({ page }) => {
  const windows = await openHarness(page, { extra: "&notes=1" });
  const { preview, previewFrame, main, mainFrame } = windows;
  await selectText(previewFrame, "Oxygen diffuses only a short distance");
  await composer(preview).getByRole("button", { name: "Replace", exact: true }).click();
  await composer(preview).getByRole("textbox").fill("Oxygen travels only a short way");

  await mainCall(mainFrame, "dockBack");
  await expect(main.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  await expect(composer(main).getByRole("textbox")).toHaveValue("Oxygen travels only a short way");
  await expect(main.locator('.pdf-mark[data-mark-id="annotation-draft"]').first()).toBeVisible();
  await composer(main).getByRole("textbox").fill("Oxygen travels only a short way through tissue");

  await mainCall(mainFrame, "detach");
  await previewFrame.evaluate(() => location.reload());
  const reopened = page.frameLocator("iframe[data-frame=preview]");
  await expect(reopened.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  await expect(composer(reopened).getByRole("textbox")).toHaveValue("Oxygen travels only a short way through tissue");
  await composer(reopened).getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .poll(async () => (await annotationRows(page)).find((row) => row.kind === "replace" && row.comment.startsWith("Oxygen travels"))?.comment)
    .toBe("Oxygen travels only a short way through tissue");
  expect(await page.evaluate(() => localStorage.getItem("oleafly.pdf.annotationDraft.two-window-fixture"))).toBeNull();
});

test("comment colours, the theme preset and the title follow the main window", async ({ page }) => {
  const windows = await openHarness(page, { theme: "dark", extra: "&notes=1" });
  const { previewFrame, mainFrame } = windows;
  await mainCall(mainFrame, "setCommentColor", "leaf");
  await expect.poll(() => previewFrame.evaluate(() => document.documentElement.dataset.commentColor)).toBe("leaf");
  await mainCall(mainFrame, "setPreset", "dark", "one-dark-pro");
  await expect.poll(() => previewFrame.evaluate(() => document.documentElement.dataset.themePreset)).toBe("one-dark-pro");
  expect(await harnessState<string[]>(page, "titles")).toContain("Preview: Angiogenesis");
});

async function forwardDuringCompile(
  page: Page,
  frame: Frame,
  press: () => Promise<void>,
  pdf: FrameLocator,
  capture: () => Promise<void> = async () => {},
) {
  await watchFlashes(frame);
  await mainCall(page.frame({ name: "main" }) as Frame, "placeCaret", 8, "Oxygen");
  await mainCall(page.frame({ name: "main" }) as Frame, "compiling");
  await press();
  await page.waitForTimeout(1500);
  expect(await flashes(frame)).toBe(0);
  await mainCall(page.frame({ name: "main" }) as Frame, "recompile");
  await expect(pdf.locator("[data-page='1']").getByText("(recompiled)")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => flashes(frame), { timeout: 10_000 }).toBe(1);
  await capture();

  await mainCall(page.frame({ name: "main" }) as Frame, "forwardDelay", 1500);
  await press();
  await page.waitForTimeout(300);
  await mainCall(page.frame({ name: "main" }) as Frame, "recompile");
  await expect(pdf.locator("[data-page='1']").getByText("#2")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => flashes(frame), { timeout: 12_000 }).toBe(2);
  await page.waitForTimeout(2000);
  expect(await flashes(frame)).toBe(2);
  await mainCall(page.frame({ name: "main" }) as Frame, "forwardDelay", 0);
}

test("Cmd+Shift+J pressed during a compile, or overtaken by one, jumps on the new PDF in the detached window", async ({ page }, info) => {
  const windows = await openHarness(page);
  const editor = windows.main.getByTestId("main-editor").locator(".cm-content");
  await forwardDuringCompile(page, windows.previewFrame, () => editor.press("ControlOrMeta+Shift+J"), windows.preview, () =>
    shot(page, info, "forward-during-compile-detached"),
  );

  await mainCall(windows.mainFrame, "compiling");
  await windows.preview.locator("[data-pdf-scroll-root]").press("ControlOrMeta+Shift+J");
  await page.waitForTimeout(1000);
  expect(await flashes(windows.previewFrame)).toBe(2);
  await mainCall(windows.mainFrame, "recompile");
  await expect.poll(() => flashes(windows.previewFrame), { timeout: 10_000 }).toBe(3);
});

test("Cmd+Shift+J pressed during a compile, or overtaken by one, jumps on the new PDF in the main window's pane", async ({ page }, info) => {
  const windows = await openHarness(page, { extra: "&pane=1&mw=900" });
  await expect(windows.main.getByTestId("pdf-renderer")).toHaveAttribute("data-pdf-state", "ready", { timeout: 30_000 });
  const editor = windows.main.getByTestId("main-editor").locator(".cm-content");
  await forwardDuringCompile(page, windows.mainFrame, () => editor.press("ControlOrMeta+Shift+J"), windows.main, async () => {
    await page.waitForTimeout(400);
    await page.locator("iframe[data-frame=main]").screenshot({ path: info.outputPath("forward-during-compile-pane.png") });
  });
});
