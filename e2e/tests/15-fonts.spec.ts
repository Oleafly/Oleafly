import { test, expect } from "../fixtures";
import { openProject, openSettings } from "../helpers";

test("a font component downloads, installs, and removes", async ({ tauriPage }) => {
  // Ignored on purpose on offline runners, because the font pack is downloaded.
  test.skip(process.env.E2E_SKIP_NETWORK === "1", "network-dependent");
  test.setTimeout(300_000);

  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await openSettings(tauriPage, "downloads");

  const download = tauriPage.locator('[data-testid="font-pack-install-ptserif"]');
  const remove = tauriPage.locator('[data-testid="font-pack-remove-ptserif"]');
  await expect(download).toBeVisible();

  await download.click();
  await expect(remove).toBeVisible({ timeout: 240_000 });
  // The row re-renders with Remove before the busy flag clears, and the
  // bridge's click does not wait for actionability like real Playwright.
  await expect(remove).toBeEnabled({ timeout: 20_000 });

  await remove.click();
  await expect(download).toBeVisible({ timeout: 30_000 });

  await tauriPage.click('[aria-label="Close settings"]');
});
