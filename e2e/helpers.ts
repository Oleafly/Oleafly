import { randomUUID } from "node:crypto";
import { expect } from "./fixtures";
import { scriptValue } from "./script-value";
import type { LocatorLike, TauriPage } from "@srsholmes/tauri-playwright";
import type { E2ePdfProbe } from "../src/lib/e2e-probe";

const SHELL_READY_TIMEOUT_MS = 60_000;

export interface Page {
  click(selector: string, opts?: { timeout?: number }): Promise<void>;
  fill(selector: string, text: string): Promise<void>;
  focus(selector: string): Promise<void>;
  press(selector: string, key: string): Promise<void>;
  evaluate<T = unknown>(expression: string): Promise<T>;
  waitForFunction(expression: string, timeout?: number): Promise<unknown>;
  locator(selector: string): LocatorLike & { click(): Promise<void> };
  getByTestId(id: string): LocatorLike & { click(): Promise<void> };
  getByText(
    text: string,
    opts?: { exact?: boolean },
  ): LocatorLike & { click(): Promise<void> };
}

export async function clickCompile(page: Page, timeout = 120_000) {
  await page.waitForFunction(`(() => {
    const button = document.querySelector('[data-testid="compile-button"]');
    if (!(button instanceof HTMLButtonElement) || button.disabled || !button.getClientRects().length) return false;
    button.click();
    return true;
  })()`, timeout);
}

export async function expectDesktopShellAnchored(page: Page) {
  const state = await page.evaluate<{
    scrollTop: number;
    scrollLeft: number;
    scrollRange: number;
    rootTop: number;
    rootLeft: number;
    rootPosition: string;
    bodyPosition: string;
    overflowing: string[];
  }>(
    `(() => {
      const root = document.getElementById("root");
      if (!root) throw new Error("desktop root is unavailable");
      const rect = root.getBoundingClientRect();
      const doc = document.documentElement;
      // Anything sticking out below the viewport is what makes the document
      // scrollable; name it so a failure points at the offender directly.
      const overflowing = [...document.querySelectorAll("body > *")]
        .filter((el) => el.getBoundingClientRect().bottom > doc.clientHeight + 1)
        .map((el) => el.tagName + (el.id ? "#" + el.id : "") + "." + String(el.className || ""));
      return {
        scrollTop: document.scrollingElement?.scrollTop ?? -1,
        scrollLeft: document.scrollingElement?.scrollLeft ?? -1,
        scrollRange: Math.max(0, Math.round(doc.scrollHeight - doc.clientHeight)),
        rootTop: rect.top,
        rootLeft: rect.left,
        rootPosition: getComputedStyle(root).position,
        bodyPosition: getComputedStyle(document.body).position,
        overflowing,
      };
    })()`,
  );
  const { bodyPosition, overflowing, ...anchoredState } = state;
  // scrollRange must be 0. `body { overflow: hidden }` only hides the
  // scrollbar - it still permits programmatic scrolling, so any element that
  // extends past the viewport leaves the whole app scrollable and lets a
  // library (react-joyride's step scroll, a focus reveal) shift the shell.
  expect(anchoredState, `overflowing body children: ${overflowing.join(", ")}`).toEqual({
    scrollTop: 0,
    scrollLeft: 0,
    scrollRange: 0,
    rootTop: 0,
    rootLeft: 0,
    rootPosition: "static",
  });
  // Radix temporarily establishes the body as a containing block while a
  // portalled Select finishes its exit transition. `relative` does not move
  // the shell; fixed/absolute positioning would. Keep the displacement checks
  // exact while accepting both valid, anchored body states.
  expect(["static", "relative"]).toContain(bodyPosition);
}

export function caretLineIncludes(needle: string): string {
  return `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
    const view = getEditorView();
    if (!view) return false;
    return view.state.doc
      .lineAt(view.state.selection.main.head)
      .text.includes(${scriptValue(needle)});
  })`;
}

export const PANEL_SIZE_SCRIPT =
  "((id) => { const size = document.getElementById(id)?.style.flexGrow; return size ? Number(size) : -1; })";

export function panelLayoutStorageKey(groupId: string, panelIds: readonly string[]): string {
  return `react-resizable-panels:${[groupId, ...panelIds].join(":")}`;
}

// The app's own handlers for Cmd+K / Cmd+Shift+F listen on window keydown.
// CodeMirror does not: its keydown listener is bound to .cm-content, so an
// editor binding needs page.press(".cm-content", ...) instead.
export async function openSearchOmnibar(page: Page): Promise<void> {
  await page.evaluate(
    `import("/src/store/settings.ts").then((module) => module.useSettingsStore.getState().setSearchOpen(true))`,
  );
}

export async function pressGlobal(
  page: Page,
  key: string,
  mods: { alt?: boolean; ctrl?: boolean; meta?: boolean; shift?: boolean } = {},
) {
  await page.evaluate(
    `(() => {
      const apple = /Mac|iPhone|iPad/.test(navigator.platform);
      window.dispatchEvent(new KeyboardEvent('keydown', {
        key: ${scriptValue(key)},
        altKey: ${!!mods.alt},
        ctrlKey: ${!!mods.ctrl} || (${!!mods.meta} && !apple),
        metaKey: ${!!mods.meta} && apple,
        shiftKey: ${!!mods.shift},
        bubbles: true,
        cancelable: true,
      }));
    })()`,
  );
}

export async function openGallery(page: Page) {
  const library = page.locator(
    '[data-testid="library"][data-projects-loaded="true"]',
  ) as unknown as LocatorLike;
  await expect(library).toBeVisible({ timeout: SHELL_READY_TIMEOUT_MS });
  const hasWelcome = await page.evaluate<boolean>(
    `!!document.querySelector('[data-testid="create-first-project"]')`,
  );
  await page.click(hasWelcome ? '[data-testid="create-first-project"]' : '[data-testid="new-project"]');
  await chooseProjectKind(page, "template");
  const gallery = page.locator(
    '[data-testid="template-gallery"]',
  ) as unknown as LocatorLike;
  await expect(gallery).toBeVisible({ timeout: SHELL_READY_TIMEOUT_MS });
}

export async function openNewProject(page: Page) {
  const library = page.locator(
    '[data-testid="library"][data-projects-loaded="true"]',
  ) as unknown as LocatorLike;
  await expect(library).toBeVisible({ timeout: SHELL_READY_TIMEOUT_MS });
  const hasWelcome = await page.evaluate<boolean>(
    `!!document.querySelector('[data-testid="create-first-project"]')`,
  );
  await page.click(hasWelcome ? '[data-testid="create-first-project"]' : '[data-testid="new-project"]');
}

export async function chooseProjectKind(
  page: Page,
  kind: "research" | "import" | "template",
) {
  const card = `[data-testid="project-kind-${kind}"]`;
  await page.waitForFunction(`!!document.querySelector(${scriptValue(card)})`, SHELL_READY_TIMEOUT_MS);
  await page.click(card);
}

// Insert through CodeMirror's authoritative state rather than searching its
// virtualized DOM. Off-screen lines are intentionally absent from `.cm-content`
// and a loaded runner can move the target outside the mounted viewport between
// edits. The input annotation preserves the same store sync, autosave, and lint
// behavior as keyboard input without depending on viewport realization.
export async function typeInEditorAfter(
  page: Page,
  anchorText: string,
  text: string,
  occurrence = 1,
) {
  const ok = await page.evaluate<boolean>(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      if (!view) return false;
      const source = view.state.doc.toString();
      let anchor = -1;
      let cursor = 0;
      for (let index = 0; index < ${occurrence}; index++) {
        anchor = source.indexOf(${scriptValue(anchorText)}, cursor);
        if (anchor < 0) return false;
        cursor = anchor + ${scriptValue(anchorText)}.length;
      }
      view.dispatch({
        changes: { from: cursor, insert: ${scriptValue(text)} },
        selection: { anchor: cursor + ${scriptValue(text)}.length },
        scrollIntoView: true,
        userEvent: "input.type",
      });
      view.focus();
      return true;
    })`,
  );
  if (!ok) throw new Error("typeInEditorAfter: anchor " + JSON.stringify(anchorText) + " not found in editor");
}

async function pollCompiledPdf(page: Page, predicate: string, timeoutMs: number, onTimeout: string) {
  await ensureE2ePdfProbe(page);
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  for (;;) {
    await page.evaluate(
      `(() => {
        window.__pdfProbe = null;
        window.__pdfProbeError = null;
        window.__e2ePdfText()
          .then((t) => { window.__pdfProbe = t; })
          .catch((error) => { window.__pdfProbeError = String(error); });
        return true;
      })()`,
    );
    try {
      await waitLong(
        page,
        `typeof window.__pdfProbe === 'string' || typeof window.__pdfProbeError === 'string'`,
        20_000,
      );
    } catch {
    }
    lastError = await page.evaluate<string>(
      `typeof window.__pdfProbeError === 'string' ? window.__pdfProbeError : ''`,
    );
    const ok = await page.evaluate<boolean>(
      `(() => { const t = window.__pdfProbe; return typeof t === 'string' && (${predicate}); })()`,
    );
    if (ok) return;
    if (Date.now() > deadline) {
      throw new Error(lastError ? `${onTimeout}: ${lastError}` : onTimeout);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

async function ensureE2ePdfProbe(page: Page): Promise<void> {
  const installed = await page.evaluate<boolean>(
    `typeof window.__e2ePdfText === "function" &&
      typeof window.__e2ePdfProbe === "function"`,
  );
  if (installed) return;
  await page.evaluate(
    `(import("/src/lib/e2e-probe.ts")
      .then(({ installE2ePdfProbe }) => installE2ePdfProbe()), true)`,
  );
  await waitLong(
    page,
    `typeof window.__e2ePdfText === "function" &&
      typeof window.__e2ePdfProbe === "function"`,
    20_000,
  );
}

export async function getCompiledPdfProbe(
  page: Page,
  timeoutMs = 90_000,
): Promise<E2ePdfProbe> {
  // The compiled PDF lands on disk a beat after the compile status flips on a
  // slow filesystem (Windows CI), so a fresh probe can read ENOENT once or
  // twice before the artifact exists. Retry those reads before failing.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await getCompiledPdfProbeOnce(page, timeoutMs);
    } catch (error) {
      if (!String(error).includes("no compiled PDF")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
  }
  return getCompiledPdfProbeOnce(page, timeoutMs);
}

async function getCompiledPdfProbeOnce(
  page: Page,
  timeoutMs: number,
): Promise<E2ePdfProbe> {
  await ensureE2ePdfProbe(page);
  await page.evaluate(
    `(() => {
      window.__pdfSemanticProbe = null;
      window.__pdfSemanticProbeError = null;
      window.__e2ePdfProbe()
        .then((probe) => { window.__pdfSemanticProbe = probe; })
        .catch((error) => { window.__pdfSemanticProbeError = String(error); });
      return true;
    })()`,
  );
  await waitLong(
    page,
    `(typeof window.__pdfSemanticProbe === "object" &&
      window.__pdfSemanticProbe !== null) ||
      typeof window.__pdfSemanticProbeError === "string"`,
    timeoutMs,
  );
  const error = await page.evaluate<string>(
    `typeof window.__pdfSemanticProbeError === "string"
      ? window.__pdfSemanticProbeError
      : ""`,
  );
  if (error) {
    const logTail = await page
      .evaluate<string>(
        `import("/src/store/compile.ts").then(({ useCompileStore }) =>
          (useCompileStore.getState().log || "")
            .split("\\n")
            .filter((line) =>
              /missing character|undefined|substitut|not found|unavailable|invalid|error|warning|only-cached/i.test(line),
            )
            .slice(-40)
            .join("\\n"),
        )`,
      )
      .catch(() => "unavailable");
    throw new Error(
      `compiled PDF semantic probe failed: ${error}\ncompile log excerpts:\n${logTail}`,
    );
  }
  return page.evaluate<E2ePdfProbe>(`window.__pdfSemanticProbe`);
}

export async function compileAndProbe(
  page: Page,
  timeoutMs = 120_000,
): Promise<E2ePdfProbe> {
  await compileAndWait(page, timeoutMs);
  return getCompiledPdfProbe(page, timeoutMs);
}

type CompileSnapshot = {
  status: string;
  outputRevision: number;
  disabled: boolean;
};

async function compileSnapshot(page: Page): Promise<CompileSnapshot> {
  const absentDeadline = Date.now() + 3_000;
  for (;;) {
    try {
      return await page.evaluate<CompileSnapshot>(
        `(() => {
          const button = document.querySelector('[data-testid="compile-button"]');
          if (!(button instanceof HTMLButtonElement)) {
            throw new Error("compile button is unavailable");
          }
          return {
            status: button.dataset.e2eCompileStatus ?? "",
            outputRevision: Number(button.dataset.e2eCompileRevision ?? "0"),
            disabled: button.disabled,
          };
        })()`,
      );
    } catch (error) {
      if (Date.now() > absentDeadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

export async function waitForCompileIdle(
  page: Page,
  timeoutMs = 120_000,
): Promise<void> {
  const compileButton = page.locator(
    '[data-testid="compile-button"]',
  ) as unknown as LocatorLike;
  const deadline = Date.now() + timeoutMs;
  let quietSince = 0;
  for (;;) {
    await expect(compileButton).toBeEnabled({
      timeout: Math.max(1_000, deadline - Date.now()),
    });
    const state = await compileSnapshot(page);
    if (state.disabled || state.status === "compiling") {
      quietSince = 0;
    } else if (quietSince === 0) {
      quietSince = Date.now();
    } else if (Date.now() - quietSince >= 750) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error("compile button never reached a stable ready state");
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export async function compileAndWait(
  page: Page,
  timeoutMs = 120_000,
): Promise<number> {
  const compileButton = page.locator(
    '[data-testid="compile-button"]',
  ) as unknown as LocatorLike;
  const snapshot = () => compileSnapshot(page);
  const deadline = Date.now() + timeoutMs;
  await waitForCompileIdle(page, timeoutMs);

  const before = await snapshot();
  let attempts = 1;
  let attemptStartedAt = Date.now();
  let observedCompiling = false;
  await page.click('[data-testid="compile-button"]');

  for (;;) {
    const state = await snapshot();
    if (state.status === "compiling") observedCompiling = true;
    if (
      state.status === "success" &&
      state.outputRevision !== before.outputRevision
    ) {
      break;
    }
    if (
      state.status === "error" &&
      (observedCompiling || Date.now() - attemptStartedAt > 2_000)
    ) {
      const diagnostics = await page
        .evaluate<string>(
          `import("/src/store/compile.ts").then(({ useCompileStore }) => {
            const compile = useCompileStore.getState();
            return JSON.stringify({
              failureReason: compile.failureReason,
              errors: compile.errors,
              log: (compile.log || "").slice(-12000),
            }, null, 2);
          })`,
        )
        .catch(() => "compile diagnostics unavailable");
      throw new Error(
        `semantic fixture failed to compile\n${diagnostics}`,
      );
    }
    if (
      state.status !== "compiling" &&
      state.outputRevision === before.outputRevision &&
      Date.now() - attemptStartedAt > 5_000 &&
      attempts < 3
    ) {
      await expect(compileButton).toBeEnabled({ timeout: 60_000 });
      await page.click('[data-testid="compile-button"]');
      attempts++;
      attemptStartedAt = Date.now();
      observedCompiling = false;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `semantic compile timed out: ${JSON.stringify({
          beforeRevision: before.outputRevision,
          status: state.status,
          outputRevision: state.outputRevision,
          disabled: state.disabled,
          attempts,
        })}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return (await snapshot()).outputRevision;
}

export async function expectCompiledPdfContains(page: Page, text: string, timeoutMs = 90_000) {
  await pollCompiledPdf(
    page,
    `t.includes(${scriptValue(text)})`,
    timeoutMs,
    `compiled PDF never contained: ${text}`,
  );
}

export async function expectCompiledPdfAbsent(page: Page, text: string, timeoutMs = 90_000) {
  await pollCompiledPdf(
    page,
    `!t.includes(${scriptValue(text)})`,
    timeoutMs,
    `compiled PDF still contains: ${text}`,
  );
}

export async function expectCompiledPdfEmpty(page: Page, timeoutMs = 90_000) {
  await pollCompiledPdf(page, `t.trim() === ''`, timeoutMs, "compiled PDF text was not empty");
}

export async function createBlankProject(page: Page, name: string) {
  await openGallery(page);
  await page.click('[data-testid="template-card-blank"]');
  await expect(page.locator("#new-project-name")).toBeVisible({ timeout: 20_000 });
  await page.fill("#new-project-name", name);
  await finishProjectCreation(page);
}

export async function createProjectFromTemplate(
  page: Page,
  templateId: string,
  name: string,
) {
  await openGallery(page);
  await page.fill('[data-testid="template-search"]', templateId);
  await page.click(`[data-testid="template-card-${templateId}"]`);
  await expect(page.locator("#new-project-name")).toBeVisible({ timeout: 20_000 });
  await page.fill("#new-project-name", name);
  await finishProjectCreation(page);
}

export async function finishProjectCreation(page: Page) {
  const createButton = page.locator('[data-testid="create-project"]');
  await expect(createButton).toBeEnabled({ timeout: 20_000 });

  // A bridge click can occasionally land during the details step's React
  // commit and be discarded. Observe the actual product states and retry only
  // while the same enabled Create button is still visible. Once creation has
  // started the button becomes disabled, so this cannot submit a second
  // project. Waiting for the editor also covers the native create/open work on
  // a loaded macOS runner instead of treating 20 seconds as a product failure.
  const deadline = Date.now() + 60_000;
  let lastClickAt = 0;
  let lastState: unknown = null;
  for (;;) {
    const state = await page.evaluate<{
      editorVisible: boolean;
      dialogVisible: boolean;
      createEnabled: boolean;
      createVisible: boolean;
      notice: string;
    }>(`(() => {
      const visible = (element) => {
        if (!(element instanceof HTMLElement)) return false;
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.display !== "none"
          && style.visibility !== "hidden"
          && rect.width > 0
          && rect.height > 0;
      };
      // A project can open in source, diagram, or preview-only mode. Wait for
      // its content surface; the workspace shell mounts before the content.
      const editor = document.querySelector('[data-tour="project-editor"] .cm-content')
        ?? document.querySelector('[data-tour="project-editor"] .react-flow')
        ?? document.querySelector('.pdf-canvas');
      const dialog = document.querySelector('[data-testid="template-gallery"]');
      const create = document.querySelector('[data-testid="create-project"]');
      const notice = Array.from(document.querySelectorAll('[role="alert"]'))
        .map((element) => element.textContent?.trim() ?? "")
        .filter(Boolean)
        .join(" | ");
      return {
        editorVisible: visible(editor),
        dialogVisible: visible(dialog),
        createEnabled: create instanceof HTMLButtonElement && !create.disabled,
        createVisible: visible(create),
        notice,
      };
    })()`);
    lastState = state;
    if (state.editorVisible) return;

    if (
      state.dialogVisible &&
      state.createVisible &&
      state.createEnabled &&
      Date.now() - lastClickAt >= 1_500
    ) {
      await page.click('[data-testid="create-project"]');
      lastClickAt = Date.now();
    }

    if (Date.now() > deadline) {
      throw new Error(`project creation never opened the editor: ${JSON.stringify(lastState)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export async function setEditorContent(page: Page, text: string) {
  const ok = await page.evaluate<boolean>(
    `(() => {
      const content = document.querySelector('.cm-content');
      if (!content) return false;
      content.focus();
      const range = document.createRange();
      range.selectNodeContents(content);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return document.execCommand('insertText', false, ${scriptValue(text)});
    })()`,
  );
  if (!ok) throw new Error("setEditorContent: could not replace editor content");
}

export async function editorSource(page: Page): Promise<string> {
  return page.evaluate<string>(
    `import("/src/components/editor/cm/controller.ts").then(
      ({ getEditorView }) => getEditorView()?.state.doc.toString() ?? ""
    )`,
  );
}

export async function replaceEditorSource(page: Page, text: string): Promise<void> {
  const changed = await page.evaluate<boolean>(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      if (!view) return false;
      view.focus();
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: ${scriptValue(text)} },
        selection: { anchor: ${scriptValue(text)}.length },
        userEvent: "input.e2e-fixture",
      });
      return true;
    })`,
  );
  if (!changed) throw new Error("replaceEditorSource: editor is unavailable");
}

export async function selectEditorText(
  page: Page,
  text: string,
  occurrence = 1,
): Promise<void> {
  const selected = await page.evaluate<boolean>(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      if (!view) return false;
      const source = view.state.doc.toString();
      let from = -1;
      let cursor = 0;
      for (let index = 0; index < ${occurrence}; index++) {
        from = source.indexOf(${scriptValue(text)}, cursor);
        if (from < 0) return false;
        cursor = from + ${scriptValue(text)}.length;
      }
      view.dispatch({ selection: { anchor: from, head: from + ${scriptValue(text)}.length } });
      view.focus();
      return true;
    })`,
  );
  if (!selected) {
    throw new Error(
      `selectEditorText: ${JSON.stringify(text)} occurrence ${occurrence} not found`,
    );
  }
}

export async function setEditorCaretAfter(
  page: Page,
  text: string,
  occurrence = 1,
): Promise<void> {
  await selectEditorText(page, text, occurrence);
  const placed = await page.evaluate<boolean>(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      if (!view) return false;
      const head = view.state.selection.main.to;
      view.dispatch({ selection: { anchor: head } });
      view.focus();
      return true;
    })`,
  );
  if (!placed) throw new Error("setEditorCaretAfter: editor is unavailable");
}

export async function replaceEditorSelection(page: Page, text: string): Promise<void> {
  const changed = await page.evaluate<boolean>(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      if (!view) return false;
      const selection = view.state.selection.main;
      view.dispatch({
        changes: { from: selection.from, to: selection.to, insert: ${scriptValue(text)} },
        selection: { anchor: selection.from + ${scriptValue(text)}.length },
        userEvent: "input",
      });
      view.focus();
      return true;
    })`,
  );
  if (!changed) throw new Error("replaceEditorSelection: editor is unavailable");
}

export async function replaceEditorLiteral(
  page: Page,
  before: string,
  after: string,
  occurrence = 1,
): Promise<void> {
  await selectEditorText(page, before, occurrence);
  await replaceEditorSelection(page, after);
}

export async function writeProjectBinary(
  page: Page,
  path: string,
  base64: string,
): Promise<void> {
  const written = await page.evaluate<boolean>(
    `import("/src/lib/tauri.ts").then(async ({ writeProjectBytes }) => {
      const projectId =
        document.querySelector('[data-e2e-project-id]')?.dataset.e2eProjectId;
      if (!projectId) return false;
      await writeProjectBytes(projectId, ${scriptValue(path)}, ${scriptValue(base64)});
      return true;
    })`,
  );
  if (!written) throw new Error(`writeProjectBinary: no active project for ${path}`);
}

export async function readProjectText(page: Page, path: string): Promise<string> {
  return page.evaluate<string>(
    `import("/src/lib/tauri.ts").then(({ readFileContent }) => {
      const projectId =
        document.querySelector('[data-e2e-project-id]')?.dataset.e2eProjectId;
      if (!projectId) throw new Error("no active project");
      return readFileContent(projectId, ${scriptValue(path)});
    })`,
  );
}

export async function writeProjectText(
  page: Page,
  path: string,
  content: string,
): Promise<void> {
  const written = await page.evaluate<boolean>(
    `Promise.all([
      import("/src/lib/tauri.ts"),
      import("/src/store/files.ts"),
    ]).then(async ([tauri, files]) => {
      const projectId =
        document.querySelector('[data-e2e-project-id]')?.dataset.e2eProjectId;
      if (!projectId) return false;
      await tauri.writeFileContent(
        projectId,
        ${scriptValue(path)},
        ${scriptValue(content)},
      );
      await files.useFilesStore.getState().refreshTree();
      return true;
    })`,
  );
  if (!written) throw new Error(`writeProjectText: no active project for ${path}`);
}

export async function readProjectBase64(page: Page, path: string): Promise<string> {
  return page.evaluate<string>(
    `import("/src/lib/tauri.ts").then(async ({ readProjectBytes }) => {
      const projectId =
        document.querySelector('[data-e2e-project-id]')?.dataset.e2eProjectId;
      if (!projectId) throw new Error("no active project");
      const result = await readProjectBytes(projectId, ${scriptValue(path)});
      const bytes = new Uint8Array(result);
      let binary = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      return btoa(binary);
    })`,
  );
}

export async function readCompiledPdfBase64(page: Page): Promise<string> {
  return page.evaluate<string>(
    `import("/src/lib/tauri.ts").then(async ({ readCompiledPdf }) => {
      const projectId =
        document.querySelector('[data-e2e-project-id]')?.dataset.e2eProjectId;
      if (!projectId) throw new Error("no active project");
      const result = await readCompiledPdf(projectId);
      const bytes = new Uint8Array(result);
      let binary = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      return btoa(binary);
    })`,
  );
}

export async function listProjectEntries(
  page: Page,
): Promise<Array<{ path: string; is_dir: boolean }>> {
  return page.evaluate<Array<{ path: string; is_dir: boolean }>>(
    `import("/src/lib/tauri.ts").then(({ listFiles }) => {
      const projectId =
        document.querySelector('[data-e2e-project-id]')?.dataset.e2eProjectId;
      if (!projectId) throw new Error("no active project");
      return listFiles(projectId);
    })`,
  );
}

export async function setNextImportPaths(
  page: Page,
  paths: string[] | null,
): Promise<void> {
  const available = await page.evaluate<boolean>(
    `(() => {
      if (typeof window.__e2eSetNextImportPaths !== "function") return false;
      window.__e2eSetNextImportPaths(${scriptValue(paths)});
      return true;
    })()`,
  );
  if (!available) throw new Error("DEV import-dialog adapter is unavailable");
}

export async function setNextSavePath(
  page: Page,
  path: string | null,
): Promise<void> {
  const available = await page.evaluate<boolean>(
    `(() => {
      if (typeof window.__e2eSetNextSavePath !== "function") return false;
      window.__e2eSetNextSavePath(${scriptValue(path)});
      return true;
    })()`,
  );
  if (!available) throw new Error("DEV save-dialog adapter is unavailable");
}

export async function grantPickedPaths(page: Page, paths: string[]): Promise<void> {
  await page.evaluate(
    `import("/src/lib/tauri.ts").then((tauri) => tauri.grantTestOpenPaths(${scriptValue(paths)})).then(() => true)`,
  );
}

export type DocumentView = "editor" | "split" | "pdf";

type DocumentPane = "editor" | "pdf";

const VIEW_PANES: Readonly<Record<DocumentView, Readonly<Record<DocumentPane, boolean>>>> = {
  editor: { editor: true, pdf: false },
  split: { editor: true, pdf: true },
  pdf: { editor: false, pdf: true },
};

export function paneToggle(pane: DocumentPane): string {
  return `[data-testid="toolbar-views"] button[data-pane="${pane}"]`;
}

function panePressed(pane: DocumentPane): string {
  return `document.querySelector('${paneToggle(pane)}')?.getAttribute("aria-pressed") === "true"`;
}

export async function expectView(page: Page, view: DocumentView, timeout = 10_000): Promise<void> {
  const wanted = VIEW_PANES[view];
  await expect
    .poll(() => page.evaluate<string>(`[${panePressed("editor")}, ${panePressed("pdf")}].join()`), { timeout })
    .toBe(`${wanted.editor},${wanted.pdf}`);
}

export async function showView(page: Page, view: DocumentView): Promise<void> {
  const wanted = VIEW_PANES[view];
  const order: readonly DocumentPane[] = wanted.editor ? ["editor", "pdf"] : ["pdf", "editor"];
  for (const pane of order) {
    if ((await page.evaluate<boolean>(panePressed(pane))) === wanted[pane]) continue;
    await page.click(paneToggle(pane));
    await expect.poll(() => page.evaluate<boolean>(panePressed(pane))).toBe(wanted[pane]);
  }
  await expectView(page, view);
}

export async function showCompileLogs(page: Page) {
  const logs = '[data-testid="preview-mode-logs"]';
  const shown = await page.evaluate<boolean>(
    `document.querySelector(${scriptValue(logs)})?.getAttribute("aria-checked") === "true"`,
  );
  if (!shown) await page.click(logs);
  await expect(page.locator(logs)).toHaveAttribute("aria-checked", "true");
}

export async function openAssistant(page: Page) {
  const openExpr = `document.querySelector('[data-testid="rail-assistant-toggle"]')?.getAttribute('aria-pressed') === 'true'`;
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await page.evaluate<boolean>(openExpr)) return;
    await page.evaluate(
      `(() => { const b = document.querySelector('[data-testid="rail-assistant-toggle"]'); if (b) b.click(); return true; })()`,
    );
    try {
      await page.waitForFunction(openExpr, 2_000);
      return;
    } catch {
    }
  }
  throw new Error("openAssistant: the assistant panel never opened");
}

export async function closeAssistant(page: Page) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const open = await page.evaluate<boolean>(
      `document.querySelector('[data-testid="rail-assistant-toggle"]')?.getAttribute("aria-pressed") === "true"`,
    );
    if (!open) return;
    await page.evaluate(
      `(() => {
        const button = document.querySelector('[data-testid="rail-assistant-toggle"]');
        if (button instanceof HTMLElement) button.click();
        return true;
      })()`,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error("closeAssistant: the assistant panel never closed");
}

export async function openRailTab(page: Page, ariaLabel: string) {
  if (ariaLabel === "Research Assistant") return openAssistant(page);
  const sel = scriptValue(`[aria-label=${JSON.stringify(ariaLabel)}]`);
  const activeExpr = `(() => {
    const b = document.querySelector(${sel});
    return !!b && b.getAttribute('aria-current') === 'page';
  })()`;
  for (let attempt = 0; attempt < 12; attempt++) {
    if (await page.evaluate<boolean>(activeExpr)) return;
    await page.evaluate(`(() => {
      const b = document.querySelector(${sel});
      if (b) { b.click(); return true; }
      const show = document.querySelector('[aria-label^="Show sidebar"]');
      if (show) { show.click(); return true; }
      return false;
    })()`);
    try {
      await page.waitForFunction(activeExpr, 2_000);
      return;
    } catch {
    }
  }
  throw new Error(`openRailTab: ${ariaLabel} never became the active tab`);
}

export async function shellStateSnapshot(page: Page): Promise<string> {
  return page.evaluate<string>(`(() => {
    const library = document.querySelector('[data-testid="library"]');
    const workspace = document.querySelector('[data-tour="project-editor"]');
    const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]');
    const buttons = Array.from(document.querySelectorAll("button[aria-label]"))
      .map((b) => b.getAttribute("aria-label"))
      .slice(0, 12);
    return JSON.stringify({
      url: location.href,
      readyState: document.readyState,
      library: library
        ? { projectsLoaded: library.getAttribute("data-projects-loaded"), text: library.innerText.slice(0, 300) }
        : null,
      workspacePresent: !!workspace,
      dialog: dialog ? dialog.innerText.slice(0, 200) : null,
      bodyText: document.body.innerText.slice(0, 400),
      buttons,
    });
  })()`);
}

export async function revealLibraryProject(page: Page, name: string): Promise<boolean> {
  const selector = `[data-testid="library"] button[aria-label=${JSON.stringify(`Open ${name}`)}]`;
  return page.evaluate<boolean>(`(async () => {
    const selector = ${JSON.stringify(selector)};
    const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
    const found = () => document.querySelector(selector);
    if (found()) return true;
    const list = document.querySelector('[data-testid="library"] [data-testid="project-grid"], [data-testid="library"] [data-testid="project-list"]');
    let scroller = list ? list.parentElement : null;
    while (scroller && scroller !== document.body) {
      const overflow = getComputedStyle(scroller).overflowY;
      if ((overflow === "auto" || overflow === "scroll") && scroller.scrollHeight > scroller.clientHeight) break;
      scroller = scroller.parentElement;
    }
    if (!scroller || scroller === document.body) return false;
    scroller.scrollTop = 0;
    await settle();
    for (let step = 0; step < 400; step++) {
      const button = found();
      if (button) {
        button.scrollIntoView({ block: "center" });
        await settle();
        return true;
      }
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1) return false;
      scroller.scrollTop += Math.max(40, Math.floor(scroller.clientHeight * 0.75));
      await settle();
    }
    return !!found();
  })()`);
}

export async function libraryCardNames(page: Page): Promise<string[]> {
  return page.evaluate<string[]>(`(async () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
    const names = new Set();
    const collect = () => {
      for (const button of document.querySelectorAll('[data-testid="project-grid"] button[aria-label^="Open "], [data-testid="project-list"] button[aria-label^="Open "]')) {
        names.add(button.getAttribute("aria-label").slice(5));
      }
    };
    const list = document.querySelector('[data-testid="library"] [data-testid="project-grid"], [data-testid="library"] [data-testid="project-list"]');
    let scroller = list ? list.parentElement : null;
    while (scroller && scroller !== document.body) {
      const overflow = getComputedStyle(scroller).overflowY;
      if ((overflow === "auto" || overflow === "scroll") && scroller.scrollHeight > scroller.clientHeight) break;
      scroller = scroller.parentElement;
    }
    if (!scroller || scroller === document.body) {
      collect();
      return [...names];
    }
    const start = scroller.scrollTop;
    scroller.scrollTop = 0;
    await settle();
    for (let step = 0; step < 400; step++) {
      collect();
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1) break;
      scroller.scrollTop += Math.max(40, Math.floor(scroller.clientHeight * 0.75));
      await settle();
    }
    collect();
    scroller.scrollTop = start;
    await settle();
    return [...names];
  })()`);
}

export async function openProject(page: Page & { getByText(t: string): { click(): Promise<void> } }, name: string) {
  const libraryVisible = await page.evaluate<boolean>(
    `!!document.querySelector('[data-testid="library"]')`,
  );
  if (!libraryVisible) {
    const hasBack = await page.evaluate<boolean>(
      `!!document.querySelector('[data-toolbar-part="home"][aria-label="Home"]')`,
    );
    if (hasBack) await page.click('[data-toolbar-part="home"][aria-label="Home"]');
  }
  const library = page.locator(
    '[data-testid="library"][data-projects-loaded="true"]',
  ) as unknown as LocatorLike;
  try {
    await expect(library).toBeVisible({ timeout: SHELL_READY_TIMEOUT_MS });
  } catch (error) {
    throw new Error(`library never became ready: ${await shellStateSnapshot(page)}`, {
      cause: error,
    });
  }
  await revealLibraryProject(page, name);
  try {
    await page.click(`button[aria-label=${JSON.stringify(`Open ${name}`)}]`);
  } catch (error) {
    const snapshot = await page.evaluate<string>(`(async () => {
      const labels = Array.from(document.querySelectorAll('[data-testid="library"] button[aria-label]'))
        .map((el) => el.getAttribute("aria-label"))
        .filter((label) => label && /^Open /.test(label));
      let stored = "unavailable";
      try {
        const files = await import("/src/store/files.ts");
        const state = files.useFilesStore.getState();
        stored = JSON.stringify({
          loaded: state.projectsLoaded,
          loading: state.loading,
          projectId: state.projectId,
          names: state.projects.map((project) => [project.name, project.recovery_pending ?? false]),
        });
      } catch {}
      return JSON.stringify({ labels, stored });
    })()`).catch(() => "snapshot unavailable");
    throw new Error(`${String(error)}; library snapshot ${snapshot}`);
  }
  const workspace = page.locator(
    "[data-e2e-project-id]",
  ) as unknown as LocatorLike;
  await expect(workspace).toBeVisible({ timeout: SHELL_READY_TIMEOUT_MS });
}

function projectTerminalsScript(name: string, stop: boolean): string {
  return `import("/src/store/files.ts").then(async ({ useFilesStore }) => {
    const state = useFilesStore.getState();
    const project = state.projectsLoaded ? state.projects.find((entry) => entry.name === ${scriptValue(name)}) : null;
    if (!project) return -1;
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const sessions = await invoke("term_list", { projectId: project.id });
    if (${stop}) await Promise.all(sessions.map((session) => invoke("term_kill", { projectId: project.id, id: session.id })));
    return sessions.length;
  })`;
}

export function projectTerminalCount(page: Page, name: string): Promise<number> {
  return page.evaluate<number>(projectTerminalsScript(name, false));
}

export async function stopProjectTerminals(page: Page, name: string): Promise<void> {
  await expect
    .poll(() => page.evaluate<number>(projectTerminalsScript(name, true)), { timeout: SHELL_READY_TIMEOUT_MS })
    .toBeGreaterThanOrEqual(0);
}

export async function openTerminalDock(page: Page): Promise<void> {
  await page.evaluate(`(() => {
    window.__e2eTerminalEvents = [];
    return true;
  })()`);
  await stopProjectTerminals(page, "E2E Doc");
  await openProject(page, "E2E Doc");
  await expect(page.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await page.click('[data-testid="rail-terminal-toggle"]');
  await expect(page.locator('[data-testid="dock-terminal"]')).toBeVisible();
  await expect(page.locator('[data-testid="dock-terminal-tab"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="dock-terminal-tab"][data-session-index="1"]')).toHaveAttribute(
    "data-active",
    "true",
  );
}

export async function waitEditorShowsFile(page: Page, path: string, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ready = await page.evaluate<boolean>(
      `Promise.all([
        import("/src/store/files.ts"),
        import("/src/components/editor/cm/controller.ts"),
      ]).then(([files, cm]) => {
        const state = files.useFilesStore.getState();
        if (state.activePath !== ${scriptValue(path)}) return false;
        const view = cm.getEditorView();
        if (!view) return false;
        return view.state.doc.toString() === (state.files[${scriptValue(path)}]?.content ?? "");
      })`,
    );
    if (ready) return;
    if (Date.now() > deadline) throw new Error(`editor never showed ${path}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

export async function typeAtCaret(page: Page, text: string) {
  for (const character of text) {
    const ok = await page.evaluate<boolean>(
      `(() => {
        const content = document.querySelector('.cm-content');
        if (!content) return false;
        content.focus();
        return document.execCommand('insertText', false, ${scriptValue(character)});
      })()`,
    );
    if (!ok) throw new Error(`typeAtCaret: editor rejected ${character}`);
  }
}

export async function typeInEditorAtStart(page: Page, text: string) {
  const inserted = await page.evaluate<boolean>(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      if (!view) return false;
      view.focus();
      view.dispatch({
        changes: { from: 0, insert: ${scriptValue(text)} },
        selection: { anchor: ${scriptValue(text)}.length },
      });
      return true;
    })`,
  );
  if (!inserted) throw new Error("typeInEditorAtStart: editor input was rejected");
}

export const COLLAB_PANE = '[data-testid="collab-pane"]';

export async function openCollabPane(page: Page) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const state = await page.evaluate<string>(`(() => {
      const tab = document.querySelector('[data-tour="rail-collab"]');
      if (!tab) {
        const show = document.querySelector('[aria-label^="Show sidebar"]');
        if (show) { show.click(); return "revealing"; }
        return "missing";
      }
      if (tab.getAttribute("aria-current") === "page" && document.querySelector(${scriptValue(COLLAB_PANE)})) return "open";
      if (tab.getAttribute("aria-current") !== "page") tab.click();
      return "opening";
    })()`);
    if (state === "open") return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("the Live collaboration pane never opened");
}

export async function clickButton(
  page: Page,
  scope: string,
  text: string,
  timeoutMs = 20_000,
  { containing = null, press = "click" }: { containing?: string | null; press?: "click" | "enter" } = {},
) {
  await waitLong(
    page,
    `(() => {
      const scopes = [...document.querySelectorAll(${scriptValue(scope)})].filter(
        (node) => ${scriptValue(containing)} === null || node.textContent.includes(${scriptValue(containing)}),
      );
      const label = (entry) => {
        const copy = entry.cloneNode(true);
        for (const key of copy.querySelectorAll("kbd")) key.remove();
        return copy.textContent.trim();
      };
      const button = scopes.flatMap((node) => [...node.querySelectorAll("button, [role=menuitem]")])
        .reverse()
        .find(
          (entry) =>
            (label(entry) === ${scriptValue(text)} || entry.getAttribute("aria-label") === ${scriptValue(text)}) &&
            !entry.disabled &&
            entry.getAttribute("aria-disabled") !== "true",
        );
      if (!button) return false;
      if (${scriptValue(press)} === "enter") {
        button.focus();
        button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      } else {
        button.click();
      }
      return true;
    })()`,
    timeoutMs,
  );
}

export async function waitForText(page: Page, selector: string, needles: string[], timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const texts = await page.evaluate<string[]>(
      `[...document.querySelectorAll(${scriptValue(selector)})].map((node) => node.innerText ?? "")`,
    );
    if (texts.some((text) => needles.every((needle) => text.includes(needle)))) return;
    if (Date.now() > deadline) {
      throw new Error(`${selector} never showed ${JSON.stringify(needles)}; it shows ${JSON.stringify(texts.join("\n").slice(0, 800))}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

export async function waitLong(page: Page, expression: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ok = await page.evaluate<boolean>(
      `Promise.resolve(${expression}).then((value) => !!value)`,
    );
    if (ok) return;
    if (Date.now() > deadline) throw new Error(`waitLong timeout: ${expression}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export async function evaluateLong<T>(page: Page, expression: string, timeoutMs: number): Promise<T> {
  const slot = scriptValue(`__oleaflyE2eEval_${randomUUID()}`);
  try {
    await page.evaluate(`(() => {
      const state = { done: false };
      window[${slot}] = state;
      Promise.resolve().then(() => (${expression})).then(
        value => Object.assign(state, { done: true, ok: true, value }),
        error => Object.assign(state, { done: true, ok: false, error: String(error) }),
      );
      return true;
    })()`);
    await waitLong(page, `window[${slot}]?.done`, timeoutMs);
    const result = await page.evaluate<{ ok: boolean; value: T; error?: string }>(`window[${slot}]`);
    if (!result.ok) throw new Error(result.error ?? "Renderer evaluation failed");
    return result.value;
  } finally {
    await page.evaluate(`delete window[${slot}]`);
  }
}

// CodeMirror virtualizes the document, so `.cm-content` textContent only holds
// the rendered viewport. Read the full doc through the editor controller (the
// dev-server module import trick spec 24 established).
export async function waitEditorContains(page: Page, needle: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await page.evaluate(
      `(import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
        window.__docText = getEditorView()?.state.doc.toString() ?? "";
      }), true)`,
    );
    await new Promise((r) => setTimeout(r, 500));
    const ok = await page.evaluate<boolean>(
      `(window.__docText ?? "").includes(${scriptValue(needle)})`,
    );
    if (ok) return;
    if (Date.now() > deadline) {
      const doc = await page
        .evaluate<string>(`(window.__docText ?? "").slice(0, 600)`)
        .catch(() => "unavailable");
      throw new Error(
        `editor never contained: ${needle}; document head:\n${doc}`,
      );
    }
  }
}

export async function newChat(page: Page) {
  await page.evaluate(
    `(() => {
      const add = document.querySelector('[data-testid="agent-tab-new"]');
      if (add instanceof HTMLElement) add.click();
      return 1;
    })()`,
  );
  await closeOtherAgentTabs(page);
}

export async function closeOtherAgentTabs(page: Page) {
  await retryUntilDone(
    page,
    `(() => {
      const stop = [...document.querySelectorAll('[role="alertdialog"] button')].find((button) => button.textContent.trim() === "Stop and close");
      if (stop) { stop.click(); return "stopping"; }
      const other = document.querySelector('[data-testid="agent-tab"][aria-selected="false"]');
      if (!other) return "done";
      const close = other.parentElement?.querySelector('[data-testid="agent-tab-close"]');
      if (close instanceof HTMLElement) close.click();
      return "closing";
    })()`,
    "closing the other agent tabs",
  );
}

const SHOWN_ASSISTANT = '[data-testid="research-assistant"]';
const MODEL_PICKER = `${SHOWN_ASSISTANT} [data-testid="assistant-model-picker"]`;
const MODEL_POPUP = '[data-testid="assistant-model-popup"]';
const ASSISTANT_ACTIONS = '[data-testid="agent-tabs-bar"] [data-testid="assistant-header-actions"]';

async function retryUntilDone(page: Page, expression: string, what: string, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await page.evaluate<string>(expression);
    if (state === "done") return;
    if (Date.now() > deadline) throw new Error(`${what} never finished (${state})`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

export async function clickAssistantMenuItem(page: Page, label: string) {
  await retryUntilDone(
    page,
    `(() => {
      const item = Array.from(document.querySelectorAll('[role="menu"][data-state="open"] [role="menuitem"]'))
        .find((entry) => entry.getBoundingClientRect().width > 0 && entry.textContent.trim().startsWith(${scriptValue(label)}));
      if (item) { item.click(); return "done"; }
      const actions = document.querySelector(${scriptValue(ASSISTANT_ACTIONS)});
      if (!actions) return "no-actions";
      const button = Array.from(actions.querySelectorAll("button[aria-label]"))
        .find((entry) => (entry.getAttribute("aria-label") ?? "").startsWith(${scriptValue(label)}));
      if (button instanceof HTMLElement) { button.click(); return "done"; }
      const more = actions.querySelector('button[aria-label="More actions"]');
      if (!(more instanceof HTMLElement)) return "no-more-button";
      if (more.getAttribute("aria-expanded") !== "true") more.click();
      return "opening";
    })()`,
    `the assistant's ${label} action`,
  );
}

export async function shownPreview(page: TauriPage): Promise<TauriPage> {
  const preview = await page.waitForWindow((window) => window.label === "preview" && window.visible, { timeout: 20_000 });
  await expect
    .poll(() => preview.evaluate<boolean>(`location.search.includes("view=preview") && document.readyState === "complete"`).catch(() => false), {
      timeout: 90_000,
    })
    .toBe(true);
  return preview;
}

export async function openChatUsage(page: Page) {
  await clickAssistantMenuItem(page, "Usage report");
  await waitLong(page, `!!document.querySelector('[data-testid="usage-this-chat"]')`, 20_000);
  await clickTabByText(page, '[role="dialog"]', "Current chat");
}

export async function closeChatUsage(page: Page) {
  await page.press("body", "Escape");
  await waitLong(page, `!document.querySelector('[data-testid="usage-this-chat"]')`, 10_000);
}

export async function openModelPicker(page: Page) {
  await retryUntilDone(
    page,
    `(() => {
      if (document.querySelector(${scriptValue(MODEL_POPUP)})) return "done";
      const trigger = document.querySelector(${scriptValue(MODEL_PICKER)});
      if (!(trigger instanceof HTMLElement)) return "no-trigger";
      if (trigger.getAttribute("aria-expanded") !== "true") trigger.click();
      return "opening";
    })()`,
    "the model picker",
    20_000,
  );
}

export async function closeModelPicker(page: Page) {
  await retryUntilDone(
    page,
    `(() => {
      const trigger = document.querySelector(${scriptValue(MODEL_PICKER)});
      if (!(trigger instanceof HTMLElement) || trigger.getAttribute("aria-expanded") !== "true") return "done";
      trigger.click();
      return "closing";
    })()`,
    "closing the model picker",
  );
}

export async function setComposerToggle(page: Page, testId: string, on: boolean) {
  const control = `${SHOWN_ASSISTANT} [data-testid="ai-composer-controls"] [data-testid="${testId}"]`;
  const state = `document.querySelector(${scriptValue(control)})?.getAttribute("aria-pressed") ?? "missing"`;
  await waitLong(page, `${state} !== "missing"`, 15_000);
  if ((await page.evaluate<string>(state)) !== String(on)) {
    await page.evaluate(`(() => { document.querySelector(${scriptValue(control)}).click(); return true; })()`);
    await waitLong(page, `${state} === ${scriptValue(String(on))}`, 10_000);
  }
}

const FOLLOW_UP_CHIP = `${SHOWN_ASSISTANT} [data-testid="agent-follow-up-chip"]`;

function followUpChip(text: string, status = ""): string {
  return `[...document.querySelectorAll(${scriptValue(FOLLOW_UP_CHIP)})].some((chip) => chip.textContent?.includes(${scriptValue(text)}) && chip.textContent?.includes(${scriptValue(status)}))`;
}

export async function expectFollowUp(page: Page, text: string, status: string, timeoutMs: number) {
  await waitLong(page, followUpChip(text, status), timeoutMs);
}

export async function expectNoFollowUp(page: Page, text: string, timeoutMs: number) {
  await waitLong(page, `!(${followUpChip(text)})`, timeoutMs);
}

export async function clickFollowUpAction(page: Page, text: string, testId: string, timeoutMs = 20_000) {
  await waitLong(
    page,
    `(() => {
      const chip = [...document.querySelectorAll(${scriptValue(FOLLOW_UP_CHIP)})]
        .find((element) => element.textContent?.includes(${scriptValue(text)}));
      const button = chip?.querySelector(${scriptValue(`[data-testid="${testId}"]`)});
      if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
      button.click();
      return true;
    })()`,
    timeoutMs,
  );
}

export const AGENT_STATUS = '[data-testid="agent-status-pill"]';

export async function clickStatusButton(page: Page, label: string) {
  await page.waitForFunction(
    `(() => {
      const button = [...document.querySelectorAll(${scriptValue(`${AGENT_STATUS} button`)})]
        .find((candidate) => candidate.textContent.trim() === ${scriptValue(label)} && !candidate.disabled);
      button?.click();
      return !!button;
    })()`,
    10_000,
  );
}

export async function openWorkFolds(page: Page) {
  await page.evaluate(`(() => {
    for (const fold of document.querySelectorAll('${SHOWN_ASSISTANT} [data-testid="worked-steps-toggle"][aria-expanded="false"]')) fold.click();
    return true;
  })()`);
}

// The plugin's fill() uses the HTMLInputElement value setter and throws on
// textareas; use the textarea prototype setter + an input event so React
// controlled state updates.
export async function fillTextarea(page: Page, selector: string, text: string) {
  await waitLong(page, `!!document.querySelector(${scriptValue(selector)})`, 20_000);
  await page.evaluate(
    `(() => {
      const t = document.querySelector(${scriptValue(selector)});
      if (!t) throw new Error('fillTextarea: not found: ' + ${scriptValue(selector)});
      const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      set.call(t, ${scriptValue(text)});
      t.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;
    })()`,
  );
}

export async function ensureGitHostingAccount(page: Page) {
  const token = process.env.E2E_GITHUB_TOKEN;
  if (!token) throw new Error("ensureGitHostingAccount: E2E_GITHUB_TOKEN not set");
  await openSettings(page, "integrations");
  const account = `[data-testid="git-hosting-account-github.com"]`;
  await page.waitForFunction(
    `!!document.querySelector('[data-testid="git-hosting-empty"], [data-testid^="git-hosting-account-"]')`,
    15_000,
  );
  const connected = await page.evaluate<boolean>(`!!document.querySelector('${account}')`);
  if (!connected) {
    await page.click('[data-testid="git-hosting-add"]');
    await page.click('[data-testid="git-hosting-preset-github"]');
    await page.waitForFunction(
      `!!document.querySelector('[data-testid="git-hosting-use-token"]')`,
      15_000,
    );
    await page.click('[data-testid="git-hosting-use-token"]');
    await page.fill('[data-testid="git-hosting-token"]', token);
    await page.click('[data-testid="git-hosting-token-connect"]');
    await page.waitForFunction(`!!document.querySelector('${account}')`, 20_000);
  }
  await page.click('[data-testid="settings-close"]');
  await page.waitForFunction(`!document.querySelector('[data-testid="settings-close"]')`, 10_000);
  await openRailTab(page, "Source Control");
}

export async function expandProviderCard(page: Page) {
  const provider = process.env.E2E_AI_PROVIDER || "Z.AI";
  const providers = page.locator('[data-testid="ai-settings-tab-providers"]');
  await expect(providers).toBeVisible({ timeout: 15_000 });
  await page.focus('[data-testid="ai-settings-tab-providers"]');
  await page.press('[data-testid="ai-settings-tab-providers"]', "Enter");
  await page.waitForFunction(
    `Array.from(document.querySelectorAll('button[aria-expanded]')).some(
      button => (button.textContent || '').includes(${scriptValue(provider)}))`,
    15_000,
  );
  await page.evaluate(
    `(() => {
      const modal = document.querySelector('[aria-label="Close settings"]')?.closest('.fixed');
      if (!modal) throw new Error('settings modal not open');
      const header = Array.from(modal.querySelectorAll('button[aria-expanded]'))
        .find(b => (b.textContent || '').includes(${scriptValue(provider)}));
      if (!header) throw new Error('provider card not found: ' + ${scriptValue(provider)});
      if (header.getAttribute('aria-expanded') !== 'true') header.click();
      return 1;
    })()`,
  );
}

export function inProviderCard(snippet: string): string {
  const provider = process.env.E2E_AI_PROVIDER || "Z.AI";
  return `(() => {
    const modal = document.querySelector('[aria-label="Close settings"]')?.closest('.fixed');
    if (!modal) throw new Error('settings modal not open');
    const header = Array.from(modal.querySelectorAll('button[aria-expanded]'))
      .find(b => (b.textContent || '').includes(${scriptValue(provider)}));
    const card = header?.closest('.rounded-lg');
    if (!card) throw new Error('provider card not found');
    ${snippet}
  })()`;
}

export async function ensureAiConnected(page: Page) {
  const token = process.env.E2E_AI_TOKEN;
  if (!token) throw new Error("ensureAiConnected: E2E_AI_TOKEN not set");
  await openRailTab(page, "Research Assistant");
  await openSettings(page, "ai");
  await expandProviderCard(page);
  await page.evaluate(
    inProviderCard(`
      const replace = card.querySelector('[data-testid^="ai-provider-replace-"]');
      if (replace) replace.click();
      return 1;
    `),
  );
  await page
    .waitForFunction(
      inProviderCard(`return !!card.querySelector('input[type="password"]');`),
      5_000,
    )
    .catch(() => {});
  await page.evaluate(
    inProviderCard(`
      const input = card.querySelector('input[type="password"]');
      if (!input) throw new Error('no key input in the provider card');
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(input, ${scriptValue(token)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;
    `),
  );
  await page
    .waitForFunction(
      inProviderCard(
        `return Array.from(card.querySelectorAll('button')).some(b => ['Save', 'Activate'].includes(b.textContent.trim()));`,
      ),
      5_000,
    )
    .catch(() => {});
  const clicked = await page.evaluate<boolean>(
    inProviderCard(`
      const btn = Array.from(card.querySelectorAll('button'))
        .find(b => ['Save', 'Activate'].includes(b.textContent.trim()));
      if (!btn) return false;
      btn.click();
      return true;
    `),
  );
  if (clicked) {
    await page.waitForFunction(
      inProviderCard(`return (card.textContent || '').includes('Connected');`),
      15_000,
    );
  }
  await page.click('[data-testid="settings-close"]');
  await page.waitForFunction(`!document.querySelector('[data-testid="settings-close"]')`, 10_000);
  const model = process.env.E2E_AI_MODEL;
  if (model) {
    await page.evaluate(`(async () => {
      const { getConfig, setConfig } = await import("/src/lib/tauri.ts");
      const config = await getConfig();
      await setConfig({ ...config, ai_model: ${scriptValue(model)} });
      window.dispatchEvent(new CustomEvent("oleafly:ai-config-changed"));
    })()`);
  }
  await openRailTab(page, "Research Assistant");
  await page.waitForFunction(
    `!!document.querySelector('[data-testid="ai-composer-input"], textarea[placeholder*="Describe a figure"]')`,
    10_000,
  );
}

const SETTINGS_BUTTON = '[data-testid="open-settings"]';

async function clickWorkspaceAction(page: Page, selector: string, menuItem?: string) {
  await page.waitForFunction(`(() => {
    const visible = element => element instanceof HTMLElement &&
      element.getBoundingClientRect().width > 0 &&
      element.getBoundingClientRect().height > 0 &&
      getComputedStyle(element).visibility !== "hidden";
    const action = Array.from(document.querySelectorAll(${scriptValue(selector)})).find(visible)
      ?? Array.from(document.querySelectorAll('[role="menuitem"]'))
        .find((item) => item.textContent.trim() === ${scriptValue(menuItem ?? null)} && visible(item));
    if (action) { action.click(); return true; }
    const menu = document.querySelector('[data-testid="workspace-menu"]');
    if (visible(menu) && menu.getAttribute("aria-expanded") !== "true") menu.click();
    return false;
  })()`, 15_000);
}

export async function openVersioning(page: Page) {
  await clickWorkspaceAction(page, 'button[aria-label="Versioning"]', "Versioning");
}

export async function setSliderValue(page: Page, testId: string, value: number) {
  const slider = `document.querySelector(${JSON.stringify(`[data-testid="${testId}"]`)})`;
  await page.waitForFunction(`${slider} instanceof HTMLInputElement && !${slider}.disabled`, 10_000);
  await page.evaluate(`(() => {
    const slider = ${slider};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(slider, ${JSON.stringify(String(value))});
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    slider.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
}

export async function openSettings(page: Page, section?: string) {
  const appearance = page.locator(
    '[data-testid="settings-section-appearance"]',
  ) as unknown as LocatorLike;
  await clickWorkspaceAction(page, SETTINGS_BUTTON);
  const mounted = await expect(appearance)
    .toBeVisible({ timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  if (!mounted) {
    await page.press("body", "Escape").catch(() => {});
    await clickWorkspaceAction(page, SETTINGS_BUTTON);
    await expect(appearance).toBeVisible({ timeout: 8_000 });
  }
  if (section) {
    const sel = `[data-testid="settings-section-${section}"]`;
    const activeExpr = `document.querySelector(${scriptValue(sel)})?.getAttribute("aria-current") === "page"`;
    const deadline = Date.now() + 15_000;
    for (let attempt = 0; ; attempt++) {
      const state = await page.evaluate<string>(
        `(() => {
          if (${activeExpr}) return "active";
          const button = document.querySelector(${scriptValue(sel)});
          if (button instanceof HTMLElement) {
            button.click();
            return "clicked";
          }
          if (!document.querySelector('[data-testid="settings-section-appearance"]')) {
            return "closed";
          }
          // Dictionary/Engine/Downloads/Data live behind the "Show advanced
          // settings" toggle, persisted in localStorage. A fresh data dir (or a
          // shard whose earlier specs never enabled it) opens with it off, so
          // the section button legitimately isn't in the nav yet. Enable it.
          const advanced = document.querySelector('[aria-label="Show advanced settings"]');
          if (advanced instanceof HTMLElement && advanced.getAttribute("aria-checked") !== "true") {
            advanced.click();
            return "advanced";
          }
          return "waiting";
        })()`,
      );
      if (state === "active") return;
      if (state === "closed") {
        await clickWorkspaceAction(page, SETTINGS_BUTTON);
        await expect(appearance).toBeVisible({ timeout: 8_000 });
      }
      if (Date.now() > deadline) {
        throw new Error(`settings section ${section} never activated (last: ${state})`);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

export async function openOleaflyMcpSettings(page: Page) {
  await openSettings(page, "integrations");
  const tab = page.getByTestId("integrations-tab-oleafly-mcp");
  await tab.click();
  // A synthetic click can lose the Radix activation race right after the
  // section mounts; keyboard activation on the focused trigger is the
  // deterministic fallback.
  const selected = await page.evaluate<boolean>(
    `document.querySelector('[data-testid="integrations-tab-oleafly-mcp"]')?.getAttribute("aria-selected") === "true"`,
  );
  if (!selected) {
    await page.focus('[data-testid="integrations-tab-oleafly-mcp"]');
    await page.press('[data-testid="integrations-tab-oleafly-mcp"]', "Enter");
  }
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("oleafly-mcp-server")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-testid="mcp-enable-toggle"]')).toBeVisible({
    timeout: 10_000,
  });
}

export interface McpConnection {
  url: string;
  token: string;
}

export type McpReply = Record<string, unknown>;

export async function startMcpServer(page: Page, policy = "trust"): Promise<McpConnection> {
  return page.evaluate<McpConnection>(`(async () => {
    const { getConfig, mcpConnectionInfo, mcpSetEnabled, setConfig } = await import("/src/lib/tauri.ts");
    const cfg = await getConfig();
    await setConfig({ ...cfg, mcp_approval_policy: ${JSON.stringify(policy)}, mcp_read_only: false });
    await mcpSetEnabled(true);
    const { refreshMcpRegistry, startMcpBridge } = await import("/src/lib/mcp-bridge.ts");
    await startMcpBridge();
    await refreshMcpRegistry();
    return await mcpConnectionInfo();
  })()`);
}

export async function mcpPost(connection: McpConnection, body: object): Promise<{ status: number; json: McpReply | null }> {
  const response = await fetch(connection.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${connection.token}`,
    },
    body: JSON.stringify(body),
  });
  const text = response.status === 202 ? "" : await response.text();
  if (!text) return { status: response.status, json: null };
  try {
    return { status: response.status, json: JSON.parse(text) as McpReply };
  } catch {
    return { status: response.status, json: { _raw: text } };
  }
}

let mcpRequestId = 0;

export async function mcpRequest(connection: McpConnection, method: string, params: McpReply = {}): Promise<McpReply> {
  mcpRequestId += 1;
  const { status, json } = await mcpPost(connection, { jsonrpc: "2.0", id: mcpRequestId, method, params });
  expect(status, `${method} answered ${status}: ${JSON.stringify(json)}`).toBe(200);
  return json ?? {};
}

function mcpToolParts(reply: unknown): string[] {
  const content = (reply as { result?: { content?: { text?: string }[] } } | null)?.result?.content;
  return (content ?? []).map((part) => part.text ?? "");
}

export function mcpToolText(reply: unknown): string {
  return mcpToolParts(reply).join("\n");
}

export function mcpToolJson(reply: unknown): McpReply {
  const text = mcpToolParts(reply).at(-1);
  if (!text) return { _reply: reply };
  try {
    return JSON.parse(text) as McpReply;
  } catch {
    return { _text: text };
  }
}

export async function mcpToolCall(connection: McpConnection, name: string, args: McpReply): Promise<McpReply> {
  return mcpToolJson(await mcpRequest(connection, "tools/call", { name, arguments: args }));
}

export async function paletteItems(page: Page): Promise<string[]> {
  return page.evaluate<string[]>(
    `Array.from(document.querySelectorAll('[cmdk-item]')).map(e => e.textContent.trim())`,
  );
}

/**
 * The native Tauri bridge's fill/type commands can update an input's DOM value
 * on Linux without notifying React, leaving cmdk's filtered state unchanged.
 * Development builds expose this narrow event seam so E2E drives the same
 * controlled query state used by real keyboard input.
 */
export async function fillCommandPalette(
  page: Page,
  text: string,
): Promise<void> {
  await page.waitForFunction(
    `Array.from(document.querySelectorAll('[cmdk-input]')).some(
      (element) =>
        element instanceof HTMLInputElement &&
        element.getClientRects().length > 0
    )`,
    10_000,
  );
  const accepted = await page.evaluate<boolean>(
    `(() => {
      const input = Array.from(document.querySelectorAll('[cmdk-input]')).find(
        (element) =>
          element instanceof HTMLInputElement &&
          element.getClientRects().length > 0
      );
      if (!(input instanceof HTMLInputElement)) return false;
      input.focus();
      return new Promise((resolve) => {
        let attempts = 0;
        const nextFrame = (run) => {
          let settled = false;
          const finish = () => { if (!settled) { settled = true; run(); } };
          requestAnimationFrame(finish);
          setTimeout(finish, 100);
        };
        const update = () => {
          window.dispatchEvent(new CustomEvent("oleafly:e2e-command-query", {
            detail: ${scriptValue(text)},
          }));
          nextFrame(() => {
            if (input.value === ${scriptValue(text)}) {
              nextFrame(() => resolve(true));
              return;
            }
            attempts += 1;
            if (attempts >= 30) {
              resolve(false);
              return;
            }
            update();
          });
        };
        update();
      });
    })()`,
  );
  if (!accepted) {
    throw new Error(
      `fillCommandPalette: controlled input rejected ${JSON.stringify(text)}`,
    );
  }
}

const SHOWN_LABEL = `(element) => {
  const copy = (element.querySelector('[data-command-title]') ?? element).cloneNode(true);
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return (copy.textContent ?? "").trim();
}`;

/**
 * Select a visible command by its rendered label. The native bridge sends a
 * synthetic key event to the input, which can race cmdk's controlled
 * selection update after an E2E-only query injection. Clicking the rendered
 * item still exercises the command's real onSelect path.
 */
export async function chooseCommandPaletteItem(page: Page, label: string): Promise<void> {
  const serializedLabel = scriptValue(label);
  await page.waitForFunction(
    `(() => {
      const shownLabel = ${SHOWN_LABEL};
      return Array.from(document.querySelectorAll('[cmdk-item]')).some((item) => shownLabel(item) === ${serializedLabel});
    })()`,
    10_000,
  );
  const selected = await page.evaluate<boolean>(
    `(() => {
      const shownLabel = ${SHOWN_LABEL};
      const item = Array.from(document.querySelectorAll('[cmdk-item]'))
        .find((entry) => shownLabel(entry) === ${serializedLabel});
      if (!(item instanceof HTMLElement)) return false;
      item.click();
      return true;
    })()`,
  );
  if (!selected) throw new Error(`command palette item unavailable: ${label}`);
  await page.waitForFunction(
    `!Array.from(document.querySelectorAll('[cmdk-input]')).some(
      (element) => element instanceof HTMLInputElement && element.getClientRects().length > 0
    )`,
    10_000,
  );
}

export async function caretIn(
  page: Page,
  anchorText: string,
  occurrence = 1,
  where: "start" | "end" = "start",
) {
  const placed = await page.evaluate<boolean>(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      if (!view) return false;
      const source = view.state.doc.toString();
      const anchor = ${scriptValue(anchorText)};
      let from = -1;
      let cursor = 0;
      for (let index = 0; index < ${occurrence}; index += 1) {
        from = source.indexOf(anchor, cursor);
        if (from < 0) return false;
        cursor = from + anchor.length;
      }
      const position = ${scriptValue(where)} === "end"
        ? from + anchor.length
        : from;
      view.dispatch({
        selection: { anchor: position },
        scrollIntoView: true,
      });
      view.focus();
      return view.state.selection.main.head === position;
    })`,
  );
  if (!placed) {
    throw new Error(
      `caretIn: ${JSON.stringify(anchorText)} occurrence ${occurrence} not found or editor unavailable`,
    );
  }
}

export async function chooseDiagramComposer(
  page: Page,
  language: "tikz" | "typst" | "mermaid",
) {
  const chooser = page.locator(
    '[data-testid="diagram-composer-chooser"]',
  ) as unknown as LocatorLike;
  await expect(chooser).toBeVisible({ timeout: 20_000 });
  await page.click(`[data-testid="diagram-composer-choice-${language}"]`);
}

export async function openDiagramComposer(page: Page) {
  const libraryVisible = await page.evaluate<boolean>(
    `!!document.querySelector('[data-testid="library"]')`,
  );
  if (!libraryVisible) {
    const hasBack = await page.evaluate<boolean>(
      `!!document.querySelector('[data-toolbar-part="home"][aria-label="Home"]')`,
    );
    if (hasBack) await page.click('[data-toolbar-part="home"][aria-label="Home"]');
  }
  const library = page.locator(
    '[data-testid="library"][data-projects-loaded="true"]',
  ) as unknown as LocatorLike;
  await expect(library).toBeVisible({ timeout: SHELL_READY_TIMEOUT_MS });
  await page.click('[data-testid="open-diagram-composer"]');
  await chooseDiagramComposer(page, "tikz");
  const dialog = page.locator(
    '[role="dialog"][data-tour="diagram-composer"]',
  ) as unknown as LocatorLike;
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  // The dialog mounts before React Flow finishes its first render pass (the
  // starter drawing has ~27 nodes); wait for the canvas to actually settle so
  // callers that count/select nodes don't race an empty or partial canvas.
  await page.waitForFunction(
    `(() => {
      if (document.querySelectorAll('.react-flow__node').length > 0) return true;
      document.querySelector('[role="dialog"][data-tour="diagram-composer"] [data-testid="diagram-load-example"]')?.click();
      return false;
    })()`,
    15_000,
  );
}

export async function closeDiagramComposer(page: Page) {
  await page.click('[role="dialog"][data-tour="diagram-composer"] [aria-label="Home"]');
}

// Drives a synthetic mouse-drag over real text coordinates: CM re-asserts its
// state over foreign DOM selections, so Range/Selection injection alone does
// not stick. CI runners occasionally render the target line off the
// currently-scrolled viewport on the first attempt (slower initial layout),
// which makes elementFromPoint miss - scrollIntoView plus a couple of
// retries makes this deterministic without weakening the assertion.
export async function selectWord(page: Page, word: string, attempts = 3) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const ok = await page.evaluate<boolean>(
      `(() => {
        const content = document.querySelector('.cm-content');
        const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const i = node.textContent.indexOf(${scriptValue(word)});
          if (i >= 0) {
            const range = document.createRange();
            range.setStart(node, i);
            range.setEnd(node, i + ${scriptValue(word)}.length);
            range.startContainer.parentElement?.scrollIntoView({ block: 'center' });
            const rects = range.getClientRects();
            const a = rects[0], b = rects[rects.length - 1];
            if (!a || !b) return false;
            const opts = (x, y, extra) => Object.assign({
              bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: 1, detail: 1,
            }, extra);
            const sx = a.left + 1, sy = a.top + a.height / 2;
            const ex = b.right - 1, ey = b.top + b.height / 2;
            const target = document.elementFromPoint(sx, sy) || content;
            target.dispatchEvent(new MouseEvent('mousedown', opts(sx, sy)));
            document.dispatchEvent(new MouseEvent('mousemove', opts(ex, ey)));
            document.dispatchEvent(new MouseEvent('mouseup', opts(ex, ey, { buttons: 0 })));
            return true;
          }
        }
        return false;
      })()`,
    );
    if (!ok) {
      expect(ok).toBe(true);
      return;
    }
    try {
      await page.waitForFunction(
        `window.getSelection().toString() === ${scriptValue(word)}`,
        1_500,
      );
      return;
    } catch {
      if (attempt === attempts - 1) throw new Error(`selectWord("${word}") never stuck after ${attempts} attempts`);
    }
  }
}

export async function clickLiveToolbarPopoverTrigger(page: Page, ariaLabel: string) {
  const encodedLabel = JSON.stringify(ariaLabel);
  // The bar's own trigger: an icon-sized popover button (size-7) or a toolbar dropdown trigger
  // (h-7). Rows that host the same picker inside More are full width.
  const directSelector = `button[aria-label=${encodedLabel}].size-7, button[aria-label=${encodedLabel}].h-7:not(.w-full)`;
  const menuSelector =
    `[data-radix-popper-content-wrapper] [data-state="open"] button[aria-label=${encodedLabel}].w-full, ` +
    `[data-radix-popper-content-wrapper] [data-state="open"] [role="menuitem"][aria-label=${encodedLabel}]`;
  // Probe and click in the SAME browser task: a ResizeObserver relayout or
  // Radix remount between a readiness probe and a separate click call leaves
  // the click targeting a node that no longer exists (the race class
  // clickToolbarControl in helpers.ts fixed).
  const directClicked = await page.evaluate<boolean>(
    `(() => {
      const element = document.querySelector(${scriptValue(directSelector)});
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        style.display === "none" ||
        style.visibility === "hidden"
      ) {
        return false;
      }
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2
      );
      if (!hit || (hit !== element && !element.contains(hit))) return false;
      element.click();
      return true;
    })()`,
  );
  if (directClicked) return;

  const moreSelector = 'button[aria-label="More formatting options"]';
  const moreExpanded = await page.evaluate<boolean>(
    `document.querySelector(${scriptValue(moreSelector)})?.getAttribute("aria-expanded") === "true"`,
  );
  if (!moreExpanded) {
    await page.click(moreSelector, { timeout: 3_000 });
  }
  const deadline = Date.now() + 3_000;
  for (;;) {
    const menuClicked = await page.evaluate<boolean>(
      `(() => {
        const elements = Array.from(
          document.querySelectorAll(${scriptValue(menuSelector)})
        );
        if (elements.length !== 1) return false;
        const element = elements[0];
        element.scrollIntoView({ block: 'nearest' });
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        element.click();
        return true;
      })()`,
    );
    if (menuClicked) return;
    if (Date.now() > deadline) {
      throw new Error(`${ariaLabel} popover trigger never became clickable`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// A headless webview may never run Radix's exit animation, so a closed symbol
// popover can stay mounted forever. Requiring EXACTLY one search input (as an
// earlier version did) then fails every retry after the first slow attempt.
// Scope every lookup to the portal that contains a search input inside an
// open [data-state] subtree, and act on it atomically in one browser task.
export const openSymbolPortalExpression = `(() => {
  const search = Array.from(document.querySelectorAll(
    '[data-radix-popper-content-wrapper] input[aria-label="Search symbols"]'
  )).find((candidate) => candidate.closest('[data-state="open"]'));
  return search ? search.closest('[data-radix-popper-content-wrapper]') : null;
})()`;

export async function insertSymbol(page: Page, category: string, name: string) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const triggerClicked = await clickLiveToolbarPopoverTrigger(page, "Insert symbol")
      .then(() => true)
      .catch(() => false);
    if (!triggerClicked) {
      await page.press("body", "Escape").catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 100));
      continue;
    }
    const categoryClicked = await page
      .waitForFunction(
        `(() => {
          const portal = ${openSymbolPortalExpression};
          if (!portal) return false;
          const category = Array.from(portal.querySelectorAll('button')).find(
            (candidate) =>
              (candidate.querySelector('span')?.textContent ?? candidate.textContent ?? '')
                .trim() === ${scriptValue(category)}
          );
          if (!(category instanceof HTMLElement)) return false;
          category.click();
          return true;
        })()`,
        3_000,
      )
      .then(() => true)
      .catch(() => false);
    if (categoryClicked) {
      const symbolClicked = await page
        .waitForFunction(
          `(() => {
            const portal = ${openSymbolPortalExpression};
            if (!portal) return false;
            const button = portal.querySelector(${scriptValue(`button[aria-label^=${JSON.stringify(`Insert ${name} (`)}]`)});
            if (!(button instanceof HTMLElement)) return false;
            button.click();
            return true;
          })()`,
          3_000,
        )
        .then(() => true)
        .catch(() => false);
      if (symbolClicked) return;
    }
    await page.press("body", "Escape").catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const pickerState = await page
    .evaluate<string>(
      `(() => {
        const triggers = Array.from(
          document.querySelectorAll('button[aria-label="Insert symbol"]')
        ).map((trigger) => trigger.getAttribute('aria-expanded'));
        const portals = Array.from(
          document.querySelectorAll('[data-radix-popper-content-wrapper]')
        ).map((portal) => ({
          state: portal.querySelector('[data-state]')?.getAttribute('data-state') ?? null,
          hasSearch: !!portal.querySelector('input[aria-label="Search symbols"]'),
          text: (portal.textContent || '').slice(0, 40),
        }));
        return JSON.stringify({ triggers, portals });
      })()`,
    )
    .catch(() => "unavailable");
  throw new Error(
    `${name} never opened from the toolbar symbol picker; state=${pickerState}`,
  );
}

// The editor toolbar collapses controls that don't fit its measured width
// into a "More formatting options" overflow menu (EditorToolbar.tsx's
// ResizeObserver-driven fitCount) - the overflowed control loses its
// aria-label (the menu row is plain text) and sits behind the trigger.
// CI's window can render narrower than local dev, so direct bar selectors
// are not reliable for controls past the first few; this checks both states.
export async function clickToolbarControl(page: Page, barSelector: string, menuText: string) {
  // Each attempt probes AND clicks inside one browser task. Splitting "find"
  // from "click" across evaluations is what made this flake: the toolbar's
  // ResizeObserver-driven fitCount re-renders (and Radix re-mounts the
  // overflow popover) between two bridge calls, so a control seen by a wait
  // can be gone by the time a separate click evaluation runs.
  //
  // The overflow popover also has closeOnClick=false, so it stays open across
  // a nested dropdown selection. Re-clicking its trigger while open toggles it
  // CLOSED, so the trigger is only clicked when its own aria-expanded says the
  // popover is closed - never inferred from whether the target row is visible
  // (which is false during the popover's entrance frame too).
  const attemptExpression = `(() => {
    for (const element of document.querySelectorAll(${scriptValue(barSelector)})) {
      if (!(element instanceof HTMLElement)) continue;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        rect.width > 0 &&
        rect.height > 0
      ) {
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        if (hit && (hit === element || element.contains(hit))) {
          element.click();
          return "clicked";
        }
      }
    }
    const shownLabel = ${SHOWN_LABEL};
    const button = Array.from(
      document.querySelectorAll('[data-radix-popper-content-wrapper] button, [data-radix-popper-content-wrapper] [role="menuitem"]')
    ).find((candidate) => {
      if (shownLabel(candidate) !== ${scriptValue(menuText)}) return false;
      const style = getComputedStyle(candidate);
      const rect = candidate.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && rect.width > 0
        && rect.height > 0;
    });
    if (button instanceof HTMLElement) {
      button.click();
      return "clicked";
    }
    const trigger = document.querySelector('[aria-label="More formatting options"]');
    if (!(trigger instanceof HTMLElement)) return "no-trigger";
    if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
    return "pending";
  })()`;
  const deadline = Date.now() + 10_000;
  let last = "";
  for (;;) {
    last = await page.evaluate<string>(attemptExpression);
    if (last === "clicked") return;
    if (Date.now() > deadline) {
      throw new Error(`toolbar control ${menuText} never became clickable (${last})`);
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function markEditorContextItem(page: Page, label: string): Promise<void> {
  await page.waitForFunction(
    `(() => {
      document.querySelectorAll('[data-e2e-context-item]').forEach(
        (item) => item.removeAttribute('data-e2e-context-item'),
      );
      const ownText = (item) => Array.from(item.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join('')
        .trim();
      const item = Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]')).find(
        (candidate) => ownText(candidate) === ${scriptValue(label)} && candidate.getClientRects().length > 0,
      );
      if (!item) return false;
      item.setAttribute('data-e2e-context-item', 'true');
      return true;
    })()`,
    5_000,
  );
}

// Opens a submenu of the open editor context menu. The Tauri bridge's hover
// only emits legacy mouse events, and Radix submenus open from pointer
// movement or ArrowRight, so this sends both to the mounted trigger.
export async function openEditorContextSubmenu(page: Page, label: string): Promise<void> {
  await markEditorContextItem(page, label);
  await page.evaluate(
    `(() => {
      const trigger = document.querySelector('[data-e2e-context-item="true"]');
      if (!(trigger instanceof HTMLElement)) throw new Error(${scriptValue(`context submenu unavailable: ${label}`)});
      trigger.focus();
      const rect = trigger.getBoundingClientRect();
      trigger.dispatchEvent(new PointerEvent("pointermove", {
        bubbles: true,
        pointerType: "mouse",
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      }));
      trigger.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }));
      return true;
    })()`,
  );
  await page.waitForFunction(
    `document.querySelector('[data-e2e-context-item="true"]')?.getAttribute('data-state') === 'open'`,
    5_000,
  );
}

export async function clickEditorContextPath(page: Page, path: readonly string[]): Promise<void> {
  for (const submenu of path.slice(0, -1)) await openEditorContextSubmenu(page, submenu);
  await markEditorContextItem(page, path[path.length - 1]);
  await page.locator('[data-e2e-context-item="true"]').click();
}

export async function currentTheme(page: Page): Promise<"light" | "dark"> {
  return page.evaluate<"light" | "dark">(
    `document.documentElement.classList.contains('dark') ? 'dark' : 'light'`,
  );
}

export async function chooseAppSelectOption(
  page: Page,
  trigger: string,
  option: { attribute: string; value: string },
  timeoutMs = 20_000,
) {
  const triggerJs = scriptValue(trigger);
  const optionSelector = `[role="option"][${option.attribute}=${JSON.stringify(option.value)}]`;
  const optionJs = scriptValue(optionSelector);
  await page.waitForFunction(
    `(() => {
      const control = document.querySelector(${triggerJs});
      return !!control && !control.disabled && control.getAttribute("data-disabled") === null;
    })()`,
    timeoutMs,
  );
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.evaluate(`(() => {
      const control = document.querySelector(${triggerJs});
      if (!control) return false;
      control.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse", pointerId: 1 }));
      return true;
    })()`);
    try {
      await page.waitForFunction(`!!document.querySelector(${optionJs})`, attempt === 2 ? timeoutMs : 4_000);
      break;
    } catch (error) {
      if (attempt === 2) {
        const diagnostic = await page
          .evaluate(`(() => {
            const control = document.querySelector(${triggerJs});
            const options = [...document.querySelectorAll('[role="option"]')].map((entry) => ({
              text: (entry.textContent ?? "").trim().slice(0, 80),
              attributes: [...entry.attributes].filter((a) => a.name.startsWith("data-")).map((a) => a.name + "=" + a.value),
            }));
            return {
              present: !!control,
              disabled: control?.disabled ?? null,
              state: control?.getAttribute("data-state") ?? null,
              shown: (control?.textContent ?? "").trim().slice(0, 120),
              options,
            };
          })()`)
          .catch((failure: unknown) => ({ unavailable: String(failure) }));
        console.error("App select timeout", JSON.stringify({ trigger, option, diagnostic }));
        throw error;
      }
      await page.evaluate(`(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return true;
      })()`);
    }
  }
  await page.evaluate(`(() => {
    const entry = document.querySelector(${optionJs});
    if (!entry) return false;
    entry.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerType: "mouse", pointerId: 1 }));
    entry.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    return true;
  })()`);
  await page.waitForFunction(`!document.querySelector(${optionJs})`, timeoutMs);
}

export async function clickTabByText(page: Page, scope: string, name: string, timeoutMs = 20_000) {
  const match = `[...document.querySelectorAll(${scriptValue(`${scope} [role="tab"]`)})].find((tab) => (tab.textContent ?? "").trim() === ${scriptValue(name)})`;
  await page.waitForFunction(`!!(${match})`, timeoutMs);
  await page.evaluate(`(() => {
    const tab = ${match};
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      tab.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
    }
    return true;
  })()`);
  await page.waitForFunction(`(${match})?.getAttribute("aria-selected") === "true"`, timeoutMs);
}

export async function stageAllGitChanges(page: Page) {
  await page.waitForFunction(
    `import("/src/store/files.ts").then(({ useFilesStore }) =>
      Object.values(useFilesStore.getState().files).every((file) => !file.dirty))`,
    60_000,
  );
  await page.click('[aria-label="Refresh"]');
  await page.waitForFunction(
    `document.querySelectorAll('[data-testid="source-control-changes"] [data-testid^="git-change-"]').length > 0`,
    30_000,
  );
  await page.waitForFunction(
    `(() => {
      const button = document.querySelector('[data-testid="source-control-changes"] [aria-label="Stage all"]');
      return button instanceof HTMLButtonElement && !button.disabled;
    })()`,
    30_000,
  );
  await page.evaluate(
    `(() => {
      const button = document.querySelector('[data-testid="source-control-changes"] [aria-label="Stage all"]');
      if (!(button instanceof HTMLElement)) return false;
      button.click();
      return true;
    })()`,
  );
  await page.waitForFunction(
    `document.querySelectorAll('[data-testid="source-control-staged"] [data-testid^="git-change-"]').length > 0 &&
      document.querySelectorAll('[data-testid="source-control-changes"] [data-testid^="git-change-"]').length === 0`,
    60_000,
  );
}

export async function unstageAllGitChanges(page: Page) {
  await page.waitForFunction(
    `(() => {
      const button = document.querySelector('[data-testid="source-control-staged"] [aria-label="Unstage all"]');
      return button instanceof HTMLButtonElement && !button.disabled;
    })()`,
    30_000,
  );
  await page.evaluate(
    `(() => {
      const button = document.querySelector('[data-testid="source-control-staged"] [aria-label="Unstage all"]');
      if (!(button instanceof HTMLElement)) return false;
      button.click();
      return true;
    })()`,
  );
  await page.waitForFunction(
    `document.querySelectorAll('[data-testid="source-control-changes"] [data-testid^="git-change-"]').length > 0 &&
      document.querySelectorAll('[data-testid="source-control-staged"] [data-testid^="git-change-"]').length === 0`,
    60_000,
  );
}

export async function expectCompletedReadFile(page: Page) {
  await page.waitForFunction(`(() => {
    const message = Array.from(document.querySelectorAll('[data-message-role="assistant"]')).at(-1);
    const worked = message?.querySelector('[data-testid="worked-steps-toggle"]');
    if (worked?.getAttribute('aria-expanded') === 'false') worked.click();
    for (const toggle of message?.querySelectorAll('[data-testid="exploration-group"] > button[aria-expanded="false"]') ?? []) toggle.click();
    return !!message?.querySelector('[data-tool-name="read_file"][data-tool-status="done"]');
  })()`, 20_000);
}

export async function pressKey(page: Page, init: Record<string, unknown>) {
  await page.evaluate(
    `(document.querySelector('.cm-content').dispatchEvent(
      new KeyboardEvent('keydown', ${scriptValue({ bubbles: true, cancelable: true, ...init })})
    ), 1)`,
  );
}

const ENABLED_COMPLETION_OPTION =
  '.cm-tooltip-autocomplete:not(.cm-tooltip-autocomplete-disabled) li[role="option"]';

export async function waitForCompletion(page: Page, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const open = await page.evaluate<boolean>(
      `!!document.querySelector(${scriptValue(ENABLED_COMPLETION_OPTION)})`,
    );
    if (open) return;
    if (Date.now() > deadline) throw new Error("completion popup did not open");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export async function completionLabels(page: Page): Promise<string[]> {
  return page.evaluate<string[]>(
    `[...document.querySelectorAll(${scriptValue(ENABLED_COMPLETION_OPTION)})]
      .map((li) => li.querySelector('.cm-completionLabel')?.textContent ?? '')`,
  );
}

export async function selectedLabel(page: Page): Promise<string> {
  return page.evaluate<string>(
    `document.querySelector('.cm-tooltip-autocomplete li[aria-selected="true"] .cm-completionLabel')?.textContent ?? ''`,
  );
}

export async function settledCompletionLabels(
  page: Page,
  label: string,
  timeoutMs: number,
): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  let previous = "";
  for (;;) {
    const labels = await completionLabels(page);
    const current = labels.join("\n");
    if (labels.includes(label) && current === previous) return labels;
    previous = current;
    if (Date.now() > deadline) {
      throw new Error(
        `completion never settled on ${label}; it offered ${labels.slice(0, 16).join(", ")}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export async function acceptCompletion(
  page: Page,
  label: string,
  timeoutMs = 10_000,
) {
  await waitForCompletion(page);
  const labels = await settledCompletionLabels(page, label, timeoutMs);
  for (let hop = 0; hop <= labels.length; hop += 1) {
    const selected = await selectedLabel(page);
    if (selected === label) break;
    if (selected === "") {
      throw new Error(`completion closed while walking to ${label}`);
    }
    if (hop === labels.length) {
      throw new Error(
        `completion never highlighted ${label}; it offered ${labels.join(", ")}`,
      );
    }
    await page.press(".cm-content", "ArrowDown");
  }
  await page.press(".cm-content", "Enter");
  await waitLong(
    page,
    `!document.querySelector('.cm-tooltip-autocomplete li[role="option"]')`,
    10_000,
  );
}

export async function setTypstFormField(
  page: Page,
  title: string,
  label: string,
  value: string,
  commit: "change" | "enter" | "none",
): Promise<void> {
  const done = await page.evaluate<boolean>(
    `(() => {
      const form = [...document.querySelectorAll(".ofl-visual-form-card, .ofl-visual-form-popover")].find(
        (element) => element.querySelector(".ofl-visual-form-title")?.textContent === ${scriptValue(title)},
      );
      const name = form && [...form.querySelectorAll("label")].find((element) => element.textContent === ${scriptValue(label)});
      const control = name && form.querySelector("#" + CSS.escape(name.htmlFor));
      if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement)) {
        return false;
      }
      control.focus();
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), "value").set.call(control, ${scriptValue(value)});
      control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
      if (${scriptValue(commit)} === "enter") {
        control.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      }
      return true;
    })()`,
  );
  if (!done) throw new Error(`setTypstFormField: no ${label} field in a form titled ${title}`);
}
