import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { expect, reloadNativePage, test } from "../fixtures";
import {
  chooseCommandPaletteItem,
  createBlankProject,
  fillCommandPalette,
  openSettings,
  type Page,
  paletteItems,
  pressGlobal,
  setNextImportPaths,
  setNextSavePath,
} from "../helpers";
import { scriptValue } from "../script-value";

const LIBRARY = '[data-testid="library"][data-projects-loaded="true"]';

interface SavedLayout {
  revision: number;
  workspaces: { id: string; name: string }[];
  folders: { id: string; workspace: string; parent: string | null; name: string; color: string }[];
  projects: Record<string, { workspace: string; folder: string | null }>;
}

function dataDir(): string {
  const root = process.env.OLEAFLY_DATA_DIR;
  if (!root) throw new Error("OLEAFLY_DATA_DIR is not set; run specs through scripts/e2e.sh");
  return root;
}

function savedLayout(): SavedLayout | null {
  const file = join(dataDir(), "library-layout.json");
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as SavedLayout) : null;
}

function fingerprint(folder: string): string[] {
  const generated = join(folder, ".oleafly", "build");
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== "build.lock" && !entry.parentPath.startsWith(generated))
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
      return `${path.slice(folder.length)} ${statSync(path).mtimeMs} ${hash}`;
    })
    .sort();
}

function sources(folder: string): string[] {
  return fingerprint(folder)
    .map((line) => line.replace(/ [\d.]+ /, " "))
    .filter((line) => !line.includes(`${sep}.git${sep}`) && !line.startsWith(`${sep}project.json `));
}

function listed(page: Page): Promise<{ id: string; name: string }[]> {
  return page.evaluate(`window.__TAURI_INTERNALS__.invoke("list_projects")`);
}

async function projectNamed(page: Page, name: string): Promise<{ id: string; folder: string }> {
  const project = (await listed(page)).find((entry) => entry.name === name);
  if (!project) throw new Error(`${name} is not in the library`);
  return { id: project.id, folder: join(dataDir(), "projects", project.id) };
}

async function goHome(page: Page): Promise<void> {
  await page.click('[data-toolbar-part="home"][aria-label="Home"]');
  await expect(page.locator(LIBRARY)).toBeVisible({ timeout: 30_000 });
}

function tileNames(page: Page): Promise<string[]> {
  return page.evaluate<string[]>(
    `[...document.querySelectorAll('[data-testid="project-grid"] [data-library-item]')].map((tile) => {
      const button = tile.querySelector('[data-folder-open]') ?? tile.querySelector('button[aria-label^="Open "]');
      return (button?.getAttribute("aria-label") ?? "").replace(/^Open (folder )?/, "");
    })`,
  );
}

async function drag(page: Page, from: string, to: string, lingerMs = 0): Promise<void> {
  await page.evaluate(
    `(async () => {
      const middle = (label) => {
        const element = document.querySelector('[data-testid="project-grid"] button[aria-label=' + JSON.stringify(label) + ']');
        if (!element) throw new Error(label + " is not on the page");
        element.scrollIntoView({ block: "nearest" });
        const box = element.getBoundingClientRect();
        return { element, x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const send = (target, type, at, buttons) => target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, composed: true, button: type === "pointermove" ? -1 : 0, buttons,
        clientX: at.x, clientY: at.y, pointerId: 1, pointerType: "mouse", isPrimary: true,
      }));
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const start = middle(${scriptValue(from)});
      send(start.element, "pointerdown", start, 1);
      for (let step = 1; step <= 6; step += 1) {
        const end = middle(${scriptValue(to)});
        send(window, "pointermove", {
          x: start.x + ((end.x - start.x) * step) / 6,
          y: start.y + ((end.y - start.y) * step) / 6,
        }, 1);
        await wait(20);
      }
      await wait(${lingerMs});
      send(window, "pointerup", middle(${scriptValue(to)}), 0);
      return true;
    })()`,
  );
}

async function searchCommands(page: Page, text: string): Promise<string[]> {
  await pressGlobal(page, "k", { meta: true });
  await fillCommandPalette(page, text);
  return paletteItems(page);
}

async function typeName(page: Page, name: string): Promise<void> {
  const field = 'input[aria-label="Folder name"]';
  await expect(page.locator(field)).toBeVisible({ timeout: 10_000 });
  await page.fill(field, name);
  await page.press(field, "Enter");
}

let scratch = "";
let kept: string[] = [];

test.beforeEach(async ({ tauriPage }) => {
  scratch = mkdtempSync(join(tmpdir(), "oleafly-zip-"));
  kept = (await listed(tauriPage as unknown as Page)).map(({ id }) => id);
});

test.afterEach(async ({ tauriPage }) => {
  const page = tauriPage as unknown as Page;
  rmSync(scratch, { recursive: true, force: true });
  await setNextSavePath(page, null);
  await setNextImportPaths(page, null);
  await page.evaluate(
    `Promise.all([import("/src/store/files.ts"), import("/src/lib/tauri.ts")]).then(async ([{ useFilesStore }, tauri]) => {
      await useFilesStore.getState().closeProject();
      const kept = new Set(${scriptValue(kept)});
      for (const { id } of await tauri.listProjects()) if (!kept.has(id)) await tauri.recycleProject(id);
      const { layout } = await tauri.libraryLayoutLoad();
      const empty = { ...layout, workspaces: [{ id: "main", name: "" }], folders: [], projects: {} };
      await tauri.libraryLayoutSave(layout.revision, empty);
      await useFilesStore.getState().refreshProjects();
      for (const area of [localStorage, sessionStorage]) area.removeItem("oleafly.library.place");
      return true;
    })`,
  );
  expect(savedLayout()?.folders).toEqual([]);
});

test("folders on the home screen group projects without touching their files", async ({ tauriPage }) => {
  test.setTimeout(240_000);
  const page = tauriPage as unknown as Page;
  const tag = Date.now().toString(36);
  const firstName = `Folder First ${tag}`;
  const secondName = `Folder Second ${tag}`;
  const folderName = `Thesis ${tag}`;
  await createBlankProject(page, firstName);
  await goHome(page);
  await createBlankProject(page, secondName);
  await goHome(page);
  const first = await projectNamed(page, firstName);
  const second = await projectNamed(page, secondName);
  const before = [fingerprint(first.folder), fingerprint(second.folder)];
  const untouched = () => expect([fingerprint(first.folder), fingerprint(second.folder)]).toEqual(before);

  await test.step("a project dropped on another project makes a folder with both", async () => {
    await drag(page, `Open ${firstName}`, `Open ${secondName}`, 700);
    await typeName(page, folderName);
    await expect.poll(() => savedLayout()?.folders.map(({ name }) => name), { timeout: 10_000 }).toEqual([folderName]);
    const [folder] = savedLayout()?.folders ?? [];
    expect(savedLayout()?.projects[first.id]?.folder).toBe(folder.id);
    expect(savedLayout()?.projects[second.id]?.folder).toBe(folder.id);
    const names = await tileNames(page);
    expect(names).toContain(folderName);
    expect(names).not.toContain(firstName);
    untouched();
  });

  await test.step("the folder has the size of a project", async () => {
    await page.click(`button[aria-label=${JSON.stringify(`Open folder ${folderName}`)}]`);
    await expect.poll(() => tileNames(page)).toEqual(expect.arrayContaining([firstName, secondName]));
    const sizeOf = (selector: string) =>
      page.evaluate<number[]>(
        `(() => { const tile = document.querySelector(${scriptValue(selector)}); return [tile.offsetWidth, tile.offsetHeight]; })()`,
      );
    const project = await sizeOf('[data-testid="project-grid"] [data-library-item]');
    await page.press("body", "Escape");
    await expect.poll(() => tileNames(page)).toContain(folderName);
    expect(await sizeOf('[data-library-item^="folder:"]')).toEqual(project);
  });

  await test.step("the folder is still there after the app starts again", async () => {
    await reloadNativePage(tauriPage);
    await expect(page.locator(LIBRARY)).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => tileNames(page), { timeout: 20_000 }).toContain(folderName);
    expect(await tileNames(page)).not.toContain(secondName);
  });

  await test.step("Back returns to the folder a project was opened from, and Home goes to the top", async () => {
    await page.click(`button[aria-label=${JSON.stringify(`Open folder ${folderName}`)}]`);
    await expect.poll(() => tileNames(page)).toContain(firstName);
    untouched();
    await page.click(`[data-testid="project-grid"] button[aria-label=${JSON.stringify(`Open ${firstName}`)}]`);
    await expect(page.locator(".cm-content")).toBeVisible({ timeout: 30_000 });
    expect((await searchCommands(page, "workspace")).join()).not.toContain("New workspace");
    await page.press("[cmdk-input]", "Escape");
    await expect(page.locator("[cmdk-input]")).toBeHidden();
    await page.click('[data-toolbar-part="back"]');
    await expect(page.locator(LIBRARY)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => tileNames(page)).toEqual(expect.arrayContaining([firstName, secondName]));
    await page.click(`[data-testid="project-grid"] button[aria-label=${JSON.stringify(`Open ${firstName}`)}]`);
    await expect(page.locator(".cm-content")).toBeVisible({ timeout: 30_000 });
    await goHome(page);
    await expect.poll(() => tileNames(page)).toContain(folderName);
  });

  await test.step("a workspace zip brings back the workspace, its folder and the same files", async () => {
    const zip = join(scratch, "workspace.zip");
    await setNextSavePath(page, zip);
    await page.click('button[aria-label^="Workspace: "]');
    await page.getByText("Export workspace as zip", { exact: true }).click();
    await expect.poll(() => existsSync(zip), { timeout: 30_000 }).toBe(true);
    await setNextImportPaths(page, [zip]);
    await page.press('[data-testid="import-project-button"]', "Enter");
    await page.getByText("Project or workspace (.zip)", { exact: true }).click();
    await expect(page.locator('[data-testid="archive-import-selected"]')).toBeVisible({ timeout: 20_000 });
    await page.click('[data-testid="archive-import-selected"]');
    await expect(page.locator('[data-testid="archive-import-done"]:not([disabled])')).toBeVisible({ timeout: 60_000 });
    await page.click('[data-testid="archive-import-done"]');
    await expect.poll(() => savedLayout()?.workspaces.length, { timeout: 10_000 }).toBe(2);
    const layout = savedLayout();
    const workspace = layout?.workspaces[1];
    const folder = layout?.folders.find((entry) => entry.workspace === workspace?.id);
    expect(workspace?.name).toBe("Default Workspace 2");
    expect(folder?.name).toBe(folderName);
    const copies = Object.keys(layout?.projects ?? {}).filter((id) => layout?.projects[id].folder === folder?.id);
    expect(copies.map((id) => sources(join(dataDir(), "projects", id))).sort()).toEqual(
      [sources(first.folder), sources(second.folder)].sort(),
    );
    await page.evaluate(
      `window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", code: "Digit1", bubbles: true, cancelable: true, ${process.platform === "darwin" ? "metaKey" : "ctrlKey"}: true }))`,
    );
    await expect(page.locator('button[aria-label="Workspace: Default Workspace"]')).toBeVisible({ timeout: 10_000 });
  });

  await test.step("removing the folder keeps its projects", async () => {
    await expect.poll(() => tileNames(page)).toContain(folderName);
    await page.evaluate(
      `(() => {
        const tile = document.querySelector('[data-library-item^="folder:"]');
        const box = tile.getBoundingClientRect();
        tile.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.x + 40, clientY: box.y + 160 }));
        return true;
      })()`,
    );
    await expect(page.getByText("Remove folder", { exact: true })).toBeVisible({ timeout: 10_000 });
    await page.getByText("Remove folder", { exact: true }).click();
    await expect
      .poll(() => savedLayout()?.folders.filter(({ workspace }) => workspace === "main"), { timeout: 10_000 })
      .toEqual([]);
    await expect.poll(() => tileNames(page)).toEqual(expect.arrayContaining([firstName, secondName]));
    expect(existsSync(first.folder)).toBe(true);
    expect(fingerprint(second.folder)).toEqual(before[1]);
  });

  await test.step("Cmd+K makes a folder and opens it by name, and F2 renames it", async () => {
    await searchCommands(page, "new folder");
    await chooseCommandPaletteItem(page, "New folder");
    await typeName(page, `Drafts ${tag}`);
    await expect.poll(() => tileNames(page)).toContain(`Drafts ${tag}`);
    await searchCommands(page, "drafts");
    await chooseCommandPaletteItem(page, `Drafts ${tag}`);
    const heading = page.locator('[data-testid="folder-path"] h2');
    await expect(heading).toHaveText(`Drafts ${tag}`, { timeout: 10_000 });
    await page.press("body", "F2");
    await typeName(page, `Papers ${tag}`);
    await expect(heading).toHaveText(`Papers ${tag}`, { timeout: 10_000 });
    await expect
      .poll(() => savedLayout()?.folders.filter(({ workspace }) => workspace === "main").map(({ name }) => name))
      .toEqual([`Papers ${tag}`]);
    await page.press("body", "Escape");
    await expect.poll(() => tileNames(page)).toEqual(expect.arrayContaining([`Papers ${tag}`, firstName, secondName]));
  });

  await test.step("the folder look has its own settings tab", async () => {
    await openSettings(page, "appearance");
    await page.press('[data-testid="appearance-tab-folders"]', "Enter");
    const names = '[data-testid="settings-folderProjectNames"]';
    await expect(page.locator(names)).toBeVisible({ timeout: 10_000 });
    expect(await page.evaluate<number>(`document.querySelectorAll('[data-folder-frost]').length`)).toBeGreaterThanOrEqual(4);
    await page.press("body", "Escape");
  });
});
