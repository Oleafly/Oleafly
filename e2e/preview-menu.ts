import { expect } from "./fixtures";
import type { TauriPage } from "@srsholmes/tauri-playwright";
import type { Page } from "./helpers";

export async function openVisibleMenu(page: Page, triggerSelector: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const marked = await page.evaluate<boolean>(
      `(() => {
        document.querySelectorAll('[data-e2e-menu-trigger]').forEach(
          candidate => candidate.removeAttribute('data-e2e-menu-trigger')
        );
        const trigger = Array.from(document.querySelectorAll(${JSON.stringify(triggerSelector)}))
          .find(candidate => candidate.getClientRects().length > 0);
        if (!(trigger instanceof HTMLElement)) return false;
        trigger.setAttribute('data-e2e-menu-trigger', 'true');
        return true;
      })()`,
    );
    expect(marked).toBe(true);
    await page.focus('[data-e2e-menu-trigger="true"]');
    await page.press('[data-e2e-menu-trigger="true"]', "ArrowDown");
    try {
      await page.waitForFunction(
        `Array.from(document.querySelectorAll('[role="menu"]')).some(
          candidate => candidate.getClientRects().length > 0
        )`,
        2_000,
      );
      return;
    } catch {
      // Native bridge key delivery can race a toolbar re-render. Re-resolve
      // the visible trigger and retry only while no menu is actually visible.
    }
  }
  await expect(page.locator('[role="menu"]')).toBeVisible();
}

export async function pressVisibleMenuItem(
  page: Page,
  label: string,
  key: "Enter" | "ArrowRight",
): Promise<void> {
  const focused = await page.evaluate<boolean>(
    `(() => {
      document.querySelectorAll('[data-e2e-menu-item]').forEach(
        candidate => candidate.removeAttribute('data-e2e-menu-item')
      );
      const item = Array.from(document.querySelectorAll('[role="menuitem"]')).find(candidate => {
        return candidate.textContent?.trim() === ${JSON.stringify(label)} &&
          candidate.getClientRects().length > 0;
      });
      if (!(item instanceof HTMLElement)) return false;
      item.setAttribute('data-e2e-menu-item', 'true');
      item.focus();
      return document.activeElement === item;
    })()`,
  );
  expect(focused).toBe(true);
  if (key === "ArrowRight") {
    await page.press('[data-e2e-menu-item="true"]', key);
    return;
  }
  await page.evaluate(
    `(() => {
      const item = document.querySelector('[data-e2e-menu-item="true"]');
      if (!(item instanceof HTMLElement)) return false;
      const init = {
        bubbles: true,
        cancelable: true,
        composed: true,
        button: 0,
        buttons: 1,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
      };
      item.dispatchEvent(new PointerEvent("pointerdown", init));
      item.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
      item.click();
      return true;
    })()`,
  );
  await page.waitForFunction(
    `!document.querySelector('[role="menu"][data-state="open"]')`,
    5_000,
  );
}

export async function openZoomMenu(page: Page): Promise<void> {
  const inlineTrigger = '[aria-haspopup="menu"][aria-label^="Zoom "]';
  if (await page.locator(inlineTrigger).isVisible()) {
    await openVisibleMenu(page, inlineTrigger);
  } else {
    await openVisibleMenu(page, '[aria-label="More preview controls"]');
    const label = await page.evaluate<string>(`(() => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find(candidate =>
        candidate.getClientRects().length > 0 && candidate.textContent?.trim().startsWith('Zoom · ')
      );
      return item?.textContent?.trim() ?? '';
    })()`);
    expect(label).toMatch(/^Zoom · \d+%$/);
    await pressVisibleMenuItem(page, label, "ArrowRight");
  }
  await page.waitForFunction(`Array.from(document.querySelectorAll('[role="menuitem"]')).some(
    item => item.getClientRects().length > 0 && item.textContent?.trim() === '100%'
  )`, 5_000);
}

const EXPORT_MENU = 'button[aria-label="Export"]:not([data-tour="project-toolbar"] *)';
const MORE_MENU = '[aria-label="More preview controls"]';
const TOOLBAR_SETTLE_MS = 1_500;

async function appears(tauriPage: TauriPage, selector: string): Promise<boolean> {
  try {
    await tauriPage.waitForFunction(
      `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some(element => element.getClientRects().length > 0)`,
      TOOLBAR_SETTLE_MS,
    );
    return true;
  } catch {
    return false;
  }
}

async function openPreviewMenu(tauriPage: TauriPage, trigger: string) {
  const button = tauriPage.locator(trigger);
  await expect(button).toBeVisible();
  // Radix opens this trigger from keyboard activation consistently across
  // WebKitGTK; the bridge's synthetic pointer click can be discarded.
  await button.focus();
  await button.press("Enter");
  await expect(tauriPage.getByRole("menu")).toBeVisible();
}

async function clickPreviewMenuItem(tauriPage: TauriPage, label: string): Promise<boolean> {
  return tauriPage.evaluate<boolean>(
    `(() => {
      const item = Array.from(document.querySelectorAll('[role^="menuitem"]')).find(candidate =>
        candidate.textContent?.trim() === ${JSON.stringify(label)} && candidate.getClientRects().length > 0
      );
      if (!(item instanceof HTMLElement)) return false;
      item.click();
      return true;
    })()`,
  );
}

export async function closePreviewMenus(tauriPage: TauriPage) {
  for (let open = 0; open < 3; open += 1) {
    if (!(await tauriPage.evaluate<boolean>(`!!document.querySelector('[role="menu"]')`))) return;
    await tauriPage.keyboard.press("Escape");
  }
  await tauriPage.waitForFunction(`!document.querySelector('[role="menu"]')`, 5_000);
}

export async function openExportMenu(tauriPage: TauriPage) {
  if (await tauriPage.locator(EXPORT_MENU).isVisible()) {
    await openPreviewMenu(tauriPage, EXPORT_MENU);
    return;
  }
  await openPreviewMenu(tauriPage, MORE_MENU);
  expect(await clickPreviewMenuItem(tauriPage, "Export")).toBe(true);
  await tauriPage.waitForFunction(`document.querySelectorAll('[role="menu"]').length > 1`, 5_000);
}

export async function activatePreviewControl(
  tauriPage: TauriPage,
  label: string,
) {
  const selector = `[aria-label=${JSON.stringify(label)}]`;
  const direct = tauriPage.locator(selector);
  if ((await direct.isVisible()) || (await appears(tauriPage, selector))) {
    await direct.click();
    return;
  }

  if (await tauriPage.locator(EXPORT_MENU).isVisible()) {
    await openPreviewMenu(tauriPage, EXPORT_MENU);
    if (await clickPreviewMenuItem(tauriPage, label)) return;
    await closePreviewMenus(tauriPage);
  }
  await openPreviewMenu(tauriPage, MORE_MENU);
  if (!(await clickPreviewMenuItem(tauriPage, label))) {
    expect(await clickPreviewMenuItem(tauriPage, "Export"), `no preview control named ${label}`).toBe(true);
    await tauriPage.waitForFunction(`document.querySelectorAll('[role="menu"]').length > 1`, 5_000);
    expect(await clickPreviewMenuItem(tauriPage, label), `no preview control named ${label}`).toBe(true);
  }
  await closePreviewMenus(tauriPage);
}
