import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import type { AcpSnapshot } from "../../src/lib/acp";
import { acp, askAgent, fixtureAgent } from "../acp-fixture";
import { test, expect } from "../fixtures";
import {
  caretIn,
  chooseAppSelectOption,
  clickButton,
  COLLAB_PANE,
  compileAndWait,
  createBlankProject,
  createProjectFromTemplate,
  editorSource,
  openCollabPane,
  openSettings,
  readProjectText,
  replaceEditorSource,
  setTypstFormField,
  waitEditorContains,
  waitForText,
  waitLong,
  writeProjectText,
  type Page,
} from "../helpers";
import {
  richCaretContext,
  richEditorEditable,
  typeInRichEditorAfter,
  typeInRichEditorAtCaret,
  waitRichEditorText,
} from "../rich-editor";
import { scriptValue } from "../script-value";

const STACK = process.env.OLEAFLY_E2E_COLLAB_STACK ?? "";
const PROTOCOL = "e2e-peer ";
const SHARE_DIALOG = '[data-testid="collab-share-dialog"]';
const PANE_STATUS = `${COLLAB_PANE} header button[aria-haspopup="dialog"]`;
const LINK_ROLE = `${SHARE_DIALOG} [aria-label="Role for people who open the link"]`;
const APP_LIVE = "APP-LIVE-1";
const PEER_LIVE = "PEER-LIVE-café";
const APP_AWAY = "APP-WHILE-PEER-AWAY";
const PEER_AWAY = "PEER-OFFLINE-1";
const PEER_REMOVED = "PEER-AFTER-REMOVAL";

test.skip(
  !STACK,
  "Needs OLEAFLY_E2E_COLLAB_STACK, the headless collaboration peer built with `cargo build -p oleafly-collab --example e2e_peer`, and OLEAFLY_E2E_BROWSER=scripts/e2e-collab-browser.sh for the app.",
);

type Ready = { server: string; setupCode: string; owner: string; peer: string };
type Reply = Record<string, unknown> & { id: number | null; ok: boolean; error?: string };

class CollabStack {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>();
  private next = 1;
  private exited: string | null = null;
  readonly ready: Promise<Ready>;

  constructor(binary: string, log: string) {
    mkdirSync(dirname(log), { recursive: true });
    this.child = spawn(binary, [], { stdio: ["pipe", "pipe", "pipe"] });
    let started: (ready: Ready) => void = () => undefined;
    let failed: (error: Error) => void = () => undefined;
    this.ready = new Promise<Ready>((resolve, reject) => {
      started = resolve;
      failed = reject;
    });
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      appendFileSync(log, `${line}\n`);
      if (!line.startsWith(PROTOCOL)) return;
      const message = JSON.parse(line.slice(PROTOCOL.length)) as Reply & { event?: string };
      if (message.event === "ready") {
        started(message as unknown as Ready);
        return;
      }
      if (typeof message.id !== "number") return;
      const waiting = this.pending.get(message.id);
      if (!waiting) return;
      this.pending.delete(message.id);
      if (message.ok) waiting.resolve(message);
      else waiting.reject(new Error(`the peer refused: ${message.error ?? "no reason"}`));
    });
    createInterface({ input: this.child.stderr }).on("line", (line) => appendFileSync(log, `${line}\n`));
    this.child.on("exit", (code, signal) => {
      this.exited = `the headless peer exited (${code ?? signal}); its log is ${log}`;
      failed(new Error(this.exited));
      for (const waiting of this.pending.values()) waiting.reject(new Error(this.exited));
      this.pending.clear();
    });
  }

  request(command: Record<string, unknown>, timeoutMs = 90_000): Promise<Reply> {
    if (this.exited) return Promise.reject(new Error(this.exited));
    const id = this.next++;
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`the peer never answered ${JSON.stringify(command)}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (reply) => {
          clearTimeout(timer);
          resolve(reply);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.child.stdin.write(`${JSON.stringify({ id, ...command })}\n`);
    });
  }

  async stop() {
    if (this.exited) return;
    await this.request({ cmd: "quit" }, 15_000).catch(() => undefined);
    if (!this.exited) this.child.kill("SIGKILL");
  }
}

function projectIdExpression(): string {
  return `document.querySelector('[data-e2e-project-id]')?.dataset.e2eProjectId`;
}

async function bridge<T>(page: Page, call: string): Promise<T> {
  return page.evaluate<T>(
    `import("/src/lib/tauri-collab.ts").then((tauri) => { const projectId = ${projectIdExpression()}; return ${call}; })`,
  );
}

async function typeInAppAfter(page: Page, anchor: string, text: string, delayMs: number) {
  const typed = await page.evaluate<boolean>(
    `import("/src/components/editor/cm/controller.ts").then(async ({ getEditorView }) => {
      const view = getEditorView();
      if (!view) return false;
      const start = view.state.doc.toString().indexOf(${scriptValue(anchor)});
      if (start < 0) return false;
      view.focus();
      view.dispatch({ selection: { anchor: start + ${scriptValue(anchor)}.length } });
      for (const character of ${scriptValue(text)}) {
        const at = view.state.selection.main.head;
        view.dispatch({
          changes: { from: at, insert: character },
          selection: { anchor: at + character.length },
          userEvent: "input.type",
        });
        await new Promise((resolve) => setTimeout(resolve, ${delayMs}));
      }
      return true;
    })`,
  );
  if (!typed) throw new Error(`the app editor has no ${JSON.stringify(anchor)} to type after`);
}

async function paneStatus(page: Page): Promise<string> {
  return page.evaluate<string>(`document.querySelector(${scriptValue(PANE_STATUS)})?.getAttribute("aria-label") ?? ""`);
}

async function waitAppUpToDate(page: Page, timeoutMs = 30_000) {
  await openCollabPane(page);
  await waitLong(page, `document.querySelector(${scriptValue(PANE_STATUS)})?.getAttribute("aria-label") === "Up to date"`, timeoutMs);
}

async function signInToServer(page: Page, ready: Ready) {
  await page.evaluate(
    `import("/src/lib/tauri-collab.ts").then(async ({ collabServersList, collabServerRemove }) => {
      for (const server of await collabServersList()) {
        if (server.url !== ${scriptValue(ready.server)}) await collabServerRemove(server.server_id);
      }
      return true;
    })`,
  );
  await openSettings(page, "collaboration");
  await clickButton(page, '[data-testid="collaboration-section"]', "Add server");
  const address = '[role="dialog"] input[autocomplete="url"]';
  await page.waitForFunction(`!!document.querySelector(${scriptValue(address)})`, 20_000);
  await page.fill(address, ready.server);
  await page.click('[role="dialog"] form button[type="submit"]');
  const setup = '[role="dialog"] input[autocomplete="one-time-code"]';
  await page.waitForFunction(`!!document.querySelector(${scriptValue(setup)})`, 20_000);
  await page.fill(setup, ready.setupCode);
  await clickButton(page, '[role="dialog"]', "Continue with GitHub");
  await waitLong(
    page,
    `import("/src/lib/tauri-collab.ts").then(({ collabServersList }) => collabServersList()).then((servers) =>
      servers.some((server) => server.signed_in && server.account?.display_name === ${scriptValue(ready.owner)}))`,
    60_000,
  );
  await clickButton(page, '[role="dialog"]', "Done");
  await page.press("body", "Escape");
  await page.waitForFunction(`!document.querySelector('[data-testid="settings-section-appearance"]')`, 20_000);
}

async function shareWithEditors(page: Page): Promise<string> {
  await page.click('[data-toolbar-item="share"] button');
  await page.waitForFunction(`!!document.querySelector(${scriptValue(SHARE_DIALOG)})`, 20_000);
  await clickButton(page, SHARE_DIALOG, "Share", 60_000);
  await waitLong(page, `import("/src/lib/tauri-collab.ts").then((tauri) => tauri.collabShareInfo(${projectIdExpression()})).then((share) => !!share)`, 60_000);
  await waitLong(
    page,
    `(() => {
      const toggle = document.querySelector(${scriptValue(`${SHARE_DIALOG} [role="switch"]`)});
      if (!toggle) return false;
      if (toggle.getAttribute("aria-checked") !== "true") toggle.click();
      return !!document.querySelector(${scriptValue(LINK_ROLE)});
    })()`,
    30_000,
  );
  await chooseAppSelectOption(page, LINK_ROLE, { attribute: "data-label", value: "Editor" });
  await waitLong(
    page,
    `import("/src/lib/tauri-collab.ts").then((tauri) => tauri.collabProjectSummary(${projectIdExpression()})).then((summary) => summary.link_sharing && summary.link_role === "editor")`,
    30_000,
  );
  const link = await bridge<string>(page, `tauri.collabShareInfo(projectId).then((share) => share?.link ?? "")`);
  expect(link).toContain("/p/");
  await page.click(`${SHARE_DIALOG} button[aria-label="Close"]`);
  return link;
}

async function expectConverged(page: Page, stack: CollabStack, contains: string[], path = "main.tex") {
  const deadline = Date.now() + 60_000;
  let last = "";
  for (;;) {
    const peer = (await stack.request({ cmd: "settle" })).text as string;
    const editor = await editorSource(page);
    const disk = await readProjectText(page, path);
    const missing = contains.filter((needle) => !editor.includes(needle));
    if (editor === peer && disk === editor && missing.length === 0) return editor;
    last = JSON.stringify({ missing, editor, peer, disk });
    if (Date.now() > deadline) throw new Error(`the app and the peer never converged: ${last}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

test("one app and a headless peer share, edit together, merge after time away, and removal stops the peer", async ({ tauriPage: page }, testInfo) => {
  test.setTimeout(600_000);
  const stack = new CollabStack(STACK, testInfo.outputPath("collab-stack.log"));
  const project = `Live Paper r${testInfo.retry}-${testInfo.repeatEachIndex}`;
  try {
    const ready = await stack.ready;

    await test.step("the owner creates a project and signs in to the server", async () => {
      await createBlankProject(page, project);
      await signInToServer(page, ready);
    });

    let link = "";
    let reviewText = "";
    await test.step("the owner shares the project and turns on link sharing for editors", async () => {
      link = await shareWithEditors(page);
    });

    await test.step("the headless peer pastes the link and joins as an editor", async () => {
      const joined = await stack.request({ cmd: "join", link });
      expect(joined.role).toBe("editor");
      expect(joined.file).toBe("main.tex");
      expect(joined.title).toBe(project);
      await waitLong(page, `!!document.querySelector('[data-toolbar-item="collab"]')`, 30_000);
    });

    await test.step("edits typed at the same time on both sides converge in both editors and on disk", async () => {
      const peerTyping = stack.request({ cmd: "type", text: PEER_LIVE, after: "\\section{Introduction}\n", delay_ms: 40 });
      await typeInAppAfter(page, "\\maketitle", `\n${APP_LIVE}`, 40);
      await peerTyping;
      await waitEditorContains(page, PEER_LIVE, 30_000);
      await stack.request({ cmd: "wait_text", contains: [APP_LIVE, PEER_LIVE] });
      await expectConverged(page, stack, [APP_LIVE, PEER_LIVE]);
    });

    await test.step("the peer edits offline, comes back, and the app reviews the merged changes", async () => {
      await stack.request({ cmd: "offline", side: "peer" });
      await stack.request({ cmd: "type", text: `${PEER_AWAY} `, after: "Write your ", delay_ms: 10 });
      await typeInAppAfter(page, "\\author{}", `\n${APP_AWAY}`, 10);
      await waitAppUpToDate(page);
      await stack.request({ cmd: "offline", side: "app" });
      await waitLong(page, `document.querySelector(${scriptValue(PANE_STATUS)})?.getAttribute("aria-label") !== "Up to date"`, 30_000);
      await stack.request({ cmd: "online", side: "peer" });
      const settled = await stack.request({ cmd: "settle" });
      expect(settled.text).toContain(PEER_AWAY);
      await stack.request({ cmd: "wait_text", contains: [APP_AWAY] });
      expect(await editorSource(page)).not.toContain(PEER_AWAY);
      await stack.request({ cmd: "online", side: "app" });
      await waitEditorContains(page, PEER_AWAY, 60_000);
      await expectConverged(page, stack, [APP_LIVE, PEER_LIVE, APP_AWAY, PEER_AWAY]);
      await openCollabPane(page);
      await clickButton(page, `${COLLAB_PANE} ul[aria-label="Activity"]`, "Review", 30_000);
      const review = '[data-testid="collab-merge-review"]';
      await waitForText(page, review, ["main.tex: "], 30_000);
      reviewText = await page.evaluate<string>(`document.querySelector(${scriptValue(review)})?.innerText ?? ""`);
      await page.click(`${review} button[aria-label="Close"]`);
    });

    await test.step("the owner removes the peer and the peer's later edits are refused", async () => {
      await page.click('[data-toolbar-item="share"] button');
      const remove = `${SHARE_DIALOG} button[aria-label=${JSON.stringify(`Remove ${ready.peer}`)}]`;
      await page.waitForFunction(`!!document.querySelector(${scriptValue(remove)})`, 30_000);
      await page.click(remove);
      await clickButton(page, '[role="alertdialog"]', "Remove");
      const ended = await stack.request({ cmd: "wait_ended" });
      expect(ended.reason).toBe("removed");
      await stack.request({ cmd: "type", text: PEER_REMOVED, after: "\\section{Introduction}\n", delay_ms: 0 });
      const retried = await stack.request({ cmd: "retry" });
      expect(retried.state).toBe("ended");
      expect(retried.reason).toBe("removed");
      expect(retried.unsent).toBe(true);
      expect(retried.text).toContain(PEER_REMOVED);
      expect(retried.headAfter).toBe(retried.headBefore);
      expect(retried.snapshot).toBe("refused 404");
      expect(await editorSource(page)).not.toContain(PEER_REMOVED);
      expect(await readProjectText(page, "main.tex")).not.toContain(PEER_REMOVED);
      const members = await bridge<Array<{ person: { display_name: string } }>>(page, `tauri.collabMembersList(projectId)`);
      expect(members.map((member) => member.person.display_name)).toEqual([ready.owner]);
      await page.click(`${SHARE_DIALOG} button[aria-label="Close"]`);
    });

    expect(await paneStatus(page)).toBe("Up to date");
    expect(reviewText, "the merge review names the person whose changes it merged").toContain(`${ready.peer}: `);
  } finally {
    await stack.stop();
  }
});

const MEMO_FORMS = `[tool.oleafly]
schema = 1

[[tool.oleafly.forms]]
module = "template/memo.typ"
function = "memo-header"
label = "Memo header"
fields = [
  { arg = "to", kind = "text", label = "To" },
  { arg = "subject", kind = "text", label = "Subject" },
]
`;
const MEMO_TEMPLATE = "#let memo-header(to: none, subject: none) = [To: #to. Subject: #subject.]\n";
const MEMO_REPORT = '#import "template/memo.typ": memo-header\n\nIntro.\n\n#memo-header(to: "Team", subject: "Plan")\n';

async function focusedFormValue(page: Page): Promise<{ inForm: boolean; value: string }> {
  return page.evaluate<{ inForm: boolean; value: string }>(`(() => {
    const element = document.activeElement;
    return { inForm: !!element?.closest(".ofl-visual-form-card"), value: element instanceof HTMLInputElement ? element.value : "" };
  })()`);
}

test("a form field edit reaches the peer, and the peer's edit leaves a draft in a focused field alone", async ({ tauriPage: page }, testInfo) => {
  test.setTimeout(600_000);
  const stack = new CollabStack(STACK, testInfo.outputPath("collab-stack-forms.log"));
  try {
    const ready = await stack.ready;

    await test.step("the owner shares a Typst project whose memo template declares a form", async () => {
      await createProjectFromTemplate(page, "blank-typst", `Live Forms r${testInfo.retry}-${testInfo.repeatEachIndex}`);
      await writeProjectText(page, "oleafly-forms.toml", MEMO_FORMS);
      await writeProjectText(page, "template/memo.typ", MEMO_TEMPLATE);
      await replaceEditorSource(page, MEMO_REPORT);
      await signInToServer(page, ready);
      const link = await shareWithEditors(page);
      const joined = await stack.request({ cmd: "join", link });
      expect(joined.file).toBe("main.typ");
      await page.click('[data-testid="editor-mode-visual"]');
      await waitLong(page, `!!document.querySelector(".cm-content .ofl-visual-form-card")`, 30_000);
    });

    await test.step("a field edited in the app shows up in the peer's document", async () => {
      await setTypstFormField(page, "Memo header", "To", "Board", "enter");
      await stack.request({ cmd: "wait_text", contains: ['to: "Board"'] });
      await expectConverged(page, stack, ['to: "Board"'], "main.typ");
    });

    await test.step("the peer types while the app has a draft in a focused field", async () => {
      await setTypstFormField(page, "Memo header", "Subject", "Draft subject", "none");
      await stack.request({ cmd: "type", text: "Peer note. ", after: "Intro.", delay_ms: 20 });
      await waitEditorContains(page, "Peer note.", 30_000);
      expect(await focusedFormValue(page)).toEqual({ inForm: true, value: "Draft subject" });
      await page.evaluate(
        `document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))`,
      );
      await stack.request({ cmd: "wait_text", contains: ['subject: "Draft subject"', "Peer note."] });
      await expectConverged(page, stack, ['to: "Board"', 'subject: "Draft subject"', "Peer note."], "main.typ");
    });
  } finally {
    await stack.stop();
  }
});

const SYNC_MAIN = '= Shared draft\n\nThe co-author writes in this paragraph.\n\n#include "chapter.typ"\n';
const SYNC_CHAPTER = "== Field notes\n\nA lone quokka crossed the trail at dawn.\n";

async function clickPdfWord(page: Page, word: string) {
  const clicked = await page.evaluate<boolean>(`(() => {
    const word = ${scriptValue(word)};
    for (const span of document.querySelectorAll(".textLayer span")) {
      const node = Array.from(span.childNodes).find((child) => child.nodeType === 3 && (child.textContent || "").includes(word));
      if (!node) continue;
      span.scrollIntoView({ block: "center" });
      const at = node.textContent.indexOf(word);
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + word.length);
      const rect = range.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const target = document.elementFromPoint(x, y) || span;
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window, detail: 1 }));
      return true;
    }
    return false;
  })()`);
  if (!clicked) throw new Error(`the PDF has no ${JSON.stringify(word)} to click`);
}

async function editorSelection(page: Page): Promise<{ path: string | null; text: string }> {
  return page.evaluate<{ path: string | null; text: string }>(
    `Promise.all([import("/src/store/files.ts"), import("/src/components/editor/cm/controller.ts")]).then(([files, { getEditorView }]) => {
      const view = getEditorView();
      const selection = view?.state.selection.main;
      return { path: files.useFilesStore.getState().activePath, text: selection ? view.state.sliceDoc(selection.from, selection.to) : "" };
    })`,
  );
}

test("a shared Typst project keeps the source and the PDF linked while the peer types", async ({ tauriPage: page }, testInfo) => {
  test.setTimeout(600_000);
  const stack = new CollabStack(STACK, testInfo.outputPath("collab-stack-typst-sync.log"));
  try {
    const ready = await stack.ready;

    await test.step("a click on a word from an included file opens that file at the word", async () => {
      await createProjectFromTemplate(page, "blank-typst", `Live Sync r${testInfo.retry}-${testInfo.repeatEachIndex}`);
      await writeProjectText(page, "chapter.typ", SYNC_CHAPTER);
      await replaceEditorSource(page, SYNC_MAIN);
      await page.evaluate(`import("/src/store/files.ts").then(({ useFilesStore }) => useFilesStore.getState().saveActive()).then(() => true)`);
      await compileAndWait(page);
      await page.waitForFunction(
        `Array.from(document.querySelectorAll(".textLayer")).some((layer) => (layer.textContent || "").includes("quokka"))`,
        60_000,
      );
      await caretIn(page, "co-author");
      await clickPdfWord(page, "quokka");
      await expect.poll(() => editorSelection(page), { timeout: 120_000 }).toEqual({ path: "chapter.typ", text: "quokka" });
    });

    await test.step("the owner shares the project and the peer joins", async () => {
      await page.evaluate(`import("/src/store/files.ts").then(({ useFilesStore }) => useFilesStore.getState().openFile("main.typ")).then(() => true)`);
      await signInToServer(page, ready);
      const link = await shareWithEditors(page);
      const joined = await stack.request({ cmd: "join", link });
      expect(joined.file).toBe("main.typ");
      await compileAndWait(page);
      await page.waitForFunction(
        `Array.from(document.querySelectorAll(".textLayer")).some((layer) => (layer.textContent || "").includes("quokka"))`,
        60_000,
      );
    });

    await test.step("with the preview server stopped, a click lands on the word in seconds while the peer types", async () => {
      await page.evaluate(
        `import("/src/store/files.ts").then(({ useFilesStore }) => window.__TAURI_INTERNALS__.invoke("typst_sync_stop", { projectId: useFilesStore.getState().projectId })).then(() => true)`,
      );
      await caretIn(page, "co-author");
      const typing = stack.request({ cmd: "type", text: " They keep typing here.", after: "writes in this paragraph.", delay_ms: 60 });
      await clickPdfWord(page, "quokka");
      await expect.poll(() => editorSelection(page), { timeout: 20_000 }).toEqual({ path: "chapter.typ", text: "quokka" });
      await typing;
    });

    await test.step("the word under the cursor is shown in the PDF", async () => {
      await caretIn(page, "crossed");
      await page.evaluate(`import("/src/features/synctex.ts").then(({ forwardFromCursor }) => forwardFromCursor()).then(() => true)`);
      await expect.poll(() => page.evaluate<boolean>(`!!document.querySelector(".ll-synctex-hl")`), { timeout: 10_000 }).toBe(true);
    });
  } finally {
    await stack.stop();
  }
});

const VISUAL_APP = "APP-VISUAL-1";
const VISUAL_PEER = "PEER-VISUAL-2";

test("a Markdown Visual edit reaches the peer, and the peer's typing keeps the app's caret", async ({ tauriPage: page }, testInfo) => {
  test.setTimeout(600_000);
  const stack = new CollabStack(STACK, testInfo.outputPath("collab-stack-visual.log"));
  try {
    const ready = await stack.ready;

    await test.step("the owner shares a Markdown project, the peer joins, and the owner turns on Visual", async () => {
      await createProjectFromTemplate(page, "blank-markdown", `Live Visual r${testInfo.retry}-${testInfo.repeatEachIndex}`);
      await signInToServer(page, ready);
      const link = await shareWithEditors(page);
      const joined = await stack.request({ cmd: "join", link });
      expect(joined.file).toBe("main.md");
      await page.click('[data-testid="editor-mode-visual"]');
      await waitRichEditorText(page, "visual", ["Start writing here."], 30_000);
      await waitLong(
        page,
        `import("/src/components/editor/wysiwyg/controller.ts").then(({ getWysiwygEditor }) => !!getWysiwygEditor()?.isEditable)`,
        30_000,
      );
      expect(await page.evaluate<boolean>(`!document.querySelector('[data-testid="visual-live-notice"]')`)).toBe(true);
    });

    await test.step("text typed in Visual reaches the peer as it is typed", async () => {
      await typeInRichEditorAfter(page, "visual", "Start writing", ` ${VISUAL_APP}`, 40);
      await stack.request({ cmd: "wait_text", contains: [`Start writing ${VISUAL_APP} here.`] });
    });

    await test.step("the peer types in the heading while the app's caret waits in the paragraph", async () => {
      expect(await richCaretContext(page, "visual")).toBe(`Start writing ${VISUAL_APP}`);
      await stack.request({ cmd: "type", text: ` ${VISUAL_PEER}`, after: "# Untitled", delay_ms: 40 });
      await waitRichEditorText(page, "visual", [`Untitled ${VISUAL_PEER} Markdown Document`], 30_000);
      expect(await richCaretContext(page, "visual")).toBe(`Start writing ${VISUAL_APP}`);
      expect(await richEditorEditable(page, "visual")).toBe(true);
      await typeInRichEditorAtCaret(page, "visual", "!", 0);
      await stack.request({ cmd: "wait_text", contains: [`${VISUAL_APP}! here.`, VISUAL_PEER] });
    });

    await test.step("the source view, the peer and the file on disk hold the same text", async () => {
      await page.click('[data-testid="editor-mode-code"]');
      const merged = await expectConverged(page, stack, [`${VISUAL_APP}!`, VISUAL_PEER], "main.md");
      expect(merged.startsWith("---\ntitle: Untitled Markdown Document\n---\n")).toBe(true);
      expect(merged).toContain(`# Untitled ${VISUAL_PEER} Markdown Document`);
    });
  } finally {
    await stack.stop();
  }
});

const CLI = "e2e-peer-agent";
const CLI_LINE = "CLI-SUGGESTED-LIVE";

test("a CLI agent's changes reach the peer as suggestions to accept or reject", async ({ tauriPage: page }, testInfo) => {
  test.setTimeout(600_000);
  const stack = new CollabStack(STACK, testInfo.outputPath("collab-stack-agent.log"));
  const suggested = async () => (await stack.request({ cmd: "suggestions" })).suggestions;
  try {
    const ready = await stack.ready;

    await test.step("the owner shares a project in Editing and the peer joins", async () => {
      await createBlankProject(page, `Live Agent r${testInfo.retry}-${testInfo.repeatEachIndex}`);
      await signInToServer(page, ready);
      await stack.request({ cmd: "join", link: await shareWithEditors(page) });
    });

    const projectId = await page.evaluate<string>(projectIdExpression());
    await acp(page, "acpRegister", JSON.stringify(fixtureAgent(CLI, "E2E peer agent")));
    const { session } = await acp<AcpSnapshot>(page, "acpStart", projectId, CLI);

    await test.step("the agent's edits on disk are suggestions for the peer, and typing is not", async () => {
      await typeInAppAfter(page, "\\maketitle", `\n${APP_LIVE}`, 0);
      await stack.request({ cmd: "wait_text", contains: [APP_LIVE] });
      await askAgent(page, projectId, session.id, "swap main.tex Introduction=Background");
      await stack.request({ cmd: "wait_text", contains: ["\\section{Background}"] });
      await askAgent(page, projectId, session.id, `edit main.tex ${CLI_LINE}`);
      await stack.request({ cmd: "wait_text", contains: [CLI_LINE] });
      expect(await suggested()).toEqual([
        ["insert", "\\section{Background}"],
        ["delete", "\\section{Introduction}"],
        ["insert", expect.stringContaining(CLI_LINE)],
      ]);
    });

    await test.step("the peer accepts one change and rejects the other", async () => {
      expect((await stack.request({ cmd: "decide", accept: true, containing: [CLI_LINE] })).decided).toBe(1);
      expect((await stack.request({ cmd: "decide", accept: false, containing: ["\\section{"] })).decided).toBe(2);
      const merged = await expectConverged(page, stack, ["\\section{Introduction}", CLI_LINE, APP_LIVE]);
      expect(merged).not.toContain("Background");
      expect(await suggested()).toEqual([]);
    });

    await acp(page, "acpDisconnect", projectId, session.id);
  } finally {
    await acp(page, "acpRemoveAgent", CLI).catch(() => undefined);
    await stack.stop();
  }
});
