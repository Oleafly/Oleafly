import { test, expect } from "../fixtures";
import { clickCompile, createProjectFromTemplate, showView } from "../helpers";
import { closePreviewMenus, openExportMenu } from "../preview-menu";

test("image project: tailored UI and a real figure compile", async ({ tauriPage }) => {
  await createProjectFromTemplate(tauriPage, "diagram", "E2E Image");

  await expect(
    tauriPage.locator('[aria-label="Preflight Checks"]'),
  ).toBeHidden();
  await expect(tauriPage.locator('[aria-label="Insert diagram"]')).toBeHidden();

  await showView(tauriPage, "split");
  await clickCompile(tauriPage);
  await expect(tauriPage.locator(".pdf-canvas")).toBeVisible({ timeout: 90_000 });
  await expect(tauriPage.getByTestId("compile-status")).toHaveAttribute("data-severity", "ok");

  await openExportMenu(tauriPage);
  await expect(tauriPage.getByText("Save image to project", { exact: true })).toBeVisible();
  await closePreviewMenus(tauriPage);
});
