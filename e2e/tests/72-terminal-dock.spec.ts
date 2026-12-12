import { test, expect } from "../fixtures";
import {
  chooseCommandPaletteItem,
  fillCommandPalette,
  openAssistant,
  openProject,
  openRailTab,
  openSettings,
  openTerminalDock,
  pressGlobal,
  projectTerminalCount,
  stopProjectTerminals,
  type Page,
} from "../helpers";
import { startMockAiServer } from "../mock-ai-server";

const TERMINAL = '[data-testid="dock-terminal"]';
const TERMINAL_HOST = '[data-testid="dock-terminal-host"]';
const TERMINAL_TAB = '[data-testid="dock-terminal-tab"]';
const ACTIONS = '[data-testid="dock-terminal-actions"]';
const NEW_TERMINAL = `${ACTIONS} [aria-label="New terminal"]`;
const SPLIT_SIDE_BY_SIDE = `${ACTIONS} [aria-label="Split side by side"]`;
const TERMINAL_LIST = '[data-testid="dock-terminal-list"]';
const SPLIT_GROUP = '[data-testid="dock-terminal-group"]';
const TAB_MENU = '[data-testid="dock-terminal-tab-menu"]';
const VIEWPORT_MENU = '[data-testid="dock-terminal-viewport-menu"]';
const TERMINAL_TOGGLE = '[data-testid="rail-terminal-toggle"]';
const TERMINAL_LIMIT = 10;
const PROMPT = /[$#%>❯➜]\s*$/u;

function terminalTab(index: number): string {
  return `${TERMINAL_TAB}[data-session-index="${index}"]`;
}

async function openedSessionCount(page: Page): Promise<number> {
  return page.evaluate<number>(
    `(window.__e2eTerminalEvents ?? []).filter((entry) => /^(open|attach):ok:/u.test(entry)).length`,
  );
}

async function terminalOutput(page: Page): Promise<string> {
  return page.evaluate<string>(
    `document.querySelector(${JSON.stringify(TERMINAL)})?.getAttribute("data-terminal-output") ?? ""`,
  );
}

async function enterTerminalCommand(page: Page, command: string): Promise<void> {
  await page.evaluate(
    `(() => {
      const input = document.querySelector(${JSON.stringify(`${TERMINAL_HOST} .xterm-helper-textarea`)});
      if (!(input instanceof HTMLTextAreaElement)) throw new Error("terminal input is unavailable");
      input.focus();
      input.dispatchEvent(new InputEvent("input", {
        data: ${JSON.stringify(command)},
        inputType: "insertText",
        bubbles: true,
        cancelable: true,
      }));
      const keyDown = new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(keyDown, "keyCode", { value: 13 });
      input.dispatchEvent(keyDown);
      const keyUp = new KeyboardEvent("keyup", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(keyUp, "keyCode", { value: 13 });
      input.dispatchEvent(keyUp);
      return true;
    })()`,
  );
}

async function waitForPrompt(page: Page): Promise<void> {
  const tail = async () => (await terminalOutput(page)).trimEnd().slice(-160);
  const deadline = Date.now() + 150_000;
  let prompt = await tail();
  while (!PROMPT.test(prompt) && Date.now() < deadline) {
    await enterTerminalCommand(page, "");
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    prompt = await tail();
  }
  expect(prompt).toMatch(PROMPT);
}

async function echoes(page: Page, marker: string): Promise<void> {
  await enterTerminalCommand(page, `echo ${marker}`);
  await expect
    .poll(async () => (await terminalOutput(page)).split(marker).length - 1, { timeout: 30_000 })
    .toBeGreaterThanOrEqual(2);
}

async function openViewportMenu(page: Page): Promise<void> {
  const opened = await page.evaluate<boolean>(
    `(() => {
      const host = document.querySelector(${JSON.stringify(TERMINAL_HOST)});
      if (!host) return false;
      const rect = host.getBoundingClientRect();
      host.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: Math.round(rect.left + rect.width / 2),
        clientY: Math.round(rect.top + rect.height / 2),
      }));
      return true;
    })()`,
  );
  expect(opened).toBe(true);
  await expect(page.locator(VIEWPORT_MENU)).toBeVisible();
}

async function chooseViewportItem(page: Page, label: string): Promise<void> {
  await openViewportMenu(page);
  const chosen = await page.evaluate<boolean>(
    `(() => {
      const item = Array.from(document.querySelectorAll(${JSON.stringify(`${VIEWPORT_MENU} [role="menuitem"]`)}))
        .find((entry) => entry.textContent.trim().startsWith(${JSON.stringify(label)}));
      if (!(item instanceof HTMLElement) || item.getAttribute("aria-disabled") === "true") return false;
      item.click();
      return true;
    })()`,
  );
  expect(chosen).toBe(true);
  await expect(page.locator(VIEWPORT_MENU)).toHaveCount(0);
}

async function terminalUnderAssistant(page: Page): Promise<boolean> {
  return page.evaluate<boolean>(
    `(() => {
      const terminal = document.querySelector('[data-panel][id="terminal"]');
      return Boolean(terminal?.parentElement?.querySelector(':scope > [data-panel][id="assistant"]'));
    })()`,
  );
}

async function runCommand(page: Page, query: string, label: string): Promise<void> {
  await pressGlobal(page, "k", { meta: true });
  await fillCommandPalette(page, query);
  await chooseCommandPaletteItem(page, label);
}

async function triggerTerminalShortcut(page: Page): Promise<void> {
  const nativeMenu = await page.evaluate<boolean>(
    `Boolean(window.__TAURI_INTERNALS__) && /Mac/.test(navigator.platform)`,
  );
  if (nativeMenu) {
    await page.evaluate(
      `window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "menu://toggle-terminal",
        payload: null,
      }).then(() => true)`,
    );
    return;
  }
  await pressGlobal(page, "`", { ctrl: true });
}

test("the terminal dock starts closed and its toggle is in the top toolbar", async ({
  tauriPage,
}) => {
  await expect(tauriPage.locator(TERMINAL_TOGGLE)).toHaveCount(0);

  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
  await expect(tauriPage.locator(TERMINAL)).not.toBeVisible();
  await expect(tauriPage.locator(TERMINAL_TOGGLE)).toBeVisible();
  await expect(tauriPage.locator('[data-testid="rail-browser-toggle"]')).toHaveCount(0);

  await openRailTab(tauriPage, "Source Control");
  await expect(
    tauriPage.locator('[data-tour="project-sidebar"] [aria-label="Source Control"]'),
  ).toBeVisible();

  expect(await tauriPage.getAttribute(TERMINAL_TOGGLE, "aria-label")).toBe("Terminal");
  expect(await tauriPage.getAttribute(TERMINAL_TOGGLE, "aria-pressed")).toBe("false");
  expect(await tauriPage.getAttribute(TERMINAL_TOGGLE, "aria-keyshortcuts")).toBe("Control+`");
});

test("the real terminal opens, echoes, and exits cleanly", async ({
  tauriPage,
}) => {
  // The prompt nudge alone may take 150s on a cold Windows runner, and the
  // echo and exit phases follow it.
  test.setTimeout(300_000);
  await tauriPage.evaluate(`(() => {
    window.__e2eTerminalEvents = [];
    return true;
  })()`);
  await stopProjectTerminals(tauriPage, "E2E Doc");
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });

  const sessionOpenState = () =>
    tauriPage.evaluate<string>(`(window.__e2eTerminalEvents ?? [])
      .filter((entry) => /^(open|attach):/u.test(entry))
      .join(",") || "none"`);
  await expect(tauriPage.locator(TERMINAL)).not.toBeVisible();
  await expect.poll(() => projectTerminalCount(tauriPage, "E2E Doc"), { timeout: 60_000 }).toBe(1);
  await expect(tauriPage.locator(`${TERMINAL_HOST} .xterm-helper-textarea`)).toHaveCount(0);
  await tauriPage.click(TERMINAL_TOGGLE);
  await expect(tauriPage.locator(TERMINAL)).toBeVisible();
  await expect.poll(sessionOpenState, { timeout: 60_000 }).toMatch(/^attach:ok:/u);
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(1);
  await expect(tauriPage.locator(`${TERMINAL_HOST} .xterm-helper-textarea`)).toHaveCount(1);
  await expect(tauriPage.getByTestId("dock-terminal-loading")).toHaveCount(0);
  // Return the channel breadcrumbs plus the buffer tail so a failure names
  // the stage that broke: open error, no output at all, or a promptless
  // shell. The tail stays last so the end anchor still matches the prompt.
  // A cold Windows shell start on a busy CI runner can take minutes, so keep
  // nudging with Enter until a prompt paints.
  const promptState = () =>
    tauriPage.evaluate<string>(`(() => {
      const events = (window.__e2eTerminalEvents ?? []).join(",");
      const host = document.querySelector('[data-terminal-output]');
      const tail = (host?.dataset.terminalOutput ?? "").trimEnd().slice(-160);
      return "events[" + events + "] tail:" + tail;
    })()`);
  const promptPattern = /[$#%>❯➜]\s*$/u;
  const promptDeadline = Date.now() + 150_000;
  let prompt = await promptState();
  while (!promptPattern.test(prompt) && Date.now() < promptDeadline) {
    await enterTerminalCommand(tauriPage, "");
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    prompt = await promptState();
  }
  expect(prompt).toMatch(promptPattern);

  await enterTerminalCommand(tauriPage, "echo e2e-terminal-ok");
  await expect
    .poll(
      async () => (await terminalOutput(tauriPage)).split("e2e-terminal-ok").length - 1,
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(2);

  await enterTerminalCommand(tauriPage, "echo still-alive");
  await expect
    .poll(
      async () => (await terminalOutput(tauriPage)).split("still-alive").length - 1,
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(2);
  expect(await terminalOutput(tauriPage)).toContain("e2e-terminal-ok");

  const output = await terminalOutput(tauriPage);
  await enterTerminalCommand(tauriPage, "exit");
  await expect
    .poll(
      () =>
        tauriPage.evaluate<string>(
          `(window.__e2eTerminalEvents ?? [])
            .filter((entry) => entry.startsWith("exit"))
            .join(",") || "none"`,
        ),
      { timeout: 15_000 },
    )
    .not.toBe("none");
  await expect(tauriPage.getByTestId("dock-terminal-early-exit")).toHaveCount(0);
  await expect(tauriPage.locator(TERMINAL)).not.toBeVisible({ timeout: 15_000 });
  await expect(tauriPage.locator(`${TERMINAL_HOST} .xterm`)).toHaveCount(0, {
    timeout: 15_000,
  });
  await expect(tauriPage.locator(TERMINAL_TOGGLE)).toHaveAttribute("aria-pressed", "false");
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(0);
  expect(output).not.toContain("The shell could not start");
  expect(output).not.toContain("The shell could not accept input");
  expect(output).not.toContain("The terminal could not resize");
});

test("a second terminal opens active, takes a name, and closes back to one tab", async ({
  tauriPage,
}) => {
  test.setTimeout(120_000);
  await openTerminalDock(tauriPage);

  await tauriPage.click(NEW_TERMINAL);
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(2);
  await expect(tauriPage.locator(TERMINAL_LIST)).toBeVisible();
  await expect(tauriPage.locator(terminalTab(2))).toHaveText("Terminal 2");
  await expect(tauriPage.locator(terminalTab(2))).toHaveAttribute("data-active", "true");
  await expect(tauriPage.locator(terminalTab(1))).toHaveAttribute("data-active", "false");
  await expect(tauriPage.locator(TERMINAL)).toBeVisible();
  await expect(tauriPage.locator(`${TERMINAL_HOST} .xterm-helper-textarea`)).toHaveCount(1);
  await expect
    .poll(() => openedSessionCount(tauriPage), { timeout: 60_000 })
    .toBeGreaterThanOrEqual(2);

  await tauriPage.dblclick(terminalTab(2));
  await tauriPage.fill('[aria-label="Terminal title"]', "Build");
  await tauriPage.press('[aria-label="Terminal title"]', "Enter");
  await expect(tauriPage.locator('[aria-label="Terminal title"]')).toHaveCount(0);
  await expect(tauriPage.locator(terminalTab(2))).toHaveText("Build");
  await expect(tauriPage.locator(terminalTab(2))).toHaveAttribute("data-active", "true");
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(2);

  await tauriPage.click('[aria-label="Close Build"]');
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(1);
  await expect(tauriPage.locator(TERMINAL_LIST)).toHaveCount(0);
  await expect(tauriPage.locator(terminalTab(1))).toHaveAttribute("data-active", "true");
  await expect(tauriPage.locator(TERMINAL)).toBeVisible();
  await expect(tauriPage.locator(TERMINAL_TOGGLE)).toHaveAttribute("aria-pressed", "true");
});

test("the row menu closes every other terminal", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  await openTerminalDock(tauriPage);

  await tauriPage.click(NEW_TERMINAL);
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(2);
  await tauriPage.click(NEW_TERMINAL);
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(3);
  await expect
    .poll(() => openedSessionCount(tauriPage), { timeout: 60_000 })
    .toBeGreaterThanOrEqual(2);

  const opened = await tauriPage.evaluate<boolean>(
    `(() => {
      const tab = document.querySelector(${JSON.stringify(`${TERMINAL_TAB}[data-session-index="2"]`)});
      if (!tab) return false;
      const rect = tab.getBoundingClientRect();
      tab.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: Math.round(rect.left + rect.width / 2),
        clientY: Math.round(rect.bottom),
      }));
      return true;
    })()`,
  );
  expect(opened).toBe(true);
  await expect(tauriPage.locator(TAB_MENU)).toBeVisible();

  await tauriPage.click(`${TAB_MENU} [data-testid="dock-terminal-menu-close-menu"]`);
  await tauriPage.click('[data-testid="dock-terminal-menu-close-others"]');
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(1);
  await expect(tauriPage.locator(terminalTab(2))).toHaveAttribute("data-active", "true");
  await expect(tauriPage.locator(TERMINAL)).toBeVisible();
  await expect(tauriPage.locator(TERMINAL_TOGGLE)).toHaveAttribute("aria-pressed", "true");
});

test("the new terminal button stops at ten terminals", async ({ tauriPage }) => {
  test.setTimeout(180_000);
  await openTerminalDock(tauriPage);

  for (let count = 1; count < TERMINAL_LIMIT; count += 1) {
    await tauriPage.click(NEW_TERMINAL);
    await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(count + 1);
  }
  await expect(tauriPage.locator(terminalTab(TERMINAL_LIMIT))).toHaveAttribute(
    "data-active",
    "true",
  );
  await expect(tauriPage.locator(NEW_TERMINAL)).toHaveAttribute("aria-disabled", "true");
  await expect(tauriPage.locator(`${TERMINAL_HOST} .xterm-helper-textarea`)).toHaveCount(1);
  await expect
    .poll(() => openedSessionCount(tauriPage), { timeout: 60_000 })
    .toBeGreaterThanOrEqual(2);
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(TERMINAL_LIMIT);

  await tauriPage.click(`[aria-label="Close Terminal ${TERMINAL_LIMIT}"]`);
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(TERMINAL_LIMIT - 1);
  await expect(tauriPage.locator(NEW_TERMINAL)).not.toHaveAttribute("aria-disabled", "true");
});

test("a side by side split runs two shells and dissolves when one closes", async ({ tauriPage }) => {
  test.setTimeout(300_000);
  await openTerminalDock(tauriPage);
  await waitForPrompt(tauriPage);

  await tauriPage.click(SPLIT_SIDE_BY_SIDE);
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(2);
  await expect(tauriPage.locator(SPLIT_GROUP)).toHaveCount(1);
  await expect(tauriPage.locator(terminalTab(2))).toHaveAttribute("data-active", "true");
  await expect(tauriPage.locator('[data-testid="dock-terminal-host-inactive"] .xterm-helper-textarea')).toHaveCount(1);
  await waitForPrompt(tauriPage);
  await echoes(tauriPage, "e2e-split-right");

  await tauriPage.click(terminalTab(1));
  await expect(tauriPage.locator(terminalTab(1))).toHaveAttribute("data-active", "true");
  await echoes(tauriPage, "e2e-split-left");
  expect(await terminalOutput(tauriPage)).not.toContain("e2e-split-right");

  await tauriPage.click('[aria-label="Close Terminal 1"]');
  await expect(tauriPage.locator(TERMINAL_TAB)).toHaveCount(1);
  await expect(tauriPage.locator(SPLIT_GROUP)).toHaveCount(0);
  await expect(tauriPage.locator(terminalTab(2))).toHaveAttribute("data-active", "true");
  expect(await terminalOutput(tauriPage)).toContain("e2e-split-right");
});

test("the palette moves the terminal under the assistant and back", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  await openTerminalDock(tauriPage);
  await openAssistant(tauriPage);
  expect(await terminalUnderAssistant(tauriPage)).toBe(false);

  try {
    await runCommand(tauriPage, "terminal under", "Move the terminal under the assistant");
    await expect.poll(() => terminalUnderAssistant(tauriPage), { timeout: 10_000 }).toBe(true);
    await expect(tauriPage.locator(TERMINAL)).toBeVisible();
  } finally {
    await runCommand(tauriPage, "terminal bottom edge", "Move the terminal to the bottom edge");
  }
  await expect.poll(() => terminalUnderAssistant(tauriPage), { timeout: 10_000 }).toBe(false);
});

test("Add to chat puts the selected output in the composer as a terminal chip", async ({ tauriPage }) => {
  test.setTimeout(300_000);
  const server = await startMockAiServer();
  try {
    await tauriPage.evaluate(`(() => {
      window.__e2eTerminalEvents = [];
      return true;
    })()`);
    await stopProjectTerminals(tauriPage, "E2E Doc");
    await openProject(tauriPage, "E2E Doc");
    await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });
    const connected = await tauriPage.evaluate<boolean>(
      `window.__aiConnect?.("ollama", ${JSON.stringify(server.url)}, "llama3.2") ?? false`,
    );
    expect(connected, "__aiConnect devtools hook must be present").toBe(true);
    await tauriPage.click(TERMINAL_TOGGLE);
    await expect(tauriPage.locator(TERMINAL)).toBeVisible();
    await waitForPrompt(tauriPage);
    await echoes(tauriPage, "e2e-chip-output");

    await chooseViewportItem(tauriPage, "Select all");
    await chooseViewportItem(tauriPage, "Add to chat");

    const chip = tauriPage.locator('[data-testid="composer-context-chip"]');
    await expect(chip).toHaveCount(1, { timeout: 15_000 });
    await expect(chip).toContainText("Terminal 1,");
  } finally {
    await server.close();
  }
});

test("the configured terminal shortcut route toggles its dock", async ({ tauriPage }) => {
  await openProject(tauriPage, "E2E Doc");
  await expect(tauriPage.locator(".cm-content")).toBeVisible({ timeout: 20_000 });

  await triggerTerminalShortcut(tauriPage);
  await expect(tauriPage.locator(TERMINAL)).toBeVisible({ timeout: 10_000 });
  await triggerTerminalShortcut(tauriPage);
  await expect(tauriPage.locator(TERMINAL)).not.toBeVisible({ timeout: 10_000 });
});

async function selectTerminalAppearanceTab(page: Page): Promise<void> {
  const selector = '[data-testid="appearance-tab-terminal"]';
  await page.waitForFunction(`!!document.querySelector(${JSON.stringify(selector)})`, 15_000);
  // Radix tab triggers activate on focus or keydown, never on a synthetic
  // click, so drive both on every poll tick until the tab reports active.
  await page.waitForFunction(
    `(() => {
      const tab = document.querySelector(${JSON.stringify(selector)});
      if (!(tab instanceof HTMLElement)) return false;
      if (tab.getAttribute("data-state") !== "active") {
        tab.focus();
        tab.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
        );
      }
      return tab.getAttribute("data-state") === "active";
    })()`,
    10_000,
  );
}

async function pickOption(page: Page, triggerSelector: string, optionText: string): Promise<void> {
  await page.waitForFunction(`!document.querySelector('[role="listbox"][data-state="closed"]')`, 5_000);
  await page.click(triggerSelector);
  const optionSelector = `[role="listbox"][data-state="open"] [role="option"][data-label=${JSON.stringify(optionText)}]`;
  await page.waitForFunction(`!!document.querySelector(${JSON.stringify(optionSelector)})`, 5_000);
  await page.evaluate(
    `document.querySelector(${JSON.stringify(optionSelector)})?.scrollIntoView({ block: "nearest" })`,
  );
  await page.click(optionSelector);
}

test("terminal font size and color theme apply to the open terminal", async ({ tauriPage }) => {
  test.setTimeout(90_000);
  await openTerminalDock(tauriPage);
  await expect(tauriPage.locator(`${TERMINAL} .xterm`)).toHaveCount(1, { timeout: 30_000 });
  const before = await tauriPage.evaluate<{ fontSize: number; theme: string }>(
    `import("/src/store/settings.ts").then(({ useSettingsStore }) => {
      const state = useSettingsStore.getState();
      return { fontSize: state.terminalFontSize, theme: state.terminalColorTheme };
    })`,
  );

  try {
    await openSettings(tauriPage, "appearance");
    await selectTerminalAppearanceTab(tauriPage);
    await pickOption(tauriPage, '[role="combobox"][aria-label="Terminal font size"]', "18px");
    await pickOption(
      tauriPage,
      '[role="combobox"][aria-label="Terminal color theme"]',
      "Light · light",
    );
    await expect
      .poll(
        () =>
          tauriPage.evaluate<{ fontSize: number; theme: string }>(
            `import("/src/store/settings.ts").then(({ useSettingsStore }) => {
              const state = useSettingsStore.getState();
              return { fontSize: state.terminalFontSize, theme: state.terminalColorTheme };
            })`,
          ),
        { timeout: 5_000 },
      )
      .toEqual({ fontSize: 18, theme: "light" });
    await expect(tauriPage.locator(TERMINAL)).toHaveAttribute("data-terminal-font-size", "18");
    await expect(tauriPage.locator(TERMINAL)).toHaveAttribute("data-terminal-color-theme", "light");
    await expect
      .poll(
        () =>
          tauriPage.evaluate<string>(
            `getComputedStyle(document.querySelector(${JSON.stringify(TERMINAL)})).backgroundColor`,
          ),
        { timeout: 5_000 },
      )
      .toBe("rgb(255, 255, 255)");
    await tauriPage.click('[aria-label="Close settings"]');
  } finally {
    await tauriPage.evaluate(
      `import("/src/store/settings.ts").then(({ useSettingsStore }) => {
        const state = useSettingsStore.getState();
        state.setTerminalFontSize(${JSON.stringify(before.fontSize)});
        state.setTerminalColorTheme(${JSON.stringify(before.theme)});
        return true;
      })`,
    );
  }
  await expect(tauriPage.locator(TERMINAL)).toHaveAttribute(
    "data-terminal-font-size",
    String(before.fontSize),
  );
  await expect(tauriPage.locator(TERMINAL)).toHaveAttribute(
    "data-terminal-color-theme",
    before.theme,
  );
});
