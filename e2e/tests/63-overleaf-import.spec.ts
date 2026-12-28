import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { strToU8, zipSync } from "fflate";
import { test, expect } from "../fixtures";
import {
  openProject,
  setNextImportPaths,
  waitLong,
  type Page,
  chooseProjectKind,
  openNewProject,
} from "../helpers";

function writeZip(name: string, entries: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "oleafly-ovl-"));
  const files: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(entries)) {
    files[path] = strToU8(content);
  }
  const zipPath = join(dir, name);
  writeFileSync(zipPath, zipSync(files));
  return zipPath;
}

function pressWithMousePointer(selectorExpression: string): string {
  return `(() => {
    const element = ${selectorExpression};
    if (!(element instanceof HTMLElement) || element.matches(':disabled')) return false;
    element.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0,
    }));
    element.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true, cancelable: true, button: 0,
    }));
    element.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0,
    }));
    element.dispatchEvent(new MouseEvent('mouseup', {
      bubbles: true, cancelable: true, button: 0,
    }));
    element.dispatchEvent(new MouseEvent('click', {
      bubbles: true, cancelable: true, button: 0,
    }));
    return true;
  })()`;
}

async function chooseExistingProject(page: Page, triggerTestId: string) {
  const opened = await page.evaluate<boolean>(
    pressWithMousePointer(
      `document.querySelector('[data-testid=${JSON.stringify(triggerTestId)}]')`,
    ),
  );
  if (!opened) throw new Error("import trigger unavailable");
  await waitLong(
    page,
    `[...document.querySelectorAll('[role="menuitem"]')].some((element) => element.textContent?.trim() === 'Project or workspace (.zip)')`,
    10_000,
  );
  const selected = await page.evaluate<boolean>(
    pressWithMousePointer(
      `[...document.querySelectorAll('[role="menuitem"]')].find((element) => element.textContent?.trim() === 'Project or workspace (.zip)')`,
    ),
  );
  if (!selected) throw new Error("existing-project import option unavailable");
}

async function importZip(page: Page, zipPath: string, triggerTestId = "import-project-button") {
  await waitLong(
    page,
    `!!document.querySelector('[data-testid="library"][data-projects-loaded="true"]')`,
    30_000,
  );
  await setNextImportPaths(page, [zipPath]);
  await chooseExistingProject(page, triggerTestId);
  await waitLong(
    page,
    `!!document.querySelector('[data-tour="project-editor"] .cm-content')`,
    45_000,
  );
}

async function projectState(page: Page) {
  return page.evaluate<{
    main: string;
    name: string;
    paths: string[];
    engineId: string;
    allowShellEscape: boolean;
  }>(
    `import("/src/store/files.ts").then((m) => {
      const s = m.useFilesStore.getState();
      return {
        main: s.mainDoc,
        name: s.projectName,
        paths: s.tree.filter((f) => !f.is_dir).map((f) => f.path),
        engineId: s.engine.id,
        allowShellEscape: s.engine.allow_shell_escape,
      };
    })`,
  );
}

function rethrowWithCompileState(page: Page) {
  return async (error: unknown): Promise<never> => {
    const state = await page.evaluate<string>(
      `import("/src/store/compile.ts").then(({ useCompileStore }) => {
        const s = useCompileStore.getState();
        return JSON.stringify({
          status: s.status,
          offer: s.offer,
          failureReason: s.failureReason,
          errors: (s.errors ?? []).slice(0, 8),
        });
      })`,
    );
    throw new Error(`${String(error)}\ncompile state: ${state}`);
  };
}

function engineChoiceButtons(page: Page): Promise<string[]> {
  return page.evaluate<string[]>(
    `[...document.querySelectorAll("button")]
      .filter((b) => (b.textContent ?? "").includes("Choose engine"))
      .map((b) => b.getAttribute("data-testid") ?? "")`,
  );
}

test("wrapped Overleaf ZIP unwraps and follows the TeX root magic comment", async ({
  tauriPage,
}) => {
  test.setTimeout(120_000);
  const zipPath = writeZip("wrapped-thesis.zip", {
    "wrapped-thesis/thesis.tex":
      "\\documentclass{report}\n\\input{preamble}\n\\begin{document}\\input{chapters/ch1}\\end{document}\n",
    "wrapped-thesis/preamble.tex": "\\usepackage{amsmath}\n",
    "wrapped-thesis/chapters/ch1.tex":
      "% !TeX root = ../thesis.tex\n\\chapter{One}\nHello.\n",
    "wrapped-thesis/refs.bib": "@book{k, title={T}, author={A}, year={2024}}\n",
  });
  await importZip(tauriPage, zipPath);
  const state = await projectState(tauriPage);
  expect(state.main).toBe("thesis.tex");
  expect(state.name).toBe("Wrapped thesis");
  expect(state.paths).toContain("thesis.tex");
  expect(state.paths).toContain("chapters/ch1.tex");
  expect(state.paths.some((p) => p.startsWith("wrapped-thesis/"))).toBe(false);
});

test("a lone .tex file becomes the compile entry", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  const zipPath = writeZip("single-paper.zip", {
    "paper.tex":
      "\\documentclass{article}\n\\begin{document}Single file.\\end{document}\n",
    "notes.md": "not a tex file\n",
  });
  await importZip(tauriPage, zipPath);
  const state = await projectState(tauriPage);
  expect(state.main).toBe("paper.tex");
});

test("a Tectonic project with an engine gap opens the engine picker on open", async ({
  tauriPage,
}) => {
  test.setTimeout(150_000);
  const zipPath = writeZip("minted-gap.zip", {
    "main.tex":
      "\\documentclass{article}\n\\usepackage{minted}\n\\begin{document}\\begin{minted}{python}\nprint(1)\n\\end{minted}\\end{document}\n",
  });
  await importZip(tauriPage, zipPath);
  await tauriPage.evaluate(
    `import("/src/store/files.ts").then((m) => m.useFilesStore.getState().setEngine("xetex"))`,
  );
  await waitLong(
    tauriPage,
    `import("/src/store/files.ts").then((m) => m.useFilesStore.getState().engine.id === "latex")`,
    15_000,
  );
  await tauriPage.evaluate(
    `import("/src/store/settings.ts").then((m) => m.useSettingsStore.getState().setViewMode("editor"))`,
  );
  await openProject(tauriPage, "Minted gap");
  await waitLong(
    tauriPage,
    `!!document.querySelector('[data-tour="project-editor"] .cm-content')`,
    30_000,
  );
  await waitLong(
    tauriPage,
    `!!document.querySelector('[data-testid="engine-picker-modal"]')`,
    60_000,
  ).catch(rethrowWithCompileState(tauriPage));
  await expect
    .poll(() => engineChoiceButtons(tauriPage), { timeout: 30_000 })
    .toEqual(["toolbar-compile-offer"])
    .catch(rethrowWithCompileState(tauriPage));
  const modalText = await tauriPage.evaluate<string>(
    `document.querySelector('[data-testid="engine-picker-modal"]')?.textContent ?? ""`,
  );
  expect(modalText).toContain("minted");
  expect(modalText).toContain("Keep using Tectonic");
  expect(modalText).toContain("This also lets the project run external commands");
  expect(await tauriPage.evaluate<boolean>(
    `!!document.querySelector('[data-testid="engine-picker-shell-escape"]')`,
  )).toBe(false);
  await tauriPage.click('[data-testid="engine-picker-keep-tectonic"]');
  await waitLong(
    tauriPage,
    `!document.querySelector('[data-testid="engine-picker-modal"]')`,
    10_000,
  );
  const state = await projectState(tauriPage);
  expect(state.engineId).toBe("latex");
  expect(state.allowShellEscape).toBe(false);
});

test("the unified import chooser exposes every supported project source", async ({ tauriPage }) => {
  await waitLong(
    tauriPage,
    `!!document.querySelector('[data-testid="library"][data-projects-loaded="true"]')`,
    30_000,
  );
  const opened = await tauriPage.evaluate<boolean>(
    pressWithMousePointer(
      `document.querySelector('[data-testid="import-project-button"]')`,
    ),
  );
  expect(opened, "import trigger unavailable").toBe(true);
  await waitLong(
    tauriPage,
    `[...document.querySelectorAll('[role="menuitem"]')].some(
      (element) => element.textContent?.trim() === 'Project or workspace (.zip)'
    ) && ['import-git', 'import-kind-word', 'import-kind-markdown', 'import-kind-html', 'import-kind-typst'].every(
      (testId) => document.querySelector(\'[data-testid="\' + testId + '"]\') !== null
    )`,
    10_000,
  );
});

test("the template chooser imports an Overleaf ZIP from its header button", async ({
  tauriPage,
}) => {
  test.setTimeout(120_000);
  const zipPath = writeZip("chooser-import.zip", {
    "main.tex":
      "\\documentclass{article}\n\\begin{document}From the chooser.\\end{document}\n",
  });
  await openNewProject(tauriPage);
  await chooseProjectKind(tauriPage, "import");
  await setNextImportPaths(tauriPage, [zipPath]);
  await tauriPage.click('[data-testid="project-import-project"]');
  await waitLong(
    tauriPage,
    `!!document.querySelector('[data-tour="project-editor"] .cm-content')`,
    45_000,
  );
  const state = await projectState(tauriPage);
  expect(state.main).toBe("main.tex");
  expect(state.name).toBe("Chooser import");
});

test("an archive of two projects lists both and imports each as a project of its own", async ({
  tauriPage,
}) => {
  test.setTimeout(120_000);
  const zipPath = writeZip("two-projects.zip", {
    "coastal-paper/main.tex":
      "\\documentclass{article}\n\\title{Coastal erosion}\n\\begin{document}Coast.\\end{document}\n",
    "course/lesson-1/main.typ": '#set document(title: "First lesson")\nLesson.\n',
    "course/lesson-1/notes/extra.typ": "More.\n",
  });
  await openNewProject(tauriPage);
  await chooseProjectKind(tauriPage, "import");
  await setNextImportPaths(tauriPage, [zipPath]);
  await tauriPage.click('[data-testid="project-import-project"]');
  await expect(tauriPage.locator('[data-testid="archive-import-view"]')).toBeVisible({ timeout: 20_000 });
  await expect(tauriPage.locator('[data-testid="archive-project-coastal-paper"]')).toContainText("Coastal erosion");
  await expect(tauriPage.locator('[data-testid="archive-project-course/lesson-1"]')).toContainText("First lesson");
  await expect(tauriPage.locator('[data-testid="archive-import-selected"]')).toContainText("Import 2 projects");

  await tauriPage.click('[data-testid="archive-import-selected"]');
  await expect(tauriPage.locator('[data-testid="archive-run-summary"]')).toContainText("Imported 2 projects.", {
    timeout: 60_000,
  });
  const names = await tauriPage.evaluate<string[]>(
    `import("/src/store/files.ts").then((m) => m.useFilesStore.getState().projects.map((p) => p.name))`,
  );
  expect(names).toEqual(expect.arrayContaining(["Coastal erosion", "First lesson"]));

  await tauriPage.click('[data-testid="archive-status-course/lesson-1"] button');
  await waitLong(tauriPage, `!!document.querySelector('[data-tour="project-editor"] .cm-content')`, 45_000);
  const state = await projectState(tauriPage);
  expect(state.name).toBe("First lesson");
  expect(state.main).toBe("main.typ");
  expect(state.paths).toContain("notes/extra.typ");
  expect(state.paths.some((path) => path.startsWith("coastal-paper") || path.startsWith("course/"))).toBe(false);
});
