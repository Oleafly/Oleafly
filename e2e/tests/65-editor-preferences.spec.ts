import { test, expect } from "../fixtures";
import {
  chooseAppSelectOption,
  createBlankProject,
  editorSource,
  openProject,
  openSettings,
  replaceEditorSource,
  setSliderValue,
  typeAtCaret,
  waitLong,
  type Page,
} from "../helpers";

const PROJECT = "Editor Prefs";

async function openPrefsProject(page: Page) {
  await waitLong(
    page,
    `!!document.querySelector('[data-testid="library"][data-projects-loaded="true"]')`,
    30_000,
  );
  const exists = await page.evaluate<boolean>(
    `import("/src/store/files.ts").then((m) =>
      m.useFilesStore.getState().projects.some((p) => p.name === ${JSON.stringify(PROJECT)}))`,
  );
  if (exists) {
    await openProject(page, PROJECT);
  } else {
    await createBlankProject(page, PROJECT);
  }
  await waitLong(page, `!!document.querySelector('.cm-content')`, 30_000);
}

async function openEditorAppearanceTab(page: Page) {
  await openSettings(page, "appearance");
  await page.press('[data-testid="appearance-tab-editor"]', "Enter");
  await waitLong(
    page,
    `document.querySelector('[data-testid="appearance-tab-editor"]')?.getAttribute("data-state") === "active"`,
    10_000,
  );
}

async function closeSettings(page: Page) {
  await page.click('[data-testid="settings-close"]');
  await waitLong(
    page,
    `!document.querySelector('[data-testid="settings-section-appearance"]')`,
    10_000,
  );
  await waitLong(page, `!!document.querySelector('.cm-content')`, 10_000);
}

async function toggleSetting(page: Page, label: string, on: boolean) {
  await openEditorAppearanceTab(page);
  const selector = `[role="switch"][aria-label="${label}"]`;
  await waitLong(page, `!!document.querySelector('${selector}')`, 10_000);
  const already = await page.evaluate<boolean>(
    `document.querySelector('${selector}')?.getAttribute("aria-checked") === "true"`,
  );
  if (already !== on) {
    await page.click(selector);
    await waitLong(
      page,
      `document.querySelector('${selector}')?.getAttribute("aria-checked") === "${on}"`,
      10_000,
    );
  }
  await closeSettings(page);
}

async function chooseEditorSetting(page: Page, testId: string, optionLabel: string) {
  await openEditorAppearanceTab(page);
  await chooseAppSelectOption(
    page,
    `[data-testid="${testId}"]`,
    { attribute: "data-label", value: optionLabel },
  );
  await closeSettings(page);
}

async function pickEditorSetting(page: Page, testId: string) {
  await openEditorAppearanceTab(page);
  await page.click(`[data-testid="${testId}"]`);
  await closeSettings(page);
}

async function setEditorSlider(page: Page, testId: string, value: number) {
  await openEditorAppearanceTab(page);
  await setSliderValue(page, testId, value);
  await closeSettings(page);
}

async function pressInEditor(
  page: Page,
  key: string,
  code: string,
  keyCode: number,
  mods: { alt?: boolean; ctrl?: boolean; mod?: boolean; shift?: boolean } = {},
) {
  await page.evaluate(
    `(() => {
      const apple = /Mac|iPhone|iPad/.test(navigator.platform);
      const target = document.querySelector('.cm-content');
      const errors = [];
      const original = console.error;
      console.error = (...args) => {
        errors.push(args.map((arg) => (arg instanceof Error ? arg.stack ?? arg.message : String(arg))).join(" "));
        original.apply(console, args);
      };
      let handled = false;
      try {
        handled = !target.dispatchEvent(new KeyboardEvent('keydown', {
          key: ${JSON.stringify(key)},
          code: ${JSON.stringify(code)},
          keyCode: ${keyCode},
          which: ${keyCode},
          altKey: ${!!mods.alt},
          ctrlKey: ${!!mods.ctrl} || (${!!mods.mod} && !apple),
          metaKey: ${!!mods.mod} && apple,
          shiftKey: ${!!mods.shift},
          bubbles: true,
          cancelable: true,
        }));
      } finally {
        console.error = original;
      }
      window.__e2eLastKey = { handled, errors };
      return 1;
    })()`,
  );
}

async function selectInEditor(page: Page, from: number, to: number) {
  await page.evaluate(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      view.dispatch({ selection: { anchor: ${from}, head: ${to} } });
      view.focus();
      return 1;
    })`,
  );
}

async function caretAt(page: Page, at: number) {
  await page.evaluate(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      view.dispatch({ selection: { anchor: ${at} } });
      view.focus();
      return 1;
    })`,
  );
}

async function chooseLineHeight(page: Page, optionLabel: string): Promise<number> {
  await chooseEditorSetting(page, "settings-editor-line-height-trigger", optionLabel);
  await waitLong(page, `!!document.querySelector('.cm-line')`, 10_000);
  return page.evaluate<number>(
    `Number.parseFloat(
      getComputedStyle(document.querySelector('.cm-line')).lineHeight,
    )`,
  );
}

interface SelectionSummary {
  anchor: number;
  head: number;
  emacs: boolean;
  editors: number;
  handled: boolean | null;
  errors: string[];
}

async function selectionSummary(page: Page): Promise<SelectionSummary> {
  return page.evaluate<SelectionSummary>(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const main = getEditorView().state.selection.main;
      const last = window.__e2eLastKey ?? { handled: null, errors: [] };
      return {
        anchor: main.anchor,
        head: main.head,
        emacs: !!document.querySelector('.cm-scroller.cm-emacsMode'),
        editors: document.querySelectorAll('.cm-content').length,
        handled: last.handled,
        errors: last.errors,
      };
    })`,
  );
}

async function caretToEnd(page: Page) {
  await page.evaluate(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      view.dispatch({ selection: { anchor: view.state.doc.length } });
      view.focus();
      return 1;
    })`,
  );
}

async function settle(page: Page, ms: number) {
  await page.evaluate(
    `new Promise((resolve) => setTimeout(() => resolve(1), ${ms}))`,
  );
}

async function cursorBlinkDuration(page: Page): Promise<string> {
  return page.evaluate<string>(
    `document.querySelector('.cm-cursorLayer')?.style.animationDuration ?? ""`,
  );
}

async function cursorRestartClass(page: Page): Promise<string> {
  return page.evaluate<string>(
    `[...(document.querySelector('.cm-cursorLayer')?.classList ?? [])].find((name) => name.startsWith("cm-cursorBlink-")) ?? ""`,
  );
}

test("auto-close brackets inserts the closing brace, and stops when turned off", async ({
  tauriPage,
}) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);

  await toggleSetting(tauriPage, "Auto-close brackets", true);
  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "\\textbf{");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("\\textbf{}");

  await toggleSetting(tauriPage, "Auto-close brackets", false);
  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "\\textit{");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("\\textit{");
  expect(await editorSource(tauriPage)).not.toContain("\\textit{}");
});

test("auto-complete opens the popup while typing, and stays closed when off", async ({
  tauriPage,
}) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);
  await toggleSetting(tauriPage, "Auto-complete", true);
  await replaceEditorSource(
    tauriPage,
    "\\documentclass{article}\n\\begin{document}\n\n\\end{document}\n",
  );
  await tauriPage.evaluate(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) => {
      const view = getEditorView();
      const at = view.state.doc.toString().indexOf("\\\\begin{document}") + "\\\\begin{document}".length + 1;
      view.dispatch({ selection: { anchor: at } });
      view.focus();
      return 1;
    })`,
  );
  await typeAtCaret(tauriPage, "\\alph");
  await waitLong(
    tauriPage,
    `!!document.querySelector('.cm-tooltip-autocomplete')`,
    15_000,
  );

  await toggleSetting(tauriPage, "Auto-complete", false);
  await replaceEditorSource(
    tauriPage,
    "\\documentclass{article}\n\\begin{document}\n\n\\end{document}\n",
  );
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "\\alph");
  await settle(tauriPage, 3_000);
  expect(
    await tauriPage.evaluate<boolean>(
      `!!document.querySelector('.cm-tooltip-autocomplete')`,
    ),
  ).toBe(false);
});

test("cursor blinking styles change the cursor animation and Off stops it", async ({
  tauriPage,
}) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);
  await chooseEditorSetting(tauriPage, "settings-editor-cursor-blinking-trigger", "Blink");
  await expect
    .poll(async () => await cursorBlinkDuration(tauriPage), { timeout: 10_000 })
    .not.toBe("0ms");
  expect(await cursorRestartClass(tauriPage)).toBe("");

  await chooseEditorSetting(tauriPage, "settings-editor-cursor-blinking-trigger", "Expand");
  await expect
    .poll(async () => await cursorBlinkDuration(tauriPage), { timeout: 10_000 })
    .toBe("0ms");
  await expect
    .poll(async () => await cursorRestartClass(tauriPage), { timeout: 10_000 })
    .toMatch(/^cm-cursorBlink-[ab]$/);

  await chooseEditorSetting(tauriPage, "settings-editor-cursor-blinking-trigger", "Off");
  // A zero blink rate is how CodeMirror renders a solid cursor.
  await expect
    .poll(async () => await cursorBlinkDuration(tauriPage), { timeout: 10_000 })
    .toBe("0ms");
  await expect
    .poll(async () => await cursorRestartClass(tauriPage), { timeout: 10_000 })
    .toBe("");

  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "solid");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("solid");
  await chooseEditorSetting(tauriPage, "settings-editor-cursor-blinking-trigger", "Blink");
});

test("LaTeX math and environment closing follow their own toggles", async ({
  tauriPage,
}) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);
  await toggleSetting(tauriPage, "Auto-close brackets", true);

  await toggleSetting(tauriPage, "Auto-close math", true);
  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "$");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("$$");

  await toggleSetting(tauriPage, "Auto-close environments", true);
  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "\\begin{itemize}");
  await tauriPage.press(".cm-content", "Escape");
  await tauriPage.press(".cm-content", "Enter");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("\\end{itemize}");
  expect(await editorSource(tauriPage)).toContain("\\item ");

  await toggleSetting(tauriPage, "Auto-close math", false);
  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "$x");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("$x");
  expect(await editorSource(tauriPage)).not.toContain("$$");

  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "\\left(");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("\\left(");
  expect(await editorSource(tauriPage)).not.toContain("\\right)");

  await toggleSetting(tauriPage, "Auto-close environments", false);
  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "\\begin{quote}");
  await tauriPage.press(".cm-content", "Escape");
  await tauriPage.press(".cm-content", "Enter");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("\\begin{quote}\n");
  expect(await editorSource(tauriPage)).not.toContain("\\end{quote}");

  await toggleSetting(tauriPage, "Auto-close brackets", true);
  await toggleSetting(tauriPage, "Auto-close math", true);
  await toggleSetting(tauriPage, "Auto-close environments", true);
});

test("semantic delimiter pairing follows the math toggle", async ({
  tauriPage,
}) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);
  await toggleSetting(tauriPage, "Auto-close brackets", true);
  await toggleSetting(tauriPage, "Auto-close math", true);

  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "\\left(");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("\\left(\\right)");

  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "\\bigl\\{");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("\\bigl\\{\\bigr\\}");

  await toggleSetting(tauriPage, "Auto-close math", false);
  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "\\left(");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("\\left(");
  expect(await editorSource(tauriPage)).not.toContain("\\right)");

  await toggleSetting(tauriPage, "Auto-close math", true);
});

test("auto-close brackets gates math and environment closing", async ({
  tauriPage,
}) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);
  await toggleSetting(tauriPage, "Auto-close math", true);
  await toggleSetting(tauriPage, "Auto-close environments", true);
  await toggleSetting(tauriPage, "Auto-close brackets", false);

  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "$x");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("$x");
  expect(await editorSource(tauriPage)).not.toContain("$$");

  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await typeAtCaret(tauriPage, "\\begin{quote}");
  await tauriPage.press(".cm-content", "Escape");
  await tauriPage.press(".cm-content", "Enter");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("\\begin{quote}\n");
  expect(await editorSource(tauriPage)).not.toContain("\\end{quote}");

  await replaceEditorSource(
    tauriPage,
    "\\documentclass{article}\n\\begin{itemize}\n  \\item first",
  );
  await caretToEnd(tauriPage);
  await tauriPage.press(".cm-content", "Escape");
  await tauriPage.press(".cm-content", "Enter");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("\\item first\n  \\item ");

  await toggleSetting(tauriPage, "Auto-close brackets", true);
});

test("editor preferences persist across a reload", async ({ tauriPage }) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);
  await toggleSetting(tauriPage, "Auto-complete", false);
  await chooseEditorSetting(tauriPage, "settings-editor-cursor-blinking-trigger", "Off");
  const stored = await tauriPage.evaluate<string>(
    `[
      localStorage.getItem("oleafly.editor.autocomplete"),
      localStorage.getItem("oleafly.editor.cursorBlinking"),
    ].join(",")`,
  );
  expect(stored).toBe("0,off");

  await toggleSetting(tauriPage, "Auto-complete", true);
  await chooseEditorSetting(tauriPage, "settings-editor-cursor-blinking-trigger", "Blink");
});

test("the keybinding mode switches between Default, Emacs and Vim", async ({
  tauriPage,
}) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);

  await pickEditorSetting(tauriPage, "settings-editor-keymap-emacs");
  await waitLong(
    tauriPage,
    `!!document.querySelector('.cm-scroller.cm-emacsMode')`,
    10_000,
  );
  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretAt(tauriPage, 8);
  await pressInEditor(tauriPage, "b", "KeyB", 66, { alt: true });
  await expect
    .poll(async () => await selectionSummary(tauriPage), { timeout: 10_000 })
    .toEqual({ anchor: 1, head: 1, emacs: true, editors: 1, handled: true, errors: [] });
  await pressInEditor(tauriPage, "a", "KeyA", 65, { ctrl: true });
  await expect
    .poll(async () => await selectionSummary(tauriPage), { timeout: 10_000 })
    .toEqual({ anchor: 0, head: 0, emacs: true, editors: 1, handled: true, errors: [] });

  await pickEditorSetting(tauriPage, "settings-editor-keymap-vim");
  await waitLong(tauriPage, `!!document.querySelector('.cm-vim-panel')`, 10_000);
  expect(
    await tauriPage.evaluate<boolean>(
      `!!document.querySelector('.cm-scroller.cm-emacsMode')`,
    ),
  ).toBe(false);

  await pickEditorSetting(tauriPage, "settings-editor-keymap-default");
  await settle(tauriPage, 500);
  expect(
    await tauriPage.evaluate<boolean>(
      `!!document.querySelector('.cm-vim-panel') || !!document.querySelector('.cm-scroller.cm-emacsMode')`,
    ),
  ).toBe(false);
});

test("tab size, line wrapping and line height follow their settings", async ({
  tauriPage,
}) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);

  await setEditorSlider(tauriPage, "settings-editor-tab-size", 2);
  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretToEnd(tauriPage);
  await tauriPage.press(".cm-content", "Tab");
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("article}\n  ");
  expect(
    await tauriPage.evaluate<number>(
      `import("/src/components/editor/cm/controller.ts").then(
        ({ getEditorView }) => getEditorView().state.tabSize,
      )`,
    ),
  ).toBe(2);

  await toggleSetting(tauriPage, "Wrap long lines", false);
  await expect
    .poll(
      async () =>
        await tauriPage.evaluate<boolean>(
          `!!document.querySelector('.cm-content.cm-lineWrapping')`,
        ),
      { timeout: 10_000 },
    )
    .toBe(false);

  await toggleSetting(tauriPage, "Wrap long lines", true);
  await expect
    .poll(
      async () =>
        await tauriPage.evaluate<boolean>(
          `!!document.querySelector('.cm-content.cm-lineWrapping')`,
        ),
      { timeout: 10_000 },
    )
    .toBe(true);

  const compact = await chooseLineHeight(tauriPage, "Compact");
  const wide = await chooseLineHeight(tauriPage, "Wide");
  expect(wide).toBeGreaterThan(compact);

  await chooseEditorSetting(tauriPage, "settings-editor-line-height-trigger", "Normal");
  await setEditorSlider(tauriPage, "settings-editor-tab-size", 4);
});

const VISUAL_AIDS = [
  ["Changed-line marks", ".cm-changeMark"],
  ["Indentation guides", ".cm-guides"],
  ["Bracket pair colorization", ".cm-bracket-1"],
  ["Minimap", ".cm-minimap"],
] as const;

test("the editor's visual aids turn on and off in Settings without a reload", async ({ tauriPage }) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);
  const source = "\\begin{quote}\n  \\textbf{\n    bold}\n\\end{quote}\n";
  await replaceEditorSource(tauriPage, source);
  await caretAt(tauriPage, source.indexOf("bold"));
  const drawn = (selector: string) =>
    tauriPage.evaluate<boolean>(
      `[...document.querySelectorAll('${selector}')].some((element) => getComputedStyle(element).display !== "none")`,
    );
  const expectDrawn = (selector: string, shown: boolean) =>
    expect.poll(() => drawn(selector), { timeout: 10_000 }).toBe(shown);
  try {
    for (const [label, selector] of VISUAL_AIDS) {
      await expectDrawn(selector, false);
      await toggleSetting(tauriPage, label, true);
      await expectDrawn(selector, true);
      await toggleSetting(tauriPage, label, false);
      await expectDrawn(selector, false);
    }
    await expectDrawn(".cm-railLine-current", false);
    await chooseEditorSetting(tauriPage, "settings-editor-block-rail-trigger", "Current block");
    await expectDrawn(".cm-railLine-current", true);
    await chooseEditorSetting(tauriPage, "settings-editor-block-rail-trigger", "Off");
    await expectDrawn(".cm-railLine-current", false);
  } finally {
    await setEditorLook(
      tauriPage,
      `s.setEditorBlockRail("off");
      s.setEditorChangeMarks(false);
      s.setEditorIndentGuides(false);
      s.setEditorBracketColors(false);
      s.setEditorMinimap(false);`,
    );
  }
});

interface CaretLook {
  lineRatio: number;
  width: string;
  color: string;
}

async function caretLook(page: Page): Promise<CaretLook | null> {
  return page.evaluate<CaretLook | null>(
    `(() => {
      const line = document.querySelector('.cm-line');
      const cursor = document.querySelector('.cm-cursor-primary, .cm-cursor');
      if (!line || !cursor) return null;
      const style = getComputedStyle(line);
      const caret = getComputedStyle(cursor);
      return {
        lineRatio: Number.parseFloat(style.lineHeight) / Number.parseFloat(style.fontSize),
        width: caret.borderLeftWidth,
        color: caret.borderLeftColor,
      };
    })()`,
  );
}

async function setEditorLook(page: Page, script: string) {
  await page.evaluate(
    `import("/src/store/settings.ts").then(({ useSettingsStore }) => {
      const s = useSettingsStore.getState();
      ${script}
      return 1;
    })`,
  );
}

test("a custom line height, a wider cursor and per-theme cursor colors reach the editor", async ({
  tauriPage,
}) => {
  test.setTimeout(120_000);
  await openPrefsProject(tauriPage);
  await setEditorLook(
    tauriPage,
    `s.setEditorTheme("light", "system");
    s.setEditorTheme("dark", "system");
    s.setEditorLineHeight("custom");
    s.setEditorCustomLineHeight(2.5);
    s.setEditorCursorWidth(3);
    s.setEditorCursorColor("light", "#ff8800");
    s.setEditorCursorColor("dark", "#00aaff");`,
  );
  await caretToEnd(tauriPage);
  const dark = await tauriPage.evaluate<boolean>(`document.documentElement.classList.contains("dark")`);
  try {
    await expect
      .poll(async () => await caretLook(tauriPage), { timeout: 15_000 })
      .toMatchObject({ width: "3px", color: dark ? "rgb(0, 170, 255)" : "rgb(255, 136, 0)" });
    expect((await caretLook(tauriPage))?.lineRatio).toBeCloseTo(2.5, 1);

    await setEditorLook(
      tauriPage,
      `s.setEditorTheme("light", "dracula");
      s.setEditorTheme("dark", "dracula");`,
    );
    await caretToEnd(tauriPage);
    await expect
      .poll(async () => (await caretLook(tauriPage))?.color, { timeout: 10_000 })
      .toBe("rgb(0, 170, 255)");
  } finally {
    await setEditorLook(
      tauriPage,
      `s.setEditorTheme("light", "system");
      s.setEditorTheme("dark", "system");
      s.setEditorLineHeight("normal");
      s.setEditorCursorWidth(1);
      s.setEditorCursorColor("light", "");
      s.setEditorCursorColor("dark", "");`,
    );
  }
});

test("letter spacing and a custom font size reach the editor text", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  await openPrefsProject(tauriPage);
  await setEditorLook(
    tauriPage,
    `s.setEditorLetterSpacing("custom");
    s.setEditorCustomLetterSpacing(1.5);
    s.setEditorFontSize(26);`,
  );
  try {
    await expect
      .poll(
        async () =>
          await tauriPage.evaluate<{ spacing: string; size: string } | null>(
            `(() => {
              const content = document.querySelector('.cm-content');
              if (!content) return null;
              const style = getComputedStyle(content);
              return { spacing: style.letterSpacing, size: style.fontSize };
            })()`,
          ),
        { timeout: 15_000 },
      )
      .toEqual({ spacing: "1.5px", size: "26px" });
  } finally {
    await setEditorLook(
      tauriPage,
      `s.setEditorLetterSpacing("normal");
      s.setEditorFontSize(13);`,
    );
  }
});

const ADD_CURSOR_BELOW: Readonly<Record<string, { alt: boolean; ctrl?: boolean; mod?: boolean; shift?: boolean }>> = {
  darwin: { mod: true, alt: true },
  win32: { ctrl: true, alt: true },
  linux: { shift: true, alt: true },
};

async function selectionRanges(page: Page) {
  return await page.evaluate<number[][]>(
    `import("/src/components/editor/cm/controller.ts").then(({ getEditorView }) =>
      getEditorView().state.selection.ranges.map((range) => [range.from, range.to]),
    )`,
  );
}

test("the default editor keys run their commands", async ({ tauriPage }) => {
  test.setTimeout(240_000);
  const mac = process.platform === "darwin";
  await openPrefsProject(tauriPage);

  if (mac) {
    await replaceEditorSource(tauriPage, "alpha beta\ngamma delta\n");
    await selectInEditor(tauriPage, 0, 5);
    await pressInEditor(tauriPage, "u", "KeyU", 85, { ctrl: true });
    await expect
      .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
      .toBe("ALPHA beta\ngamma delta\n");
  }

  await replaceEditorSource(tauriPage, "alpha beta\ngamma delta\n");
  await caretAt(tauriPage, 0);
  await pressInEditor(tauriPage, "D", "KeyD", 68, { mod: true, shift: true });
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toBe("alpha beta\nalpha beta\ngamma delta\n");

  await pressInEditor(tauriPage, "K", "KeyK", 75, { mod: true, shift: true });
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toBe("alpha beta\ngamma delta\n");

  await replaceEditorSource(tauriPage, "beta alpha beta\n");
  await caretAt(tauriPage, 0);
  await pressInEditor(tauriPage, "d", "KeyD", 68, { mod: true });
  await expect.poll(async () => await selectionRanges(tauriPage), { timeout: 10_000 }).toEqual([[0, 4]]);
  await pressInEditor(tauriPage, "d", "KeyD", 68, { mod: true });
  await expect
    .poll(async () => await selectionRanges(tauriPage), { timeout: 10_000 })
    .toEqual([
      [0, 4],
      [11, 15],
    ]);

  await caretAt(tauriPage, 0);
  await pressInEditor(tauriPage, "ArrowDown", "ArrowDown", 40, ADD_CURSOR_BELOW[process.platform]);
  await expect.poll(async () => (await selectionRanges(tauriPage)).length, { timeout: 10_000 }).toBe(2);

  await caretAt(tauriPage, 0);
  await pressInEditor(tauriPage, "g", "KeyG", 71, { ctrl: true });
  const goToLine = '[role="dialog"][aria-label="Go to line"] input';
  await waitLong(tauriPage, `!!document.querySelector(${JSON.stringify(goToLine)})`, 10_000);
  expect(await tauriPage.evaluate<number>(`document.querySelectorAll('.cm-dialog').length`)).toBe(0);
  await tauriPage.press(goToLine, "Escape");
  await waitLong(tauriPage, `!document.querySelector(${JSON.stringify(goToLine)})`, 10_000);
});

test("Mod-slash comments the line instead of opening the shortcut reference", async ({
  tauriPage,
}) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);
  await replaceEditorSource(tauriPage, "\\documentclass{article}\n");
  await caretAt(tauriPage, 3);

  await pressInEditor(tauriPage, "/", "Slash", 191, { mod: true });
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toContain("% \\documentclass{article}");
  await settle(tauriPage, 1_000);
  expect(
    await tauriPage.evaluate<boolean>(
      `!!document.querySelector('[aria-labelledby="hotkeys-title"]')`,
    ),
  ).toBe(false);

  await pressInEditor(tauriPage, "/", "Slash", 191, { mod: true });
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toBe("\\documentclass{article}\n");
});

test("remapping an editor key takes effect without a reload", async ({
  tauriPage,
}) => {
  test.setTimeout(240_000);
  await openPrefsProject(tauriPage);

  await openSettings(tauriPage, "shortcuts");
  await tauriPage.press('[data-testid="shortcuts-tab-editor"]', "Enter");
  await waitLong(
    tauriPage,
    `!!document.querySelector('[data-testid="editor-key-row-deleteLine"]')`,
    10_000,
  );
  await tauriPage.evaluate(
    `(() => {
      const row = document.querySelector('[data-testid="editor-key-row-deleteLine"]');
      const trigger = [...row.querySelectorAll('button')].find(
        (button) => (button.getAttribute('aria-label') ?? '').startsWith('Edit '),
      );
      trigger.click();
      return 1;
    })()`,
  );
  await tauriPage.evaluate(
    `(() => {
      const apple = /Mac|iPhone|iPad/.test(navigator.platform);
      const row = document.querySelector('[data-testid="editor-key-row-deleteLine"]');
      const recording = [...row.querySelectorAll('button')].find(
        (button) => (button.getAttribute('aria-label') ?? '').startsWith('Recording '),
      );
      recording.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'E',
        code: 'KeyE',
        keyCode: 69,
        which: 69,
        ctrlKey: !apple,
        metaKey: apple,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }));
      return 1;
    })()`,
  );
  await waitLong(
    tauriPage,
    `JSON.parse(localStorage.getItem("oleafly.editorKeymap") ?? "{}").deleteLine === "Mod-Shift-e"`,
    10_000,
  );
  await closeSettings(tauriPage);

  await replaceEditorSource(tauriPage, "alpha\nbeta\n");
  await caretAt(tauriPage, 0);
  await pressInEditor(tauriPage, "E", "KeyE", 69, { mod: true, shift: true });
  await expect
    .poll(async () => await editorSource(tauriPage), { timeout: 10_000 })
    .toBe("beta\n");

  await tauriPage.evaluate(
    `import("/src/store/editor-keymap.ts").then((m) => {
      m.useEditorKeymapStore.getState().resetAll();
      return 1;
    })`,
  );
});

