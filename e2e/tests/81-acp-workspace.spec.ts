import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TauriPage } from "@srsholmes/tauri-playwright";
import type { AcpAgentPreferences, AcpDefinition, AcpEventPage, AcpSession, AcpSnapshot } from "../../src/lib/acp";
import type { UsageReport } from "../../src/lib/usage-report";
import { test, expect, reloadNativePage } from "../fixtures";
import {
  clickAssistantMenuItem, closeModelPicker, createBlankProject, fillTextarea, openModelPicker, openProject, openRailTab,
  type Page,
} from "../helpers";
import { scriptValue } from "../script-value";

const assistantSelector = 'section[aria-label="CLI agent assistant"]';
const builtInSelector = 'section[aria-label="AI assistant"]';
const composerSelector = `${assistantSelector} textarea[data-testid="ai-composer-input"]`;
const sendSelector = `${assistantSelector} button[aria-label="Send"]`;
const pickerSelector = `${assistantSelector} [data-testid="assistant-model-picker"]`;
const popupSelector = '[data-testid="assistant-model-popup"]';
const historySelector = '[data-testid="history-dialog"]';
const historyRow = '[data-testid="history-row"][data-kind="acp"]';
const fixturePath = fileURLToPath(new URL("../fixtures/acp-agent.mjs", import.meta.url));

type AgentFixture = {
  agentId: string;
  projectId: string;
  projectName: string;
  pidFile: string;
  run: string;
};

function acpCall(method: string, ...args: unknown[]) {
  return `import("/src/lib/acp.ts").then((acp) => acp[${scriptValue(method)}](${args.map((arg) => scriptValue(arg)).join(",")}))`;
}

async function openAppOverlay(page: Page, testId: string, label: string) {
  const trigger = `[data-testid=${JSON.stringify(testId)}]`;
  try {
    await page.waitForFunction(`(() => {
      const control = document.querySelector(${scriptValue(trigger)});
      return !!control && !control.disabled;
    })()`, 20_000);
  } catch (error) {
    const diagnostic = await page.evaluate(`(() => {
      const control = document.querySelector(${scriptValue(trigger)});
      return { present: !!control, disabled: control?.disabled ?? null, shown: control?.textContent ?? null };
    })()`).catch((failure: unknown) => ({ unavailable: String(failure) }));
    console.error("ACP picker timeout", JSON.stringify({ testId, label, diagnostic }));
    throw error;
  }
  await page.evaluate(`(() => {
    const control = document.querySelector(${scriptValue(trigger)});
    control.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
    return true;
  })()`);
}

async function pickOverlayEntry(page: Page, role: string, container: string, label: string, staysOpen = false) {
  const match = `[...document.querySelectorAll(${scriptValue(`[role="${role}"]`)})].find((entry) => (entry.textContent ?? "").trim().startsWith(${scriptValue(label)}))`;
  try {
    await page.waitForFunction(`!!(${match})`, 20_000);
  } catch (error) {
    const diagnostic = await page.evaluate(`(() => {
      const entries = [...document.querySelectorAll(${scriptValue(`[role="${role}"]`)})].map((entry) => (entry.textContent ?? "").trim().slice(0, 120));
      const containers = [...document.querySelectorAll(${scriptValue(`[role="${container}"]`)})].length;
      const triggers = [...document.querySelectorAll('[data-testid$="-picker"]')].map((entry) => ({
        id: entry.getAttribute("data-testid"), state: entry.getAttribute("data-state"), expanded: entry.getAttribute("aria-expanded"), disabled: entry.disabled ?? null,
      }));
      return { entries, containers, triggers };
    })()`).catch((failure: unknown) => ({ unavailable: String(failure) }));
    console.error("ACP overlay entry timeout", JSON.stringify({ role, container, label, diagnostic }));
    throw error;
  }
  await page.evaluate(`(() => {
    (${match}).dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    return true;
  })()`);
  if (staysOpen) {
    await page.evaluate(`(() => {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return true;
    })()`);
  }
  await page.waitForFunction(`!document.querySelector(${scriptValue(`[role="${container}"]`)})`, 20_000);
}

async function selectMenuChoice(page: Page, testId: string, label: string) {
  await openAppOverlay(page, testId, label);
  await pickOverlayEntry(page, "menuitemradio", "menu", label);
}

async function clickWhenReady(page: Page, selector: string) {
  await page.waitForFunction(`(() => {
    const control = document.querySelector(${scriptValue(selector)});
    return !!control && !control.disabled && control.getAttribute("aria-disabled") !== "true";
  })()`, 20_000);
  await page.evaluate(`(() => {
    document.querySelector(${scriptValue(selector)}).click();
    return true;
  })()`);
}

async function pickInPicker(page: Page, rail: string, row: string) {
  await openModelPicker(page);
  await clickWhenReady(page, `${popupSelector} [data-testid=${JSON.stringify(rail)}]`);
  await clickWhenReady(page, `${popupSelector} [data-testid=${JSON.stringify(row)}]`);
  await page.waitForFunction(`!document.querySelector(${scriptValue(popupSelector)})`, 20_000);
}

function agentModelRow(agentId: string, name: string): string {
  const rows = `${popupSelector} [data-testid="ai-model-option-acp:${agentId}-default"], ${popupSelector} [data-testid^="acp-model-"]:not([data-testid$="-favorite"])`;
  return `[...document.querySelectorAll(${scriptValue(rows)})].find((entry) => entry.getAttribute("data-testid").endsWith("-default") || (entry.textContent ?? "").includes(${scriptValue(name)}))`;
}

async function pickAgent(page: Page, agentId: string, name: string) {
  await openModelPicker(page);
  await clickWhenReady(page, `${popupSelector} [data-testid=${JSON.stringify(`agent-${agentId}`)}]`);
  const row = agentModelRow(agentId, name);
  await page.waitForFunction(`(() => {
    const control = ${row};
    return !!control && !control.disabled && control.getAttribute("aria-disabled") !== "true";
  })()`, 20_000);
  await page.evaluate(`(() => {
    (${row}).click();
    return true;
  })()`);
  await page.waitForFunction(`!document.querySelector(${scriptValue(popupSelector)})`, 20_000);
}

async function waitAgentStatus(page: Page, tone: string, label: string) {
  const shown = `(() => {
    const picker = document.querySelector(${scriptValue(pickerSelector)});
    const ids = (picker?.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
    return { tone: picker?.getAttribute("data-acp-status") ?? null, label: ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ") };
  })()`;
  try {
    await page.waitForFunction(`(() => {
      const status = ${shown};
      return status.tone === ${scriptValue(tone)} && status.label.includes(${scriptValue(label)});
    })()`, 30_000);
  } catch (error) {
    const diagnostic = await page.evaluate(shown).catch((failure: unknown) => ({ unavailable: String(failure) }));
    console.error("ACP status timeout", JSON.stringify({ tone, label, diagnostic }));
    throw error;
  }
}

async function startConversation(page: Page, projectId: string, agentId: string) {
  await page.evaluate(`Promise.all([
    import("/src/components/ai/tabs/agent-tabs.ts"),
    import("/src/components/ai/tabs/agent-tab-keys.ts"),
    import("/src/components/ai/acp/acp-warm.ts"),
  ]).then(async ([tabs, keys, warm]) => {
    const store = tabs.useAgentTabs.getState();
    const tab = store.tabs(${scriptValue(projectId)}).find((entry) => entry.id === store.activeTabId(${scriptValue(projectId)}));
    await warm.startConversation(keys.agentTabKeys(tab).acpSlot, ${scriptValue(agentId)}, null).catch(() => {});
    return true;
  })`);
}

async function openSavedConversation(page: Page) {
  await clickAssistantMenuItem(page, "Chat history");
  await clickWhenReady(page, `${historySelector} ${historyRow} > button:first-child`);
  await page.waitForFunction(`!document.querySelector(${scriptValue(historySelector)})`, 20_000);
}

async function clickButtonText(page: Page, scope: string, text: string) {
  const match = `[...(document.querySelector(${scriptValue(scope)})?.querySelectorAll("button") ?? [])].find((button) => (button.textContent ?? "").trim().startsWith(${scriptValue(text)}))`;
  await page.waitForFunction(`!!(${match})`, 20_000);
  await page.evaluate(`(() => {
    (${match}).click();
    return true;
  })()`);
}

async function openAcp(page: Page, agentId: string, name: string) {
  await openRailTab(page, "Research Assistant");
  const step = `(() => {
    if (document.querySelector(${scriptValue(assistantSelector)})) return "done";
    const panel = document.querySelector(${scriptValue(builtInSelector)});
    if (!panel) return "waiting for the assistant panel";
    const useCli = [...panel.querySelectorAll("button")].find((button) => (button.textContent ?? "").trim() === "Use a CLI agent");
    if (useCli) {
      useCli.click();
      return "clicked Use a CLI agent";
    }
    const popup = document.querySelector(${scriptValue(popupSelector)});
    const row = ${agentModelRow(agentId, name)};
    if (row) {
      row.click();
      return "picked the agent";
    }
    const rail = popup?.querySelector(${scriptValue(`[data-testid="agent-${agentId}"]`)});
    if (rail) {
      rail.click();
      return "chose the agent in the rail";
    }
    const trigger = panel.querySelector('[data-testid="assistant-model-picker"]');
    if (trigger && trigger.getAttribute("aria-expanded") !== "true") {
      trigger.click();
      return "opened the model picker";
    }
    return "waiting for the agent in the model picker";
  })()`;
  const deadline = Date.now() + 30_000;
  for (let state = await page.evaluate<string>(step); state !== "done"; state = await page.evaluate<string>(step)) {
    if (Date.now() > deadline) throw new Error(`the CLI agent panel never opened (${state})`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await expect(page.locator(assistantSelector)).toBeVisible({ timeout: 20_000 });
}

function fixturePids(pidFile: string): number[] {
  try {
    const value = JSON.parse(readFileSync(pidFile, "utf8")) as { parentPid?: number; childPid?: number };
    return [value.parentPid, value.childPid].filter((pid): pid is number => typeof pid === "number" && pid > 0);
  } catch {
    return [];
  }
}

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function waitHost(predicate: () => boolean, description: string) {
  const deadline = Date.now() + 10_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(description);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function removeAgent(page: Page, fixture: AgentFixture) {
  const attempt = `import("/src/lib/acp.ts").then(async (acp) => {
    const sessions = await acp.acpSessions(${scriptValue(fixture.projectId)});
    for (const session of sessions.filter((value) => value.agentId === ${scriptValue(fixture.agentId)})) {
      await acp.acpDisconnect(${scriptValue(fixture.projectId)}, session.id).catch(() => {});
    }
    return acp.acpRemoveAgent(${scriptValue(fixture.agentId)}).then(() => null, (error) => String(error));
  })`;
  const deadline = Date.now() + 10_000;
  for (;;) {
    const refused = await page.evaluate<string | null>(attempt);
    if (!refused) return;
    if (Date.now() >= deadline) throw new Error(refused);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function withAgent(page: Page, login: boolean, work: (fixture: AgentFixture) => Promise<void>) {
  const run = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const directory = mkdtempSync(join(tmpdir(), "oleafly-acp-e2e-"));
  const fixture: AgentFixture = {
    agentId: `e2e-acp-${run}`,
    projectId: "",
    projectName: `ACP workspace ${run}`,
    pidFile: join(directory, "pids.json"),
    run,
  };
  const definition: AcpDefinition = {
    id: fixture.agentId,
    name: `E2E ACP ${run}`,
    version: "1.0.0",
    description: "Local ACP protocol fixture",
    builtin: false,
    distribution: {
      command: {
        executable: process.execPath,
        args: [fixturePath, "--pid-file", fixture.pidFile, "--state-file", join(directory, "state.json"), ...(login ? ["--require-login"] : [])],
      },
    },
  };
  try {
    const hasBack = await page.evaluate<boolean>(`!!document.querySelector('[data-toolbar-part="home"][aria-label="Home"]')`);
    if (hasBack) await page.click('[data-toolbar-part="home"][aria-label="Home"]');
    await createBlankProject(page, fixture.projectName);
    fixture.projectId = await page.evaluate<string>(`document.querySelector('[data-e2e-project-id]')?.getAttribute('data-e2e-project-id') ?? ''`);
    expect(fixture.projectId).not.toBe("");
    await openRailTab(page, "Research Assistant");
    await page.evaluate(acpCall("acpRegister", JSON.stringify(definition)));
    await openAcp(page, fixture.agentId, definition.name);
    await pickAgent(page, fixture.agentId, definition.name);
    await startConversation(page, fixture.projectId, fixture.agentId);
    await waitAgentStatus(
      page,
      login ? "attention" : "ready",
      `E2E ACP ${fixture.run} · ${login ? "auth required" : "ready"}`,
    );
    await work(fixture);
  } finally {
    try {
      if (fixture.projectId) await removeAgent(page, fixture);
    } finally {
      for (const pid of fixturePids(fixture.pidFile).reverse()) {
        if (processAlive(pid)) {
          try { process.kill(pid, "SIGKILL"); } catch {}
        }
      }
      rmSync(directory, { recursive: true, force: true });
    }
  }
}

async function onlySession(page: Page, fixture: AgentFixture) {
  const own = async () => {
    const sessions = await page.evaluate<AcpSession[]>(acpCall("acpSessions", fixture.projectId));
    return sessions.filter((session) => session.agentId === fixture.agentId);
  };
  await expect.poll(async () => (await own()).length, { timeout: 10_000 }).toBe(1);
  return (await own())[0];
}

async function sendPrompt(page: Page, prompt: string) {
  await expect(page.locator(composerSelector)).toBeEnabled({ timeout: 20_000 });
  await fillTextarea(page, composerSelector, prompt);
  await expect(page.locator(sendSelector)).toBeEnabled({ timeout: 20_000 });
  await page.press(composerSelector, "Enter");
}

async function usageReport(page: Page, fixture: AgentFixture, sessionId: string, count = 1) {
  const filter = {
    startMs: Date.now() - 3_600_000,
    endMs: Date.now() + 3_600_000,
    projectIds: [fixture.projectId],
    runtimeIds: ["acp"],
    providerIds: [],
    modelIds: [],
    sessionIds: [sessionId],
    page: 0,
    pageSize: 25,
  };
  const query = `window.__TAURI_INTERNALS__.invoke("usage_report_query", { filter: ${scriptValue(filter)} })`;
  await page.waitForFunction(`${query}.then((report) => report.totals.recordCount === ${count} && report.sessions.items.every((session) => session.status !== "in_progress"))`, 30_000);
  return page.evaluate<UsageReport>(query);
}

test("a custom ACP agent signs in, selects its model, and resolves a native permission", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  await withAgent(tauriPage, true, async (fixture) => {
    const assistant = tauriPage.locator(assistantSelector);
    const session = await onlySession(tauriPage, fixture);
    expect(session.status).toBe("auth_required");
    await expect(tauriPage.locator(composerSelector)).toBeEnabled();
    await fillTextarea(tauriPage, composerSelector, `draft ${fixture.run}`);
    await expect(tauriPage.locator(sendSelector)).toBeDisabled();
    await assistant.getByText("Sign in to E2E agent", { exact: true }).click();
    await expect(tauriPage.locator(composerSelector)).toBeEnabled({ timeout: 20_000 });
    await pickInPicker(tauriPage, `agent-${fixture.agentId}`, "acp-model-e2e-model-b");
    await tauriPage.waitForFunction(`${acpCall("acpSnapshot", fixture.projectId, session.id)}.then((snapshot) => snapshot.session.controls.modelId === "e2e-model-b")`, 20_000);

    const prompt = `permission ${fixture.run}`;
    await sendPrompt(tauriPage, prompt);
    const permission = assistant.locator('[data-testid="approval-strip"]');
    await expect(permission).toContainText("Review the E2E manuscript", { timeout: 20_000 });
    const pending = await tauriPage.evaluate<AcpSnapshot>(acpCall("acpSnapshot", fixture.projectId, session.id));
    expect(pending.permissions).toHaveLength(1);
    expect(pending.session.status).toBe("running");
    await permission.getByTestId("approval-approve").click();
    await expect(assistant).toContainText(`ACP fixture approved: ${prompt}`, { timeout: 20_000 });
    await expect(permission).toHaveCount(0);
    await expect(tauriPage.locator(composerSelector)).toBeEnabled({ timeout: 20_000 });
    await tauriPage.evaluate(`(() => {
      const groups = document.querySelectorAll(${scriptValue(`${assistantSelector} [data-testid="worked-steps-toggle"][aria-expanded="false"]`)});
      groups.forEach((button) => button.click());
      return groups.length;
    })()`);
    await tauriPage.evaluate(`(() => {
      const toggles = document.querySelectorAll(${scriptValue(`${assistantSelector} [data-testid="exploration-group"] > button[aria-expanded="false"]`)});
      toggles.forEach((button) => button.click());
      return toggles.length;
    })()`);
    await expect(assistant).toContainText("Read E2E evidence");
    const reasoning = assistant.locator('[data-reasoning-block][data-reasoning-status="completed"]');
    await reasoning.locator("button").click();
    await expect(reasoning).toContainText("Checking local E2E evidence.");

    const { events } = await tauriPage.evaluate<AcpEventPage>(acpCall("acpEvents", fixture.projectId, session.id));
    expect(events.some((event) => event.kind === "permission_resolved" && event.data.optionId === "allow-once")).toBe(true);
    expect(events.some((event) => event.kind === "tool_call_update" && event.data.status === "completed")).toBe(true);
    expect(events.filter((event) => event.kind === "turn_complete")).toHaveLength(1);
    const report = await usageReport(tauriPage, fixture, session.id);
    expect(report.totals.inputTotal).toBe(11);
    expect(report.totals.outputTotal).toBe(7);
    expect(report.totals.cacheReadTotal).toBe(3);
    expect(report.totals.cacheWriteTotal).toBe(2);
    expect(report.totals.inputUnknownRecords).toBe(0);
    expect(report.sessions.items[0].modelId).toBe("e2e-model-b");
    expect(report.sessions.items[0].status).toBe("completed");
  });
});

test("ACP history survives reload and reconnect without inventing token usage", async ({ tauriPage }) => {
  test.setTimeout(240_000);
  await withAgent(tauriPage, false, async (fixture) => {
    const session = await onlySession(tauriPage, fixture);
    const prompt = `unknown ${fixture.run}`;
    const reply = `ACP fixture answer: ${prompt}`;
    await sendPrompt(tauriPage, prompt);
    await expect(tauriPage.locator(assistantSelector)).toContainText(reply, { timeout: 20_000 });
    const report = await usageReport(tauriPage, fixture, session.id);
    expect(report.totals.inputKnownRecords).toBe(0);
    expect(report.totals.inputUnknownRecords).toBe(1);
    expect(report.totals.outputUnknownRecords).toBe(1);
    expect(report.sessions.items[0].inputTotal).toBeNull();
    expect(report.sessions.items[0].outputTotal).toBeNull();
    expect(report.sessions.items[0].measurement).toBe("mixed_or_unavailable");

    await tauriPage.evaluate(acpCall("acpDisconnect", fixture.projectId, session.id));
    await reloadNativePage(tauriPage as TauriPage);
    await openProject(tauriPage, fixture.projectName);
    await openAcp(tauriPage, fixture.agentId, `E2E ACP ${fixture.run}`);
    await openSavedConversation(tauriPage);
    const assistant = tauriPage.locator(assistantSelector);
    await expect(assistant).toContainText(reply, { timeout: 20_000 });
    await assistant.getByText("Reconnect to conversation", { exact: true }).click();
    await waitAgentStatus(tauriPage, "ready", `E2E ACP ${fixture.run} · ready`);
    const reopened = await tauriPage.evaluate<AcpSnapshot>(acpCall("acpSnapshot", fixture.projectId, session.id));
    expect(reopened.session.nativeSessionId).toBe(session.nativeSessionId);
    const { events } = await tauriPage.evaluate<AcpEventPage>(acpCall("acpEvents", fixture.projectId, session.id));
    expect(events.filter((event) => event.kind === "user_message")).toHaveLength(1);
    expect(events.filter((event) => event.kind === "agent_message_chunk")).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain("ACP replay sentinel");
    await expect(assistant.getByText("ACP replay sentinel", { exact: true })).toHaveCount(0);

    await sendPrompt(tauriPage, `follow-up ${fixture.run}`);
    await expect(assistant).toContainText(`ACP fixture answer: follow-up ${fixture.run}`, { timeout: 20_000 });
    const afterFollowup = await usageReport(tauriPage, fixture, session.id, 2);
    expect(afterFollowup.totals.inputKnownRecords).toBe(1);
    expect(afterFollowup.totals.inputUnknownRecords).toBe(1);
  });
});

test("Stop reaps the child process of an agent that ignores cancellation", async ({ tauriPage }) => {
  test.setTimeout(180_000);
  await withAgent(tauriPage, false, async (fixture) => {
    const session = await onlySession(tauriPage, fixture);
    const assistant = tauriPage.locator(assistantSelector);
    await sendPrompt(tauriPage, `wait-ignore-cancel ${fixture.run}`);
    await expect(assistant).toContainText("ACP fixture waiting for cancellation.", { timeout: 20_000 });
    await waitHost(() => fixturePids(fixture.pidFile).length === 2, "the fixture did not start its child process");
    const pids = fixturePids(fixture.pidFile);
    expect(pids.every(processAlive)).toBe(true);
    await tauriPage.click('button[aria-label="Stop"]');
    await expect(assistant).toContainText(`E2E ACP ${fixture.run} · cancelled`, { timeout: 60_000 });
    await waitHost(() => pids.every((pid) => !processAlive(pid)), "Stop left an ACP fixture process running");
    const stopped = await tauriPage.evaluate<AcpSnapshot>(acpCall("acpSnapshot", fixture.projectId, session.id));
    expect(stopped.session.status).toBe("cancelled");
    expect(stopped.permissions).toHaveLength(0);
    await expect(assistant.getByText("Reconnect to conversation", { exact: true })).toBeEnabled();
    const report = await usageReport(tauriPage, fixture, session.id);
    expect(report.sessions.items[0].status).toBe("cancelled");
    expect(report.totals.inputUnknownRecords).toBe(1);
  });
});

test("Stop ends the turn and leaves a compliant agent connected", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  await withAgent(tauriPage, false, async (fixture) => {
    const session = await onlySession(tauriPage, fixture);
    const assistant = tauriPage.locator(assistantSelector);
    await sendPrompt(tauriPage, `wait ${fixture.run}`);
    await expect(assistant).toContainText("ACP fixture waiting for cancellation.", { timeout: 20_000 });
    await waitHost(() => fixturePids(fixture.pidFile).length === 2, "the fixture did not start its child process");
    await tauriPage.click('button[aria-label="Stop"]');
    await waitAgentStatus(tauriPage, "ready", `E2E ACP ${fixture.run} · ready`);
    await expect(tauriPage.locator(composerSelector)).toBeEnabled({ timeout: 20_000 });
    await expect(assistant.getByText("Reconnect to conversation", { exact: true })).toHaveCount(0);
    const stopped = await tauriPage.evaluate<AcpSnapshot>(acpCall("acpSnapshot", fixture.projectId, session.id));
    expect(stopped.session.status).toBe("ready");
    await sendPrompt(tauriPage, `after stop ${fixture.run}`);
    await expect(assistant).toContainText(`ACP fixture answer: after stop ${fixture.run}`, { timeout: 20_000 });
  });
});

test("Agent setup opens the CLI agents tab in settings", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  await withAgent(tauriPage, false, async (fixture) => {
    await clickAssistantMenuItem(tauriPage, "Agent setup");
    await expect(tauriPage.locator('[data-testid="ai-settings-tab-agents"]')).toBeVisible({ timeout: 20_000 });
    await expect(tauriPage.locator(`[data-testid="acp-agent-card-${fixture.agentId}"]`)).toBeVisible({ timeout: 20_000 });
    await tauriPage.press("body", "Escape");
  });
});

function projectFileIncludes(fixture: AgentFixture, path: string, needle: string, expected: boolean) {
  return `import("/src/lib/tauri.ts").then(({ readFileContent }) => readFileContent(${scriptValue(fixture.projectId)}, ${scriptValue(path)})).then((text) => text.includes(${scriptValue(needle)}) === ${expected})`;
}

test("an agent's edit shows as a turn change that can be reverted and reapplied", async ({ tauriPage }) => {
  test.setTimeout(150_000);
  await withAgent(tauriPage, false, async (fixture) => {
    const assistant = tauriPage.locator(assistantSelector);
    const marker = `% agent edit ${fixture.run}`;
    await sendPrompt(tauriPage, `edit main.tex ${marker}`);
    await expect(assistant).toContainText("ACP fixture edited main.tex", { timeout: 30_000 });
    await tauriPage.waitForFunction(projectFileIncludes(fixture, "main.tex", marker, true), 20_000);

    const card = assistant.locator('[data-testid="turn-changes"]');
    await expect(card).toContainText("main.tex", { timeout: 30_000 });

    await tauriPage.click('button[aria-label="Revert main.tex"]');
    await tauriPage.waitForFunction(projectFileIncludes(fixture, "main.tex", marker, false), 20_000);
    await expect(card).toContainText("Reverted", { timeout: 20_000 });

    await tauriPage.click('button[aria-label="Reapply main.tex"]');
    await tauriPage.waitForFunction(projectFileIncludes(fixture, "main.tex", marker, true), 20_000);
  });
});

test("one change inside a file is reverted and reapplied on its own while PDF review is on", async ({ tauriPage }) => {
  test.setTimeout(180_000);
  await withAgent(tauriPage, false, async (fixture) => {
    const assistant = tauriPage.locator(assistantSelector);
    const line = `Alpha beta gamma delta epsilon zeta eta theta ${fixture.run}`;
    await sendPrompt(tauriPage, `edit main.tex ${line}`);
    await expect(assistant).toContainText("ACP fixture edited main.tex", { timeout: 30_000 });
    await tauriPage.waitForFunction(projectFileIncludes(fixture, "main.tex", line, true), 20_000);
    await tauriPage.evaluate(`import("/src/store/settings.ts").then(({ useSettingsStore }) => {
      useSettingsStore.getState().setPdfReview(true);
      return true;
    })`);

    await sendPrompt(tauriPage, "swap main.tex beta=BETA theta=THETA");
    await tauriPage.waitForFunction(projectFileIncludes(fixture, "main.tex", "Alpha BETA gamma", true), 20_000);
    const cards = `[...document.querySelectorAll(${scriptValue(`${assistantSelector} [data-testid="turn-changes"]`)})]`;
    const card = `${cards}.at(-1)`;
    const panel = `document.querySelector('[data-testid="diff-panel"]')`;
    const scopeOf = (label: string) => (/^(Revert|Reapply) change /u.test(label) ? panel : card);
    const button = (label: string) => `[...((${scopeOf(label)})?.querySelectorAll("button") ?? [])].find((entry) => (entry.getAttribute("aria-label") ?? entry.textContent ?? "").trim().startsWith(${scriptValue(label)}))`;
    const press = async (label: string) => {
      await tauriPage.waitForFunction(`(() => { const control = ${button(label)}; return !!control && !control.disabled; })()`, 20_000);
      await tauriPage.evaluate(`(() => { (${button(label)}).click(); return true; })()`);
    };
    await tauriPage.waitForFunction(`${cards}.length === 2 && (${card})?.textContent?.includes("main.tex") === true`, 30_000);
    await press("main.tex");

    await press("Revert change 1,");
    await tauriPage.waitForFunction(projectFileIncludes(fixture, "main.tex", "Alpha beta gamma delta epsilon zeta eta THETA", true), 20_000);
    await tauriPage.waitForFunction(`(${card})?.textContent?.includes("Partly reverted") === true`, 20_000);
    await tauriPage.waitForFunction(`!!(${button("Reapply change 1,")})`, 20_000);

    await press("Revert main.tex");
    await tauriPage.waitForFunction(projectFileIncludes(fixture, "main.tex", line, true), 20_000);
    await press("Reapply main.tex");
    await tauriPage.waitForFunction(projectFileIncludes(fixture, "main.tex", "Alpha BETA gamma delta epsilon zeta eta THETA", true), 20_000);

    await press("Revert change 2,");
    await tauriPage.waitForFunction(projectFileIncludes(fixture, "main.tex", "Alpha BETA gamma delta epsilon zeta eta theta", true), 20_000);
    await press("Reapply change 2,");
    await tauriPage.waitForFunction(projectFileIncludes(fixture, "main.tex", "Alpha BETA gamma delta epsilon zeta eta THETA", true), 20_000);
  });
});

test("a long agent name never pushes the assistant panel sideways", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  await withAgent(tauriPage, false, async () => {
    await openModelPicker(tauriPage);
    await closeModelPicker(tauriPage);
    const overflow = await tauriPage.evaluate<string[]>(`(() => {
      const section = document.querySelector(${scriptValue(assistantSelector)});
      const found = [];
      for (let node = section; node && node !== document.body; node = node.parentElement) {
        if (node.scrollLeft !== 0) found.push(node.tagName + " scrolled " + node.scrollLeft);
      }
      if (section && section.scrollWidth > section.clientWidth + 1) found.push("section overflows by " + (section.scrollWidth - section.clientWidth));
      return found;
    })()`);
    expect(overflow).toEqual([]);
  });
});

function fixtureState(fixture: AgentFixture): { deleted?: string[] } {
  try {
    return JSON.parse(readFileSync(join(dirname(fixture.pidFile), "state.json"), "utf8"));
  } catch {
    return {};
  }
}

test("a message typed during a turn is sent after it", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  await withAgent(tauriPage, false, async (fixture) => {
    const assistant = tauriPage.locator(assistantSelector);
    const session = await onlySession(tauriPage, fixture);
    await sendPrompt(tauriPage, `slow ${fixture.run}`);
    await tauriPage.waitForFunction(`${acpCall("acpSnapshot", fixture.projectId, session.id)}.then((snapshot) => snapshot.session.status === "running")`, 20_000);
    await fillTextarea(tauriPage, composerSelector, `queued ${fixture.run}`);
    await tauriPage.press(composerSelector, "Enter");
    await expect(assistant.locator('[data-testid="acp-queued"]')).toContainText(`queued ${fixture.run}`, { timeout: 10_000 });
    await expect(assistant).toContainText(`ACP fixture answer: slow ${fixture.run}`, { timeout: 20_000 });
    await expect(assistant).toContainText(`ACP fixture answer: queued ${fixture.run}`, { timeout: 20_000 });
    await expect(assistant.locator('[data-testid="acp-queued"]')).toHaveCount(0);
    const { events } = await tauriPage.evaluate<AcpEventPage>(acpCall("acpEvents", fixture.projectId, session.id));
    expect(events.filter((event) => event.kind === "user_message")).toHaveLength(2);
  });
});

test("the effort picker changes the agent's effort", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  await withAgent(tauriPage, false, async (fixture) => {
    const session = await onlySession(tauriPage, fixture);
    await tauriPage.click('[data-testid="acp-effort-picker"]');
    const slider = `document.querySelector('[data-testid="acp-effort-picker-slider"]')`;
    await tauriPage.waitForFunction(`!!${slider}`, 10_000);
    await tauriPage.evaluate(`(() => {
      const high = [...document.querySelectorAll("[data-level-stop]")].findIndex((stop) => stop.getAttribute("data-level-stop") === "high");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(${slider}, String(high));
      ${slider}.dispatchEvent(new Event("input", { bubbles: true }));
      ${slider}.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    await tauriPage.waitForFunction(`${acpCall("acpSnapshot", fixture.projectId, session.id)}.then((snapshot) => (snapshot.session.controls.options ?? []).some((option) => option.category === "thought_level" && option.kind.currentValue === "high"))`, 20_000);
    const preferences = await tauriPage.evaluate<AcpAgentPreferences>(acpCall("acpAgentPreferences", fixture.agentId));
    expect(preferences.effort).toEqual({ value: "high", name: "High" });
  });
});

test("the slash menu lists the agent's commands", async ({ tauriPage }) => {
  test.setTimeout(120_000);
  await withAgent(tauriPage, false, async (fixture) => {
    const session = await onlySession(tauriPage, fixture);
    await tauriPage.waitForFunction(`${acpCall("acpSnapshot", fixture.projectId, session.id)}.then((snapshot) => (snapshot.session.availableCommands ?? []).length === 2)`, 20_000);
    await fillTextarea(tauriPage, composerSelector, "/");
    const menu = tauriPage.locator("#ai-slash-command-menu");
    await expect(menu).toContainText("Agent commands", { timeout: 10_000 });
    await expect(menu).toContainText("/plan");
    await expect(menu).toContainText("/review");
    await tauriPage.click('[id="ai-slash-command-command:plan"]');
    await tauriPage.waitForFunction(`document.querySelector(${scriptValue(composerSelector)})?.value === "/plan "`, 10_000);
  });
});

test("all conversations: rename and delete", async ({ tauriPage }) => {
  test.setTimeout(150_000);
  await withAgent(tauriPage, false, async (fixture) => {
    const session = await onlySession(tauriPage, fixture);
    await sendPrompt(tauriPage, `hello ${fixture.run}`);
    await expect(tauriPage.locator(assistantSelector)).toContainText(`ACP fixture answer: hello ${fixture.run}`, { timeout: 20_000 });
    await clickAssistantMenuItem(tauriPage, "Chat history");
    const dialog = historySelector;
    await expect(tauriPage.locator(`${dialog} ${historyRow}`)).toHaveCount(1, { timeout: 20_000 });

    const title = `Renamed ${fixture.run}`;
    await tauriPage.click(`${dialog} ${historyRow} button[aria-label="Rename"]`);
    await tauriPage.fill(`${dialog} input[aria-label="Conversation name"]`, title);
    await tauriPage.press(`${dialog} input[aria-label="Conversation name"]`, "Enter");
    await expect(tauriPage.locator(`${dialog} ${historyRow}`)).toContainText(title, { timeout: 20_000 });
    const renamed = await onlySession(tauriPage, fixture);
    expect(renamed.title).toBe(title);
    expect(renamed.titleLocked).toBe(true);

    await tauriPage.click(`${dialog} button[aria-label=${JSON.stringify(`Delete ${title}`)}]`);
    await tauriPage.click('[role="alertdialog"] [role="checkbox"]');
    await clickButtonText(tauriPage, '[role="alertdialog"]', "Delete");
    await expect(tauriPage.locator(`${dialog} ${historyRow}`)).toHaveCount(0, { timeout: 30_000 });
    const left = await tauriPage.evaluate<AcpSession[]>(acpCall("acpSessions", fixture.projectId));
    expect(left.some((value) => value.id === session.id)).toBe(false);
    await waitHost(() => (fixtureState(fixture).deleted ?? []).includes(session.nativeSessionId ?? ""), "the agent was not asked to delete its copy");
    await tauriPage.press("body", "Escape");
  });
});
