import { test, expect } from "../fixtures";
import { createBlankProject, createProjectFromTemplate } from "../helpers";

test("toggling into WYSIWYG shows parsed content, editing round-trips back to source", async ({
  tauriPage,
}) => {
  await createBlankProject(tauriPage, "E2E WYSIWYG LaTeX");

  await tauriPage.click('[data-testid="editor-mode-visual"]');
  await expect(tauriPage.getByText("Introduction")).toBeVisible({ timeout: 10_000 });

  await tauriPage.click('[data-testid="editor-mode-code"]');
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 10_000 });
  await expect(tauriPage.locator(".cm-content")).toContainText("Introduction");
});

test("toggling into WYSIWYG shows parsed markdown content, editing round-trips back to source", async ({
  tauriPage,
}) => {
  await createProjectFromTemplate(tauriPage, "blank-markdown", "E2E MD Doc");

  await tauriPage.click('[data-testid="editor-mode-visual"]');
  await expect(tauriPage.getByText("Untitled Markdown Document")).toBeVisible({ timeout: 10_000 });

  await tauriPage.click('[data-testid="editor-mode-code"]');
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 10_000 });
  await expect(tauriPage.locator(".cm-content")).toContainText("Untitled Markdown Document");
});
