import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "../fixtures";
import {
  compileAndWait,
  createProjectFromTemplate,
  openSettings,
  openVersioning,
  readProjectBase64,
  setNextImportPaths,
  setNextSavePath,
  showView,
  typeInEditorAfter,
} from "../helpers";

const RUN = Date.now().toString(36);
const EDIT = `chkedit${RUN}`;

type Page = Parameters<typeof createProjectFromTemplate>[0];

async function compileOk(page: Page) {
  await compileAndWait(page);
  await page.waitForFunction(
    `["ok", "warning"].includes(document.querySelector('[data-testid="compile-status"]')?.getAttribute('data-severity'))`,
    120_000,
  );
}

async function openCheckpoints(page: Page) {
  await openVersioning(page);
  await expect(page.locator('[role="dialog"][aria-labelledby="versioning-title"]')).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByTestId("versioning-panel-checkpoints")).toBeVisible({ timeout: 10_000 });
}

async function closeCheckpoints(page: Page) {
  await page.click('[aria-label="Close versioning"]');
  await expect(page.locator('[role="dialog"][aria-labelledby="versioning-title"]')).toHaveCount(0, {
    timeout: 10_000,
  });
}

async function waitForVersion(page: Page, version: string) {
  await expect(
    page.locator(`[data-testid="checkpoint-entry"][data-version="${version}"]`),
  ).toBeVisible({ timeout: 150_000 });
}

async function clickHoverRevealed(page: Page, selector: string) {
  const clicked = await page.evaluate<boolean>(
    `(() => {
      const button = document.querySelector(${JSON.stringify(selector)});
      if (!button) return false;
      button.click();
      return true;
    })()`,
  );
  if (!clicked) throw new Error(`no element matched ${selector}`);
}

async function expectCurrent(page: Page, version: string) {
  await expect(
    page.locator(`[data-testid="checkpoint-entry"][data-version="${version}"][aria-current="true"]`),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-testid="checkpoint-entry"][aria-current="true"]')).toHaveCount(1);
}

async function waitUntilIdle(page: Page) {
  await expect(page.getByTestId("checkpoint-publishing")).toHaveCount(0, { timeout: 150_000 });
}

async function archiveRoundTrip(page: Page, template: string) {
  await page.getByTestId("checkpoints-advanced-toggle").click();
  const password = "checkpoint-regression-password";
  const archive = join(mkdtempSync(join(tmpdir(), "oleafly-checkpoint-e2e-")), `${template}.oleafly-checkpoints`);
  await page.getByText("Export", { exact: true }).click();
  await expect(page.getByText("Password needs at least 8 characters.", { exact: true })).toBeVisible();
  await page.fill("#checkpoint-archive-password", password);
  await setNextSavePath(page, archive);
  await page.getByText("Export", { exact: true }).click();
  await page.waitForFunction(
    `document.querySelector('#checkpoint-archive-password')?.value === ''`,
    60_000,
  );
  const bytes = readFileSync(archive);
  expect(bytes.subarray(0, 16).toString("ascii")).toBe("OLEAFLYCPARCHIVE");
  expect(bytes.length).toBeGreaterThan(100);

  expect(
    await page.evaluate<boolean>(
      `Array.from(document.querySelectorAll("button")).some((button) => button.textContent.trim() === "Keep latest" && button.disabled)`,
    ),
  ).toBe(true);
  await page.click('[aria-label="Delete V2"]');
  await page.getByText("Delete checkpoint", { exact: true }).click();
  await expect(page.getByTestId("checkpoint-entry")).toHaveCount(1, { timeout: 60_000 });
  await page.fill("#checkpoint-archive-password", password);
  await setNextImportPaths(page, [archive]);
  await page.getByText("Import", { exact: true }).click();
  await page.waitForFunction(
    `document.querySelector('#checkpoint-archive-password')?.value === ''`,
    60_000,
  );
  await expect(page.getByTestId("checkpoint-entry")).toHaveCount(2, { timeout: 30_000 });
  const versions = await page.evaluate<string[]>(
    `Array.from(document.querySelectorAll('[data-testid="checkpoint-entry"]')).map((row) => row.getAttribute('data-version') || '')`,
  );
  expect(versions).toEqual(["V2", "V1"]);
  await expectCurrent(page, "V1");
  const source = await page.locator(".cm-content").textContent();
  expect(source).toContain("here.");
  expect(source).not.toContain(EDIT);
}

for (const template of ["blank", "blank-typst", "blank-markdown"]) {
  test(`${template}: successful compiles deduplicate checkpoints and restore source`, async ({
    tauriPage,
  }) => {
    test.setTimeout(600_000);
    await createProjectFromTemplate(tauriPage, template, `Checkpoints ${template} ${RUN}`);
    await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });

    await compileOk(tauriPage);
    await openCheckpoints(tauriPage);
    await waitForVersion(tauriPage, "V1");
    await waitUntilIdle(tauriPage);
    await expect(tauriPage.getByTestId("checkpoint-entry")).toHaveCount(1);
    const firstRoot = await tauriPage.evaluate<string>(
      `document.querySelector('[data-testid="checkpoint-entry"]')?.getAttribute('data-root') || ''`,
    );
    expect(firstRoot).toMatch(/^[0-9a-f]{64}$/);

    await clickHoverRevealed(tauriPage, '[aria-label="Edit label for V1"]');
    await tauriPage.fill('[aria-label="Checkpoint label"]', "Stable draft");
    await tauriPage.press('[aria-label="Checkpoint label"]', "Enter");
    await expect(
      tauriPage.locator('[data-testid="checkpoint-entry"][data-label="Stable draft"]'),
    ).toBeVisible({ timeout: 15_000 });
    await expect(tauriPage.getByText("Stable draft", { exact: true })).toBeVisible({
      timeout: 10_000,
    });

    await closeCheckpoints(tauriPage);
    await openCheckpoints(tauriPage);
    await expect(
      tauriPage.locator('[data-testid="checkpoint-entry"][data-label="Stable draft"]'),
    ).toBeVisible({ timeout: 15_000 });

    await clickHoverRevealed(tauriPage, '[aria-label="Remove label Stable draft"]');
    await expect(tauriPage.locator('[data-testid="checkpoint-entry"][data-label]')).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(
      tauriPage.locator('[data-testid="checkpoint-entry"][data-version="V1"]'),
    ).toBeVisible({ timeout: 10_000 });

    const advanced = tauriPage.getByTestId("checkpoints-advanced-toggle");
    await expect(advanced).toHaveAttribute("aria-expanded", "false", { timeout: 10_000 });
    await expect(tauriPage.getByText("Keep latest", { exact: true })).toBeHidden({ timeout: 5_000 });
    await advanced.click();
    await expect(advanced).toHaveAttribute("aria-expanded", "true", { timeout: 10_000 });
    await expect(tauriPage.getByText("Keep latest", { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(tauriPage.getByText("Export", { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(tauriPage.getByText("Import", { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(
      tauriPage.locator('[data-testid="versioning-panel-checkpoints"] code'),
    ).toBeVisible({ timeout: 20_000 });
    await advanced.click();
    await expect(advanced).toHaveAttribute("aria-expanded", "false", { timeout: 10_000 });
    await expect(tauriPage.getByText("Keep latest", { exact: true })).toBeHidden({ timeout: 5_000 });

    await closeCheckpoints(tauriPage);

    await compileOk(tauriPage);
    await openCheckpoints(tauriPage);
    await waitUntilIdle(tauriPage);
    await expect(tauriPage.getByTestId("checkpoint-entry")).toHaveCount(1);
    await closeCheckpoints(tauriPage);

    await typeInEditorAfter(tauriPage, "here.", ` ${EDIT}`);
    await compileOk(tauriPage);
    await openCheckpoints(tauriPage);
    await waitForVersion(tauriPage, "V2");
    await waitUntilIdle(tauriPage);
    await expect(tauriPage.getByTestId("checkpoint-entry")).toHaveCount(2);
    const versions = await tauriPage.evaluate<string[]>(
      `Array.from(document.querySelectorAll('[data-testid="checkpoint-entry"]')).map((row) => row.getAttribute('data-version') || '')`,
    );
    expect(versions).toEqual(["V2", "V1"]);
    await expectCurrent(tauriPage, "V2");

    await tauriPage.click('[aria-label="Show files for V2"]');
    await expect(
      tauriPage.locator('[data-testid="checkpoint-file"][data-path="project.json"]'),
    ).toBeVisible({ timeout: 15_000 });
    const filePaths = await tauriPage.evaluate<string[]>(
      `Array.from(document.querySelectorAll('[data-testid="checkpoint-file"]')).map((row) => row.getAttribute('data-path') || '')`,
    );

    expect(filePaths.some((path) => /\.(tex|typ|md)$/.test(path))).toBe(true);
    expect(filePaths.some((path) => /\.(log|pdf|aux)$/.test(path))).toBe(false);

    await tauriPage.click('[aria-label="Restore V1"]');
    await tauriPage.getByText("Restore files", { exact: true }).click();
    await tauriPage.waitForFunction(
      `(() => {
        const text = document.querySelector('.cm-content')?.textContent || '';
        return text.includes('here.') && !text.includes(${JSON.stringify(EDIT)});
      })()`,
      30_000,
    );
    await expect(tauriPage.locator('[role="dialog"][aria-labelledby="versioning-title"]')).toHaveCount(0, {
      timeout: 10_000,
    });

    await openCheckpoints(tauriPage);
    await expectCurrent(tauriPage, "V1");
    await closeCheckpoints(tauriPage);

    await compileOk(tauriPage);
    await openCheckpoints(tauriPage);
    await waitUntilIdle(tauriPage);
    await expect(tauriPage.getByTestId("checkpoint-entry")).toHaveCount(2);
    await expectCurrent(tauriPage, "V1");
    await archiveRoundTrip(tauriPage, template);
    await closeCheckpoints(tauriPage);
  });
}

test("compiling again without edits saves no duplicate when the PDF is synced", async ({
  tauriPage,
}) => {
  test.setTimeout(480_000);
  const byDefault = tauriPage.getByTestId("settings-pdf-sync-default");
  const syncedPdf = () =>
    readProjectBase64(tauriPage, `Synced_versions_${RUN}.pdf`).catch(() => "");
  // The saving row is part of the list, so the list has to be there first.
  const expectVersions = async (count: number, current: string) => {
    await openCheckpoints(tauriPage);
    await waitForVersion(tauriPage, current);
    await waitUntilIdle(tauriPage);
    await expect(tauriPage.getByTestId("checkpoint-entry")).toHaveCount(count);
    await expectCurrent(tauriPage, current);
  };
  const compileAndSync = async (previous: string) => {
    await compileOk(tauriPage);
    await expect
      .poll(async () => ["", previous].includes(await syncedPdf()), { timeout: 30_000 })
      .toBe(false);
    return syncedPdf();
  };

  await openSettings(tauriPage, "appearance");
  await tauriPage.press('[data-testid="appearance-tab-pdf"]', "Enter");
  if ((await byDefault.getAttribute("aria-checked")) !== "true") await byDefault.click();
  await expect(byDefault).toHaveAttribute("aria-checked", "true");
  await tauriPage.click('[aria-label="Close settings"]');

  await createProjectFromTemplate(tauriPage, "blank", `Synced versions ${RUN}`);
  await showView(tauriPage, "split");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  const uneditedPdf = await compileAndSync("");
  await expectVersions(1, "V1");
  await closeCheckpoints(tauriPage);

  await compileOk(tauriPage);
  await expectVersions(1, "V1");
  await closeCheckpoints(tauriPage);

  await typeInEditorAfter(tauriPage, "here.", " First.");
  const firstPdf = await compileAndSync(uneditedPdf);
  await expectVersions(2, "V2");
  await closeCheckpoints(tauriPage);

  await typeInEditorAfter(tauriPage, "First.", ` ${EDIT}`);
  await compileAndSync(firstPdf);
  await expectVersions(3, "V3");
  await tauriPage.click('[aria-label="Restore V2"]');
  await tauriPage.getByText("Restore files", { exact: true }).click();
  await tauriPage.waitForFunction(
    `!(document.querySelector('.cm-content')?.textContent || '').includes(${JSON.stringify(EDIT)})`,
    30_000,
  );
  await expect.poll(syncedPdf, { timeout: 30_000 }).toBe(firstPdf);

  await compileAndSync(firstPdf);
  await expectVersions(3, "V2");
  await closeCheckpoints(tauriPage);
});
