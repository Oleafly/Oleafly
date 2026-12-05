import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "../fixtures";
import { type Page } from "../helpers";
import { folderFixtures, openedState, openFolder } from "../open-folder";
import { scriptValue } from "../script-value";

const fixtures = folderFixtures("windows");
const FIRST = `Window One ${fixtures.tag}`;
const SECOND = `Window Two ${fixtures.tag}`;
const THIRD = `Window Three ${fixtures.tag}`;

test.afterAll(() => fixtures.remove());

interface WindowPage extends Page {
  window(label: string): WindowPage;
  listWindows(): Promise<Array<{ label: string; title: string; visible: boolean }>>;
  waitForWindow(predicate: (window: { label: string }) => boolean, options?: { timeout?: number }): Promise<WindowPage>;
}

function article(body: string): string {
  return `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
}

async function projectWindows(page: WindowPage): Promise<string[]> {
  const windows = await page.listWindows();
  return windows
    .map((window) => window.label)
    .filter((label) => label === "main" || /^project-\d+$/.test(label))
    .sort();
}

async function invoke<T>(page: Page, command: string, args: Record<string, unknown> = {}): Promise<T> {
  return page.evaluate<T>(`window.__TAURI_INTERNALS__.invoke(${scriptValue(command)}, ${scriptValue(args)})`);
}

async function waitForBoot(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page
          .evaluate<boolean>(
            `typeof window.__oleaflyE2EImport === "function" || window.__OLEAFLY_E2E_BOOT__ !== true`,
          )
          .catch(() => false),
      { timeout: 60_000 },
    )
    .toBe(true);
}

async function waitForProject(page: Page, name: string): Promise<string> {
  await waitForBoot(page);
  await expect
    .poll(async () => {
      const state = await openedState(page).catch(() => null);
      return state !== null && !state.loading && state.projectName === name;
    }, { timeout: 60_000 })
    .toBe(true);
  const state = await openedState(page);
  return state.projectId ?? "";
}

test("several project windows run side by side without stepping on each other", async ({ tauriPage }) => {
  const page = tauriPage as unknown as WindowPage;
  const first = fixtures.make(FIRST, { "main.tex": article("First window.") });
  const second = fixtures.make(SECOND, { "second-window.tex": article("Second window.") });
  const third = fixtures.make(THIRD, { "main.tex": article("Third window.") });
  const opened = await openFolder(page, first);
  expect(opened.projectName).toBe(FIRST);
  expect(await projectWindows(page)).toEqual(["main"]);
  let other = page;
  let secondId = "";

  await test.step("an outside open while a project shows starts a second window", async () => {
    await page.evaluate(
      `import("/src/lib/tauri.ts").then((tauri) => tauri.debugInjectOpenRequest(${scriptValue(second)}, true)).then(() => true)`,
    );
    other = await page.waitForWindow((window) => window.label === "project-2", { timeout: 30_000 });
    secondId = await waitForProject(other, SECOND);
    expect((await openedState(page)).projectName).toBe(FIRST);
    await expect
      .poll(async () => {
        const titles = Object.fromEntries((await page.listWindows()).map((window) => [window.label, window.title]));
        return [titles.main, titles["project-2"]];
      }, { timeout: 20_000 })
      .toEqual([`${FIRST} - Oleafly`, `${SECOND} - Oleafly`]);
  });

  await test.step("a project that is open in one window is never opened in another", async () => {
    const refused = await other.evaluate<{ granted: boolean; window: string | null }>(
      `window.__TAURI_INTERNALS__.invoke("window_claim_project", { projectId: ${scriptValue(opened.projectId)} })`,
    );
    expect(refused).toEqual({ granted: false, window: "main" });
    await other.evaluate(
      `import("/src/store/files.ts").then(({ useFilesStore }) => useFilesStore.getState().openProject(${scriptValue(opened.projectId)})).then(() => true)`,
    );
    expect((await openedState(other)).projectId).toBe(secondId);
    await page.evaluate(
      `import("/src/lib/tauri.ts").then((tauri) => tauri.debugInjectOpenRequest(${scriptValue(first)}, true)).then(() => true)`,
    );
    await other.evaluate(
      `import("/src/lib/tauri.ts").then((tauri) => tauri.debugInjectOpenRequest(${scriptValue(second)}, true)).then(() => true)`,
    );
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(await projectWindows(page)).toEqual(["main", "project-2"]);
    expect((await openedState(page)).projectId).toBe(opened.projectId);
    expect((await openedState(other)).projectId).toBe(secondId);
    const focused = await invoke<{ window: string; focused: boolean }>(page, "window_open_new", {
      projectId: secondId,
      request: null,
      session: null,
    });
    expect(focused).toEqual({ window: "project-2", focused: true });
    expect(await projectWindows(page)).toEqual(["main", "project-2"]);
  });

  await test.step("each window hears only its own compile log", async () => {
    const spy = `import("/src/lib/window-events.ts").then(({ listenHere }) =>
      listenHere("compile:log", () => {
        window.__e2eHeardLog = (window.__e2eHeardLog ?? 0) + 1;
      }),
    ).then(() => true)`;
    await page.evaluate(spy);
    await other.evaluate(spy);
    const state = await openedState(other);
    const compiled = await other.evaluate<{ ok: boolean }>(
      `window.__TAURI_INTERNALS__.invoke("compile_project", { projectId: ${scriptValue(state.projectId)}, mainDoc: ${scriptValue(state.mainDoc)} })`,
    );
    expect(compiled.ok).toBe(true);
    const heard = (window: Page) => window.evaluate<number>(`window.__e2eHeardLog ?? 0`);
    expect(await heard(other)).toBeGreaterThan(0);
    expect(await heard(page)).toBe(0);
  });

  await test.step("a setting changed in one window applies in the other without a reload", async () => {
    const read = (window: Page) =>
      window.evaluate<boolean>(
        `import("/src/store/settings.ts").then(({ useSettingsStore }) => useSettingsStore.getState().editorLineWrap)`,
      );
    const before = await read(page);
    await page.evaluate(
      `import("/src/store/settings.ts").then(({ useSettingsStore }) => useSettingsStore.getState().setEditorLineWrap(${scriptValue(!before)})).then(() => true)`,
    );
    await expect.poll(() => read(other), { timeout: 10_000 }).toBe(!before);
    await other.evaluate(
      `import("/src/store/settings.ts").then(({ useSettingsStore }) => useSettingsStore.getState().setEditorLineWrap(${scriptValue(before)})).then(() => true)`,
    );
    await expect.poll(() => read(page), { timeout: 10_000 }).toBe(before);
  });

  await test.step("closing a project window saves its edits and leaves the other window open", async () => {
    const edit = " Saved when its window closed.";
    const dirty = await other.evaluate<boolean>(
      `Promise.all([import("/src/store/files.ts"), import("/src/components/editor/cm/controller.ts")]).then(([files, controller]) => {
        const view = controller.getEditorView();
        const source = view.state.doc.toString();
        const anchor = source.indexOf("Second window.") + "Second window.".length;
        view.dispatch({ changes: { from: anchor, insert: ${scriptValue(edit)} }, userEvent: "input.type" });
        return files.useFilesStore.getState().files["second-window.tex"]?.dirty === true;
      })`,
    );
    expect(dirty).toBe(true);
    await other
      .evaluate(`window.__TAURI_INTERNALS__.invoke("plugin:window|close", { label: "project-2" }).then(() => true)`)
      .catch(() => true);
    await expect.poll(() => projectWindows(page), { timeout: 30_000 }).toEqual(["main"]);
    expect(readFileSync(join(second, "second-window.tex"), "utf8")).toContain(`Second window.${edit}`);
    expect((await openedState(page)).projectName).toBe(FIRST);
  });

  await test.step("New Window opens on the Library, and an outside open fills it instead of starting another", async () => {
    const created = await invoke<{ window: string; focused: boolean }>(page, "window_open_new", {
      projectId: null,
      request: null,
      session: null,
    });
    expect(created.focused).toBe(false);
    const library = await page.waitForWindow((window) => window.label === created.window, { timeout: 30_000 });
    await waitForBoot(library);
    await expect
      .poll(
        () =>
          library
            .evaluate<boolean>(`!!document.querySelector('[data-testid="library"][data-projects-loaded="true"]')`)
            .catch(() => false),
        { timeout: 60_000 },
      )
      .toBe(true);
    expect((await openedState(library)).projectId).toBeNull();
    await page.evaluate(
      `import("/src/lib/tauri.ts").then((tauri) => tauri.debugInjectOpenRequest(${scriptValue(third)}, true)).then(() => true)`,
    );
    await waitForProject(library, THIRD);
    expect(await projectWindows(page)).toEqual(["main", created.window].sort());
  });
});
