import { test, expect } from "../fixtures";
import {
  compileAndWait,
  createBlankProject,
  openProject,
  openSettings,
  setSliderValue,
  type Page,
} from "../helpers";

async function pickOption(page: Page, rowText: string, optionText: string) {
  const rowId = rowText
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const row = page.locator(`[data-testid="settings-row-${rowId}"]`);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await page.waitForFunction(`!document.querySelector('[role="listbox"][data-state="closed"]')`, 5_000);
  await page.click(`[data-testid="settings-row-${rowId}"] [role="combobox"]`);
  const optionSelector = `[role="listbox"][data-state="open"] [role="option"][data-label=${JSON.stringify(optionText)}]`;
  await page.waitForFunction(`!!document.querySelector(${JSON.stringify(optionSelector)})`, 5_000);
  await page.evaluate(
    `document.querySelector(${JSON.stringify(optionSelector)}).scrollIntoView({ block: "nearest" })`,
  );
  await page.click(optionSelector);
}

async function openAppearanceTab(
  page: Page,
  tab: "app" | "editor" | "pdf" | "files",
) {
  await openSettings(page, "appearance");
  const selector = `[data-testid="appearance-tab-${tab}"]`;
  await page.press(selector, "Enter");
  await page.waitForFunction(
    `document.querySelector(${JSON.stringify(selector)})?.getAttribute("data-state") === "active"`,
    5_000,
  );
}

async function setOfflineMode(page: Page, enabled: boolean) {
  await openSettings(page, "general");
  const selector = '[role="switch"][aria-label="Offline mode"]';
  const checked = await page.evaluate<boolean>(
    `document.querySelector(${JSON.stringify(selector)})?.getAttribute("aria-checked") === "true"`,
  );
  if (checked !== enabled) await page.click(selector);
  await page.waitForFunction(
    `document.querySelector(${JSON.stringify(selector)})?.getAttribute("aria-checked") === ${JSON.stringify(String(enabled))}`,
    5_000,
  );
  await page.click('[aria-label="Close settings"]');
}

test("every editor font size option restyles the editor", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await openAppearanceTab(tauriPage, "editor");
  for (const px of [11, 12, 14, 16, 18, 20, 15, 13]) {
    await setSliderValue(tauriPage, "settings-editor-font-size", px);
    await tauriPage.waitForFunction(
      `getComputedStyle(document.querySelector('.cm-content')).fontSize === '${px}px'`,
      5_000,
    );
  }
  await tauriPage.click('[aria-label="Close settings"]');
});

test("every app font size option rescales the interface", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await openAppearanceTab(tauriPage, "app");
  for (const px of [13, 14, 15, 17, 18, 20, 16]) {
    await setSliderValue(tauriPage, "settings-app-font-size", px);
    await tauriPage.waitForFunction(
      `document.documentElement.style.fontSize === '${px}px'`,
      5_000,
    );
  }
  await tauriPage.click('[aria-label="Close settings"]');
});

async function pickInstalledFont(page: Page, input: string): Promise<string> {
  const option = '[role="option"][data-value]:not([data-value=""])';
  await page.click(input);
  await page.waitForFunction(`!!document.querySelector(${JSON.stringify(option)})`, 20_000);
  const family = await page.evaluate<string>(
    `document.querySelector(${JSON.stringify(option)}).dataset.value`,
  );
  await page.click(`[role="option"][data-value=${JSON.stringify(family)}]`);
  return family;
}

async function expectCheckedFont(page: Page, input: string, family: string) {
  await page.click(input);
  await page.waitForFunction(
    `!!document.querySelector(${JSON.stringify(`[role="option"][data-value=${JSON.stringify(family)}][data-checked]`)})`,
    5_000,
  );
}

test("the app font picker applies an installed font, a typed name and the default", async ({
  tauriPage,
}) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await openAppearanceTab(tauriPage, "app");
  const input = "#settings-app-font";

  const family = await pickInstalledFont(tauriPage, input);
  await tauriPage.waitForFunction(
    `document.documentElement.style.getPropertyValue('--app-font') === ${JSON.stringify(JSON.stringify(family))}
      && getComputedStyle(document.body).fontFamily.includes(${JSON.stringify(family)})`,
    5_000,
  );
  await expectCheckedFont(tauriPage, input, family);

  await tauriPage.fill(input, "Oleafly Typed Sans");
  await tauriPage.waitForFunction(
    `document.documentElement.style.getPropertyValue('--app-font') === '"Oleafly Typed Sans"'`,
    5_000,
  );

  await tauriPage.fill(input, "");
  await tauriPage.waitForFunction(
    `document.documentElement.style.getPropertyValue('--app-font') === ''`,
    5_000,
  );
  await expectCheckedFont(tauriPage, input, "");
  await tauriPage.click('[aria-label="Close settings"]');
});

test("the editor font picker applies an installed font, a typed name and the default", async ({
  tauriPage,
}) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await openAppearanceTab(tauriPage, "editor");
  const input = "#settings-editor-font";

  const family = await pickInstalledFont(tauriPage, input);
  await tauriPage.waitForFunction(
    `document.documentElement.style.getPropertyValue('--cm-font-family').startsWith(${JSON.stringify(JSON.stringify(family))})
      && getComputedStyle(document.querySelector('.cm-scroller')).fontFamily.includes(${JSON.stringify(family)})`,
    5_000,
  );
  await expectCheckedFont(tauriPage, input, family);

  await tauriPage.fill(input, "Oleafly Typed Mono");
  await tauriPage.waitForFunction(
    `document.documentElement.style.getPropertyValue('--cm-font-family').startsWith('"Oleafly Typed Mono"')`,
    5_000,
  );

  await tauriPage.fill(input, "");
  await tauriPage.waitForFunction(
    `document.documentElement.style.getPropertyValue('--cm-font-family') === ''`,
    5_000,
  );
  await expectCheckedFont(tauriPage, input, "");
  await tauriPage.click('[aria-label="Close settings"]');
});

test("the right-to-left font picker restyles only right-to-left text", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  const before = await tauriPage.evaluate<string>(
    "getComputedStyle(document.querySelector('.cm-scroller')).fontFamily",
  );
  await openAppearanceTab(tauriPage, "editor");
  const input = "#settings-editor-rtl-font";

  const family = await pickInstalledFont(tauriPage, input);
  await tauriPage.waitForFunction(
    `document.documentElement.style.getPropertyValue('--cm-rtl-font') === ${JSON.stringify(JSON.stringify(family))}`,
    5_000,
  );
  expect(
    await tauriPage.evaluate<string>("getComputedStyle(document.querySelector('.cm-scroller')).fontFamily"),
  ).toBe(before);
  await expectCheckedFont(tauriPage, input, family);

  await tauriPage.fill(input, "Oleafly Typed Naskh");
  await tauriPage.waitForFunction(
    `document.documentElement.style.getPropertyValue('--cm-rtl-font') === '"Oleafly Typed Naskh"'`,
    5_000,
  );
  await tauriPage.fill(input, "");
  await tauriPage.waitForFunction(
    `document.documentElement.style.getPropertyValue('--cm-rtl-font') === ''`,
    5_000,
  );
  await expectCheckedFont(tauriPage, input, "");
  await tauriPage.click('[aria-label="Close settings"]');
});

test("every accent color repaints the primary color", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await openAppearanceTab(tauriPage, "app");
  const accents = [
    ["Green", "#0b8842"],
    ["Purple", "#7c3aed"],
    ["Rose", "#db2777"],
    ["Orange", "#ea580c"],
    ["Teal", "#0d9488"],
    ["Blue", "#2563eb"],
  ] as const;
  for (const [name, hex] of accents) {
    await tauriPage.click(`button[aria-label="${name} accent"]`);
    await tauriPage.waitForFunction(
      `document.documentElement.style.getPropertyValue('--primary') === '${hex}'`,
      5_000,
    );
  }
  await tauriPage.click('[aria-label="Close settings"]');
});

test("open-projects-in controls new project landing layouts", async ({ tauriPage }) => {
  const run = Date.now().toString(36);
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });

  const setDefaultView = async (label: string) => {
    await openAppearanceTab(tauriPage, "files");
    await pickOption(tauriPage, "Open projects in", label);
    await tauriPage.click('[aria-label="Close settings"]');
  };
  const createNextProject = async (name: string) => {
    await tauriPage.click('[data-toolbar-part="home"][aria-label="Home"]');
    await expect(tauriPage.getByTestId("library")).toBeVisible({ timeout: 10_000 });
    await createBlankProject(tauriPage, `E2E Default ${name} ${run}`);
  };

  await setDefaultView("Preview Only");
  await createNextProject("Preview");
  await tauriPage.waitForFunction(`!document.querySelector('.cm-content')`, 10_000);
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible();

  await setDefaultView("Editor Only");
  await createNextProject("Editor");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 10_000 });
  await tauriPage.waitForFunction(`!document.querySelector('.pdf-canvas')`, 10_000);

  await setDefaultView("Editor + Preview");
  await createNextProject("Split");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 10_000 });
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible({ timeout: 30_000 });
});

test("show-file-tree-on-open controls new project sidebars", async ({ tauriPage }) => {
  const run = Date.now().toString(36);
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });

  await openAppearanceTab(tauriPage, "files");
  await tauriPage.evaluate(
    `(() => {
      const toggle = document.querySelector('[role="switch"][aria-label="Show file tree on open"]');
      if (toggle?.getAttribute('aria-checked') === 'true') toggle.click();
    })()`,
  );
  await tauriPage.click('[aria-label="Close settings"]');
  await tauriPage.click('[data-toolbar-part="home"][aria-label="Home"]');
  await expect(tauriPage.getByTestId("library")).toBeVisible({ timeout: 10_000 });
  await createBlankProject(tauriPage, `E2E Sidebar Hidden ${run}`);
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await tauriPage.waitForFunction(
    `!!document.querySelector('[aria-label^="Show sidebar"]')`,
    10_000,
  );
  await expect(tauriPage.locator('[aria-label="Explorer"]')).toHaveCount(0);

  await openAppearanceTab(tauriPage, "files");
  await tauriPage.evaluate(
    `(() => {
      const toggle = document.querySelector('[role="switch"][aria-label="Show file tree on open"]');
      if (toggle?.getAttribute('aria-checked') !== 'true') toggle?.click();
    })()`,
  );
  await tauriPage.click('[aria-label="Close settings"]');
  await tauriPage.click('[data-toolbar-part="home"][aria-label="Home"]');
  await expect(tauriPage.getByTestId("library")).toBeVisible({ timeout: 10_000 });
  await createBlankProject(tauriPage, `E2E Sidebar Visible ${run}`);
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await tauriPage.waitForFunction(
    `!!document.querySelector('[aria-label^="Hide sidebar"]')`,
    10_000,
  );
  await expect(tauriPage.locator('[aria-label="Explorer"]')).toBeVisible();
});

test("offline mode compiles from the local cache", async ({ tauriPage }) => {
  test.setTimeout(300_000);
  await createBlankProject(
    tauriPage,
    `E2E Offline Cache ${Date.now().toString(36)}`,
  );
  await setOfflineMode(tauriPage, false);
  await compileAndWait(tauriPage, 120_000);
  await setOfflineMode(tauriPage, true);
  try {
    await compileAndWait(tauriPage, 120_000);
  } finally {
    await setOfflineMode(tauriPage, false);
  }
});

test("the shortcuts settings section exposes configurable app shortcuts", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await openSettings(tauriPage, "shortcuts");
  await expect(tauriPage.getByText("Command palette", { exact: true })).toBeVisible();
  await expect(tauriPage.getByText("Reset to defaults", { exact: true })).toBeVisible();
});

test("reset to defaults restores factory preferences", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });

  await openAppearanceTab(tauriPage, "editor");
  await setSliderValue(tauriPage, "settings-editor-font-size", 20);
  await tauriPage.press('[data-testid="appearance-tab-app"]', "Enter");
  await tauriPage.click('button[aria-label="Teal accent"]');
  await tauriPage.waitForFunction(
    `getComputedStyle(document.querySelector('.cm-content')).fontSize === '20px'`,
    5_000,
  );

  await openSettings(tauriPage, "appearance");
  await tauriPage.getByText("Reset to defaults").click();
  await tauriPage.waitForFunction(
    `!!document.querySelector('[role="alertdialog"]')`,
    5_000,
  );
  await tauriPage.evaluate(
    `(() => {
      const dialog = document.querySelector('[role="alertdialog"]');
      const button = dialog && Array.from(dialog.querySelectorAll("button"))
        .find((b) => b.textContent?.trim() === "Reset to defaults");
      if (!(button instanceof HTMLElement)) throw new Error("confirm button not found");
      button.click();
      return true;
    })()`,
  );

  await tauriPage.waitForFunction(
    `getComputedStyle(document.querySelector('.cm-content')).fontSize === '13px'
      && document.documentElement.style.getPropertyValue('--primary') === '#2563eb'`,
    10_000,
  );
  await tauriPage.click('[aria-label="Close settings"]');
});

test("appearance choice in settings sets the real theme", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  const isDark = () =>
    tauriPage.evaluate<boolean>(`document.documentElement.classList.contains('dark')`);
  const option = (value: "system" | "light" | "dark") =>
    `[data-testid="settings-appearance-${value}"]`;
  const before = await isDark();
  await openAppearanceTab(tauriPage, "app");
  await tauriPage.click(option("light"));
  await expect(tauriPage.locator(option("light"))).toHaveAttribute("aria-checked", "true");
  expect(await isDark()).toBe(false);
  await tauriPage.click(option("dark"));
  await expect(tauriPage.locator(option("dark"))).toHaveAttribute("aria-checked", "true");
  expect(await isDark()).toBe(true);
  await tauriPage.click(option("system"));
  await expect(tauriPage.locator(option("system"))).toHaveAttribute("aria-checked", "true");
  const systemDark = await tauriPage.evaluate<boolean>(
    `!(window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches)`,
  );
  expect(await isDark()).toBe(systemDark);
  await tauriPage.click(option(before ? "dark" : "light"));
  expect(await isDark()).toBe(before);
  await tauriPage.click('[aria-label="Close settings"]');
});
