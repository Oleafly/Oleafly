import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "../fixtures";
import { editorSource, fillCommandPalette, type Page, pressGlobal } from "../helpers";
import { folderFixtures, openFolder, trustFromBanner } from "../open-folder";
import { scriptValue } from "../script-value";

const fixtures = folderFixtures("actions");
const DOCUMENT = "= One\nText.\n\n== Two\nMore.\n";

function actionsFolder(): string {
  const data = process.env.OLEAFLY_DATA_DIR;
  if (!data) throw new Error("OLEAFLY_DATA_DIR is not set; run specs through scripts/e2e.sh");
  return join(data, "actions");
}

function writeActions(actions: unknown[]): void {
  mkdirSync(actionsFolder(), { recursive: true });
  writeFileSync(join(actionsFolder(), "e2e.json"), JSON.stringify({ actions }));
}

test.afterAll(() => {
  fixtures.remove();
  rmSync(actionsFolder(), { recursive: true, force: true });
});

interface Run {
  name: string;
  state: string;
  steps: { state: string; label: string; note: string; text: string }[];
}

const ask = '[data-testid="action-ask"]';
const search = '[data-testid="actions-menu-search"]';

function runs(page: Page): Promise<Run[]> {
  return page.evaluate<Run[]>(
    `import("/src/features/actions/runs.ts").then(({ useRunStore }) => useRunStore.getState().runs.map((run) => ({
      name: run.action.name,
      state: run.state,
      steps: run.steps.map((step) => ({ state: step.state, label: step.label, note: step.note, text: step.log.text() })),
    })))`,
  );
}

async function finished(page: Page, name: string): Promise<Run> {
  let found: Run | undefined;
  await expect
    .poll(
      async () => {
        found = (await runs(page))[0];
        return found?.name === name ? found.state : "none";
      },
      { timeout: 60_000 },
    )
    .toMatch(/^(ok|failed|stopped)$/u);
  return found as Run;
}

/** Opens the menu with its key, finds the action and starts it with Enter. */
async function startFromMenu(page: Page, name: string): Promise<void> {
  await pressGlobal(page, "F9");
  await expect(page.locator(search)).toBeVisible({ timeout: 20_000 });
  await page.locator(search).fill(name);
  await expect(page.locator('[cmdk-item][data-selected="true"]')).toContainText(name);
  await page.locator(search).press("Enter");
  // It fades out, and its search field would pass for the command palette's.
  await expect(page.locator(search)).toHaveCount(0);
}

/** Presses the button with this text inside a dialog or card. */
async function press(page: Page, testId: string, text: string): Promise<void> {
  await page.evaluate(
    `Array.from(document.querySelectorAll(${scriptValue(`[data-testid="${testId}"] button`)})).find((button) => button.textContent.trim() === ${scriptValue(text)}).click()`,
  );
}

async function agree(page: Page): Promise<void> {
  await expect(page.locator(ask)).toBeVisible({ timeout: 20_000 });
  await page.locator(`${ask} button[type="submit"]`).click();
  await expect(page.locator(ask)).toHaveCount(0);
}

async function reloadActions(page: Page): Promise<void> {
  await page.evaluate(`window.dispatchEvent(new Event("focus")), true`);
  await expect
    .poll(() => page.evaluate<boolean>(`import("/src/features/actions/store.ts").then(({ useActionStore }) => useActionStore.getState().byId.has("e2e-build"))`), { timeout: 20_000 })
    .toBe(true);
}

test("an action runs only in a trusted folder and after its commands were seen", async ({ tauriPage: page }) => {
  const folder = fixtures.make("Actions Paper", { "main.typ": DOCUMENT });
  writeActions([
    { id: "e2e-build", name: "Build a named PDF", steps: [{ app: "save-all" }, { run: "typst compile --root . ${MAIN_FILE} \"${1:my paper}.pdf\"" }], labels: { 1: "Name" } },
    { id: "e2e-broken", name: "Broken build", steps: [{ run: "typst compile gone.typ" }, { app: "save-all" }] },
  ]);
  await openFolder(page, folder);
  await reloadActions(page);

  await startFromMenu(page, "Build a named PDF");
  await expect(page.locator('[data-testid="action-trust"]')).toBeVisible({ timeout: 20_000 });
  await press(page, "action-trust", "Cancel");
  expect(await runs(page)).toEqual([]);
  await trustFromBanner(page);

  await startFromMenu(page, "Build a named PDF");
  await expect(page.locator(ask)).toBeVisible({ timeout: 20_000 });
  await page.locator(`${ask} input`).fill("a b; rm -rf x");
  await expect(page.locator('[data-testid="action-commands"]')).toContainText('typst compile --root . main.typ "a b; rm -rf x.pdf"');
  await agree(page);
  const built = await finished(page, "Build a named PDF");
  expect(built.steps.map((step) => step.state)).toEqual(["ok", "ok"]);
  expect(existsSync(join(folder, "a b; rm -rf x.pdf"))).toBe(true);
  expect(JSON.parse(readFileSync(join(actionsFolder(), "_approvals.json"), "utf8"))).toHaveProperty("e2e-build");

  await startFromMenu(page, "Broken build");
  await agree(page);
  const broken = await finished(page, "Broken build");
  expect(broken.state).toBe("failed");
  expect(broken.steps[1].state).toBe("waiting");
  const failure = '[data-sonner-toast][data-type="error"]';
  await expect(page.locator(failure)).toContainText("Broken build failed at step 1.");
  await page.evaluate(`document.querySelector(${scriptValue(`${failure} [data-button]`)}).click()`);
  await expect(page.locator('[data-testid="action-output"]')).toContainText("typst compile gone.typ");
});

test("output replaces the selection, and the command palette runs and logs actions", async ({ tauriPage: page }) => {
  const folder = fixtures.make("Actions Text", { "main.typ": DOCUMENT });
  writeActions([
    { id: "e2e-build", name: "Raise the headings", steps: [{ run: "pandoc -f typst -t typst --shift-heading-level-by=1 --wrap=preserve", reads: "selection", output: "replace" }] },
  ]);
  await openFolder(page, folder);
  await trustFromBanner(page);
  await reloadActions(page);
  await page.evaluate(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.toString().indexOf(${scriptValue("\n\n==")}) } });
      view.focus();
      return true;
    })`,
  );
  await startFromMenu(page, "Raise the headings");
  await agree(page);
  expect((await finished(page, "Raise the headings")).state).toBe("ok");
  const source = await editorSource(page);
  expect(source).toMatch(/^== One/u);
  expect(source).toContain("\n\n== Two\nMore.\n");

  await pressGlobal(page, "k", { meta: true });
  const input = page.locator("[cmdk-input]");
  await expect(input).toBeVisible();
  await fillCommandPalette(page, "/log");
  await expect(page.locator('[cmdk-item][data-selected="true"]')).toContainText("Action log");
  await input.press("Enter");
  await expect(page.locator('[cmdk-item][data-selected="true"]')).toContainText("Raise the headings");
  await input.press("Enter");
  await expect(page.locator('[data-testid="action-output"]')).toContainText("Replaced the selected text.");
});
