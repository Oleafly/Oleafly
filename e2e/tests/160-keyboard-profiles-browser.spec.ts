import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test, webkit } from "@playwright/test";
import { harnessCalls, openHarnessPage } from "../harness-page";

const settings = JSON.parse(readFileSync(join(process.cwd(), "src/i18n/locales/en/settings.json"), "utf8"));
const S = settings.shortcuts;

interface Keys {
  fixture: { picked: { name: string; text: string } | null };
  text: () => string;
  selected: () => string | null;
  restore: () => void;
  select: (needle: string, caret?: boolean) => void;
  binding: (id: string) => { key: string };
}
declare global {
  interface Window {
    __keys: Keys;
  }
}

const BODY = "alpha beta\ngamma\n";
const PLATFORMS = [
  { name: "Windows", platform: "Win32", mod: "Control" },
  { name: "Linux", platform: "Linux x86_64", mod: "Control" },
  { name: "macOS", platform: "MacIntel", mod: "Meta" },
] as const;

async function open(page: Page, query = "") {
  await openHarnessPage(page, "keyboard-profiles-harness", query, { width: 1000, height: 1100 });
  await expect(page.locator(".cm-content")).toBeVisible();
}

async function choose(page: Page, name: string) {
  await page.getByTestId("keymap-profile-trigger").click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
  await expect(page.getByTestId("keymap-profile-trigger")).toHaveText(name);
  await expect(page.getByRole("menu")).toHaveCount(0);
}

async function menu(page: Page, item: string) {
  await page.getByTestId("keymap-profile-trigger").click();
  await page.getByRole("menuitem", { name: item }).click();
}

const body = (page: Page) =>
  page.evaluate(() => window.__keys.text().split("\\begin{document}\n").at(-1)?.split("\\end{document}")[0] ?? "");

async function press(page: Page, key: string, needle: string, caret = false) {
  await page.evaluate(([text, end]) => {
    window.__keys.restore();
    window.__keys.select(text as string, end as boolean);
  }, [needle, caret] as const);
  await page.keyboard.press(key);
}

async function expectWrites(page: Page, key: string, needle: string, expected: string | RegExp) {
  await press(page, key, needle);
  const result = expect.poll(() => body(page), { message: key });
  if (typeof expected === "string") await result.toBe(expected);
  else await result.toMatch(expected);
}

const wrapped = (text: string) => BODY.replace("beta", text);

const SHARED: readonly (readonly [string, string])[] = [
  ["Shift+M", wrapped("$beta$")],
  ["Shift+D", wrapped("_{beta}")],
  ["Shift+E", wrapped("\\emph{beta}")],
  ["Shift+T", wrapped("\\texttt{beta}")],
  ["Shift+C", wrapped("\\textsc{beta}")],
  ["Shift+A", wrapped("\\textsf{beta}")],
  ["Shift+L", wrapped("\\left beta")],
  ["Shift+R", wrapped("\\right beta")],
  ["Shift+I", wrapped("\\item beta")],
  ["Shift+F", wrapped("\\dfrac{beta}{denominator}")],
  ["Shift+N", wrapped("\\begin{equation}\n  beta\n\\end{equation}\n")],
  ["Enter", wrapped("\\\\\nbeta")],
];

async function writesAsBothEditorsDo(page: Page, platform: string, mod: string) {
  for (const [key, expected] of SHARED) await expectWrites(page, `${mod}+${key}`, "beta", expected);
  // On a Mac, Option with a letter types a character, so these two take Command as well.
  const alt = mod === "Meta" ? "Meta+Alt+Shift" : "Alt+Shift";
  await expectWrites(page, `${alt}+M`, "beta", wrapped("\\[ beta \\]"));
  await expectWrites(page, `${alt}+F`, "beta", wrapped("\\frac{beta}{denominator}"));
  // GTK keeps Ctrl+Shift+U for typing a character by its code.
  const superscript = platform.startsWith("Linux") ? "Control+Alt+U" : `${mod}+Shift+U`;
  await expectWrites(page, superscript, "beta", wrapped("^{beta}"));
  const root = mod === "Meta" ? "Control+Shift+Q" : `${mod}+Shift+Q`;
  await expectWrites(page, root, "beta", wrapped("\\sqrt{beta}"));
}

async function nameNewProfile(page: Page) {
  await open(page);
  await menu(page, S.profiles.saveAs);
  const field = page.getByRole("dialog", { name: S.profiles.saveTitle }).getByRole("textbox");
  await field.fill("");
  return field;
}

async function expectSavedByEnter(page: Page, name: string) {
  await expect(page.getByRole("dialog", { name: S.profiles.saveTitle }).getByRole("textbox")).toHaveValue(name);
  await expect(page.getByTestId("keymap-profile-trigger")).toHaveText("Oleafly");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("keymap-profile-trigger")).toHaveText(name);
}

function describeKeys(engine: string, newPage: () => Promise<Page>) {
  for (const { name, platform, mod } of PLATFORMS) {
    test(`TeXstudio's keys write what TeXstudio writes on ${name} (${engine})`, async () => {
      const page = await newPage();
      await open(page, `platform=${encodeURIComponent(platform)}`);
      await choose(page, "TeXstudio");
      await writesAsBothEditorsDo(page, platform, mod);
      await expectWrites(page, `${mod}+K`, "beta", "gamma\n");
      await expectWrites(page, `${mod}+T`, "beta", "% alpha beta\ngamma\n");
      await page.keyboard.press(`${mod}+U`);
      await expect.poll(() => page.evaluate(() => window.__keys.text())).toContain("\nalpha beta\n");
      await expectWrites(page, `${mod}+E`, "gamma", "alpha beta\n\\begin{env}\ngamma\n\\end{env}\n");
      await page.close();
    });

    test(`Texmaker's keys write what Texmaker writes on ${name} (${engine})`, async () => {
      const page = await newPage();
      await open(page, `platform=${encodeURIComponent(platform)}`);
      await choose(page, "Texmaker");
      await writesAsBothEditorsDo(page, platform, mod);
      await expectWrites(page, `${mod}+Shift+S`, "beta", wrapped("\\textsl{beta}"));
      await expectWrites(page, `${mod}+T`, "beta", "% alpha beta\ngamma\n");
      await page.keyboard.press(`${mod}+U`);
      await expect.poll(() => page.evaluate(() => window.__keys.text())).toContain("\nalpha beta\n");
      await expectWrites(page, `${mod}+Shift+Period`, "beta", /^ +alpha beta\ngamma\n$/u);
      await page.keyboard.press(`${mod}+Shift+Comma`);
      await expect.poll(() => page.evaluate(() => window.__keys.text())).toContain("\nalpha beta\n");
      await page.close();
    });
  }

  test(`with nothing selected the cursor waits where the text goes (${engine})`, async () => {
    const page = await newPage();
    await open(page, "platform=Win32");
    await choose(page, "TeXstudio");
    await press(page, "Control+Shift+M", "beta", true);
    await page.keyboard.type("x+y");
    await expect.poll(() => page.evaluate(() => window.__keys.text())).toContain("alpha beta$x+y$\n");
    await press(page, "Alt+Shift+F", "beta", true);
    await page.keyboard.type("a");
    await page.keyboard.press("Tab");
    await page.keyboard.type("b");
    await expect.poll(() => page.evaluate(() => window.__keys.text())).toContain("alpha beta\\frac{a}{b}\n");
    await page.keyboard.press("Control+Z");
    await page.close();
  });

  test(`Oleafly's own keys are back as soon as its profile is (${engine})`, async () => {
    const page = await newPage();
    await open(page, "platform=Win32");
    await choose(page, "TeXstudio");
    await choose(page, "Oleafly");
    await expectWrites(page, "Control+Shift+K", "beta", "gamma\n");
    await expectWrites(page, "Control+Shift+M", "beta", BODY);
    await expectWrites(page, "Control+Shift+D", "beta", wrapped("betabeta"));
    await page.close();
  });
}

test.describe("keyboard profiles", () => {
  test.describe("in Chromium", () => {
    let make: () => Promise<Page>;
    test.beforeEach(({ context }) => {
      make = () => context.newPage();
    });
    describeKeys("Chromium", () => make());
  });

  test.describe("in WebKit", () => {
    let browser: Browser;
    test.beforeAll(async () => {
      browser = await webkit.launch();
    });
    test.afterAll(() => browser.close());
    describeKeys("WebKit", () => browser.newPage());

    test("keeps the name dialog open for an input method's Enter and Escape, as a Mac sends them", async () => {
      const page = await browser.newPage();
      const field = await nameNewProfile(page);
      await field.fill("论文");
      await field.evaluate((element) => {
        for (const key of ["Escape", "Enter"]) {
          element.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, keyCode: 229, bubbles: true, cancelable: true }));
        }
      });
      await expectSavedByEnter(page, "论文");
      await page.close();
    });
  });

  test("keeps changes to a built-in profile, marks it, and can put it back", async ({ page }) => {
    await open(page, "platform=Win32");
    await choose(page, "TeXstudio");
    await expect(page.getByTestId("keymap-profile-edited")).toHaveCount(0);
    const row = page.getByTestId("shortcut-row-recompile");
    await row.getByRole("button", { name: /^Edit / }).click();
    await page.keyboard.press("F4");
    await expect(row).toContainText("F4");
    await expect(page.getByTestId("keymap-profile-edited")).toBeVisible();

    await choose(page, "Texmaker");
    await expect(row).toContainText("F1");
    await page.getByTestId("keymap-profile-trigger").click();
    await expect(page.getByRole("menuitemradio", { name: /^TeXstudio/ })).toContainText("[edited]");
    await page.getByRole("menuitemradio", { name: /^TeXstudio/ }).click();
    await expect(row).toContainText("F4");

    await menu(page, S.profiles.undoChanges);
    await page.getByRole("alertdialog").getByRole("button", { name: settings.reset.button }).click();
    await expect(row).toContainText("F5");
    await expect(page.getByTestId("keymap-profile-edited")).toHaveCount(0);
  });

  test("stays on one line with the tabs however little room there is, and drops its label first", async ({ page }) => {
    await open(page, "platform=Win32&notes=1");
    const at = (width: number) =>
      page.setViewportSize({ width, height: 900 }).then(() =>
        page.evaluate(() => {
          const box = (selector: string) => (document.querySelector(selector) as Element).getBoundingClientRect();
          const [tabs, picker, trigger, label] = ["[role=tablist]", "[data-testid=keymap-profile]", "[data-testid=keymap-profile-trigger]", "[data-testid=keymap-profile-label]"].map(box);
          const row = box("[data-testid=shortcut-row-recompile]");
          return {
            sameLine: Math.abs(tabs.top + tabs.height / 2 - trigger.top - trigger.height / 2) < 1.5,
            apart: trigger.left >= tabs.right,
            lineUp: Math.abs(trigger.right - row.right) < 1.5,
            label: label.top < picker.bottom,
          };
        }),
      );
    const kept = { sameLine: true, apart: true, lineUp: true };
    expect(await at(1000)).toEqual({ ...kept, label: true });
    for (const width of [680, 560, 420]) expect(await at(width), `${width}px`).toEqual({ ...kept, label: false });
  });

  test("offers to move a key that another action uses", async ({ page }) => {
    await open(page, "platform=Win32");
    const row = page.getByTestId("shortcut-row-recompile");
    const palette = page.getByTestId("shortcut-row-commandPalette");
    await row.getByRole("button", { name: /^Edit / }).click();
    await page.keyboard.press("Control+K");
    await expect(row.getByRole("alert")).toHaveText("Already assigned to Command palette.");
    await expect(row.getByRole("button", { name: /^Recording / })).toHaveText("Ctrl+K");
    await page.keyboard.press("Tab");
    await expect(row.getByRole("button", { name: S.conflicts.useHere })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(row.getByRole("alert")).toHaveCount(0);
    await expect(row).toContainText("Enter");
    await expect(palette).toContainText("K");

    await row.getByRole("button", { name: /^Edit / }).click();
    await page.keyboard.press("Control+K");
    await row.getByRole("button", { name: S.conflicts.useHere }).click();
    await expect(row).toContainText("K");
    await expect(palette).toContainText(S.application.unbound);
    await palette.getByRole("button", { name: /^Reset / }).click();
    await expect(page.getByTestId("key-conflicts")).toContainText("Ctrl+K");
    await page.getByTestId("key-conflicts").getByRole("button", { name: "Keep Command palette" }).click();
    await expect(page.getByTestId("key-conflicts")).toHaveCount(0);
    await expect(row).toContainText(S.application.unbound);
  });

  test("saves, renames and deletes a profile of your own", async ({ page }) => {
    await open(page, "platform=Win32");
    await choose(page, "TeXstudio");
    await menu(page, S.profiles.saveAs);
    const dialog = page.getByRole("dialog", { name: S.profiles.saveTitle });
    await dialog.getByRole("textbox").fill("Texmaker");
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("alert")).toHaveText("There is already a profile called Texmaker.");
    await dialog.getByRole("textbox").fill("Thesis keys");
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("keymap-profile-trigger")).toHaveText("Thesis keys");
    await page.getByTestId("keymap-profile-trigger").hover();
    await expect(page.getByRole("tooltip")).toContainText("based on TeXstudio");

    await menu(page, S.profiles.rename);
    await page.getByRole("textbox", { name: S.profiles.name }).fill("My keys");
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    await expect(page.getByTestId("keymap-profile-trigger")).toHaveText("My keys");

    await page.reload();
    await expect(page.getByTestId("keymap-profile-trigger")).toHaveText("My keys");
    await expect(page.getByTestId("shortcut-row-recompile")).toContainText("F5");

    await menu(page, S.profiles.delete);
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByTestId("keymap-profile-trigger")).toHaveText("TeXstudio");
  });

  test("names a profile in Chinese, where Enter and Escape belong to the input method until the word is in", async ({ page }) => {
    const field = await nameNewProfile(page);
    const session = await page.context().newCDPSession(page);
    const compose = (text: string) =>
      session.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    const usedKey = (key: string) =>
      session.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: key, windowsVirtualKeyCode: 229 });

    await compose("lun");
    await usedKey("Escape");
    await compose("");
    await expect(field).toHaveValue("");
    await compose("lunwen");
    await usedKey("Enter");
    await session.send("Input.insertText", { text: "论文" });
    await expectSavedByEnter(page, "论文");
  });

  test("exports a profile that imports again as it was", async ({ page }) => {
    await open(page, "platform=Win32");
    await choose(page, "Texmaker");
    await page.getByTestId("shortcut-row-recompile").getByRole("button", { name: /^Edit / }).click();
    await page.keyboard.press("F4");
    await menu(page, S.profiles.export);
    await expect.poll(() => harnessCalls(page, "write_bytes_file")).toHaveLength(1);
    const [write] = await harnessCalls(page, "write_bytes_file");
    const text = Buffer.from(String(Object.values(write).find((value) => typeof value === "string" && !value.includes(":"))), "base64").toString("utf8");
    expect(JSON.parse(text)).toEqual({
      type: "oleafly-keyboard-profile",
      version: 1,
      name: "Texmaker",
      basedOn: "texmaker",
      shortcuts: { recompile: "F4" },
      editorKeys: {},
    });

    await choose(page, "Oleafly");
    await page.evaluate((file) => {
      window.__keys.fixture.picked = { name: "shared.keys.json", text: file };
    }, text);
    await menu(page, S.profiles.importFile);
    await expect(page.getByTestId("keymap-profile-trigger")).toHaveText("Texmaker 2");
    await expect(page.getByTestId("shortcut-row-recompile")).toContainText("F4");
    await expect(page.getByTestId("shortcut-row-compileOnly")).toContainText("F6");

    await page.evaluate(() => {
      window.__keys.fixture.picked = { name: "notes.json", text: '{"hello":1}' };
    });
    await menu(page, S.profiles.importFile);
    await expect(page.getByText("notes.json isn't a keyboard profile or a VS Code keybindings file.")).toBeVisible();
    await expect(page.getByTestId("keymap-profile-trigger")).toHaveText("Texmaker 2");
  });

  test("turns a picked VS Code keybindings file into a profile after showing them", async ({ page }) => {
    await open(page, "platform=Win32");
    await page.evaluate(() => {
      window.__keys.fixture.picked = {
        name: "VS Code.json",
        text: `// Place your key bindings in this file
        [
          { "key": "ctrl+alt+b", "command": "latex-workshop.build", "when": "editorLangId == 'latex'" },
          { "key": "ctrl+shift+m", "command": "latex-workshop.shortcut.texttt" },
          { "key": "ctrl+b", "command": "editor.action.deleteLines" },
          { "key": "ctrl+k ctrl+c", "command": "editor.action.addCommentLine" },
          { "key": "ctrl+shift+g", "command": "workbench.view.scm" },
        ]`,
      };
    });
    await menu(page, S.profiles.importVscode);
    const dialog = page.getByTestId("vscode-import");
    await expect(dialog.getByTestId("vscode-import-submit")).toBeDisabled();
    await dialog.getByRole("button", { name: S.vscode.chooseFile }).click();
    await expect(dialog.getByRole("listitem")).toHaveCount(3);
    await expect(dialog).toContainText("Delete line");
    await dialog.getByRole("button", { name: /2 shortcuts can't be imported/ }).click();
    await expect(dialog).toContainText(S.vscode.reasons.keySequence);
    await expect(dialog).toContainText(S.vscode.reasons.unknownCommand);
    await dialog.getByTestId("vscode-import-submit").click();
    await expect(dialog).toHaveCount(0);

    await expect(page.getByTestId("keymap-profile-trigger")).toHaveText("VS Code");
    await expect(page.getByTestId("shortcut-row-recompile")).toContainText("CtrlAltB");
    await expect(page.getByTestId("shortcut-row-toggleSidebar")).toContainText(S.application.unbound);
    await expect(page.getByTestId("shortcut-row-toggleAssistant")).toContainText(S.application.unbound);
    await expect(page.getByTestId("key-conflicts")).toHaveCount(0);
    await expectWrites(page, "Control+B", "beta", "gamma\n");
  });

  test("says so when a picked VS Code file has nothing to bring over", async ({ page }) => {
    await open(page, "platform=Win32");
    await menu(page, S.profiles.importVscode);
    const dialog = page.getByTestId("vscode-import");
    await expect(dialog).toContainText(S.vscode.missing);
    await expect(page.locator('[data-empty-art="shortcuts"] rect').first()).toBeVisible();
    await expect(dialog.getByTestId("vscode-import-submit")).toBeDisabled();
    await page.evaluate(() => {
      window.__keys.fixture.picked = { name: "keybindings.json", text: "[]" };
    });
    await dialog.getByRole("button", { name: S.vscode.chooseFile }).click();
    await expect(dialog).toContainText(S.vscode.nothing);
    await expect(dialog.getByTestId("vscode-import-submit")).toBeDisabled();
  });
});
