import { useCallback, useEffect, useMemo } from "react";
import { i18n } from "@/i18n";
import {
  acpError, acpSetConfigOption, acpSetMode, acpSetModel, type AcpAgentStatus, type AcpConfigOption, type AcpConfigValue,
  type AcpSession, type AcpSnapshot,
} from "@/lib/acp";
import {
  type AcpChoices, type AcpControls, acpChoicesDeferred, chooseAcpControl, MODE_CHOICE, MODEL_CHOICE, rememberAcpControls,
  rememberAcpPick, shownAcpControls, slotChoices, takeAcpChoices, useAcpAgentMemory,
} from "@/store/acp-agent-memory";
import { acpSlotProject, setAcpPromptPrep, useAcpSessionsStore } from "@/store/acp-sessions";
import { currentModeId, currentModelId, groupControls, type ModeChoice, modeChoices } from "./acp-controls";

export function catalogControls(agent: AcpAgentStatus | undefined): AcpControls | null {
  const models = agent?.runtime?.models;
  return models?.length ? { models, modelId: null, modelConfigId: null } : null;
}

type CurrentChoice = string | boolean | null;

export type AcpChoiceState = "current" | "offered" | "missing";

function choiceOption(controls: AcpControls, id: string): AcpConfigOption | undefined {
  return controls.options?.find((entry) => entry.id === id);
}

function currentChoice(controls: AcpControls, key: string): CurrentChoice {
  const groups = groupControls(controls);
  if (key === MODEL_CHOICE) return currentModelId(groups.model);
  if (key === MODE_CHOICE) return groups.mode ? currentModeId(groups.mode) : null;
  const kind = choiceOption(controls, key)?.kind;
  return kind?.type === "select" || kind?.type === "boolean" ? kind.currentValue : null;
}

function offeredModes(controls: AcpControls): readonly ModeChoice[] {
  const { mode } = groupControls(controls);
  return mode ? modeChoices(mode) : [];
}

function offersChoice(controls: AcpControls, key: string, value: AcpConfigValue): boolean {
  if (key === MODEL_CHOICE) return controls.models.some((entry) => entry.modelId === value);
  if (key === MODE_CHOICE) return offeredModes(controls).some((choice) => choice.id === value && !choice.blocked);
  const kind = choiceOption(controls, key)?.kind;
  if (kind?.type === "boolean") return typeof value === "object";
  return kind?.type === "select" && kind.options.some((choice) => choice.value === value && !choice.blocked);
}

export function acpChoiceState(controls: AcpControls, key: string, value: AcpConfigValue): AcpChoiceState {
  const current = currentChoice(controls, key);
  if (typeof value === "string" ? current === value : (current ?? false) === value.value) return "current";
  return offersChoice(controls, key, value) ? "offered" : "missing";
}

function missingChoice(controls: AcpControls, key: string, value: AcpConfigValue): string {
  const name = typeof value === "string" ? value : key;
  const blocked = key === MODE_CHOICE ? offeredModes(controls).find((choice) => choice.id === value) : undefined;
  return blocked
    ? i18n.t(($) => $.ai.acp.controls.blockedModeHint, { mode: blocked.name })
    : i18n.t(($) => $.ai.models.railUnavailable, { name });
}

function request(projectId: string, sessionId: string, key: string, value: AcpConfigValue): Promise<AcpSnapshot> {
  if (key === MODEL_CHOICE && typeof value === "string") return acpSetModel(projectId, sessionId, value);
  if (key === MODE_CHOICE && typeof value === "string") return acpSetMode(projectId, sessionId, value);
  return acpSetConfigOption(projectId, sessionId, key, value);
}

interface RefusedChoice {
  readonly key: string;
  readonly left: CurrentChoice;
  readonly message: string;
}

const refusals = new Map<string, readonly RefusedChoice[]>();

function liveControls(sessionId: string): AcpControls | undefined {
  return useAcpSessionsStore.getState().sessions[sessionId]?.controls;
}

function refuse(sessionId: string, key: string, message: string): void {
  const controls = liveControls(sessionId);
  const left = controls ? currentChoice(controls, key) : null;
  refusals.set(sessionId, [...(refusals.get(sessionId) ?? []), { key, left, message }]);
  useAcpSessionsStore.getState().setSessionError(sessionId, message);
}

function modelThenMode([key]: readonly [string, AcpConfigValue]): number {
  if (key === MODEL_CHOICE) return 0;
  return key === MODE_CHOICE ? 1 : 2;
}

async function applyChoices(slot: string, session: AcpSession, choices: AcpChoices): Promise<void> {
  const projectId = acpSlotProject(slot);
  const ordered = Object.entries(choices).sort((left, right) => modelThenMode(left) - modelThenMode(right));
  for (const [key, value] of ordered) {
    const controls = liveControls(session.id);
    if (!controls) return;
    const state = acpChoiceState(controls, key, value);
    if (state === "current") continue;
    if (state === "missing") {
      refuse(session.id, key, missingChoice(controls, key, value));
      continue;
    }
    try {
      useAcpSessionsStore.getState().setSnapshot(await request(projectId, session.id, key, value));
      rememberAcpPick(session.agentId, key, value);
    } catch (error) {
      refuse(session.id, key, acpError(error));
    }
  }
}

const settling = new Map<string, Promise<void>>();

export function settleAcpChoices(slot: string): Promise<void> {
  const running = settling.get(slot);
  if (running) return running;
  const state = useAcpSessionsStore.getState();
  const session = state.sessions[state.activeByProject[slot] ?? ""];
  if (session?.status !== "ready" || !useAcpAgentMemory.getState().chosen[slot]) return Promise.resolve();
  const choices = takeAcpChoices(slot, session.agentId);
  if (!choices) return Promise.resolve();
  const flight = applyChoices(slot, session, choices).finally(() => settling.delete(slot));
  settling.set(slot, flight);
  return flight;
}

async function settleSessionChoices(sessionId: string): Promise<boolean> {
  const { chosen } = useAcpAgentMemory.getState();
  const slots = Object.entries(useAcpSessionsStore.getState().activeByProject)
    .filter(([slot, id]) => id === sessionId && (chosen[slot] || settling.has(slot)))
    .map(([slot]) => slot);
  await Promise.all(slots.map(settleAcpChoices));
  const controls = liveControls(sessionId);
  const refused = (refusals.get(sessionId) ?? []).filter(({ key, left }) => controls && currentChoice(controls, key) === left);
  refusals.delete(sessionId);
  const mode = refused.find(({ key }) => key === MODE_CHOICE);
  const shown = mode ?? refused.at(-1);
  if (shown) useAcpSessionsStore.getState().setSessionError(sessionId, shown.message);
  return mode === undefined;
}

setAcpPromptPrep(settleSessionChoices);

export async function applyAgentModel(slot: string, agentId: string, modelId: string): Promise<void> {
  const state = useAcpSessionsStore.getState();
  const found = state.sessions[state.activeByProject[slot] ?? ""];
  const session = found?.agentId === agentId ? found : undefined;
  if (acpChoicesDeferred(session)) {
    chooseAcpControl(slot, agentId, MODEL_CHOICE, modelId);
    return;
  }
  const model = session ? groupControls(session.controls).model : null;
  if (!session || !model || currentModelId(model) === modelId) return;
  const projectId = acpSlotProject(slot);
  const snapshot = await (model.kind === "config"
    ? acpSetConfigOption(projectId, session.id, model.option.id, modelId)
    : acpSetModel(projectId, session.id, modelId));
  useAcpSessionsStore.getState().setSnapshot(snapshot);
  rememberAcpPick(agentId, MODEL_CHOICE, modelId);
}

export function useAcpRememberedControls(slot: string): (agent: AcpAgentStatus) => AcpControls | null {
  const controls = useAcpAgentMemory((state) => state.controls);
  const chosen = useAcpAgentMemory((state) => state.chosen[slot] ?? null);
  return useCallback((agent: AcpAgentStatus) => {
    const id = agent.definition.id;
    const remembered = controls[id] ?? catalogControls(agent);
    return remembered ? shownAcpControls(undefined, remembered, chosen?.agentId === id ? chosen.values : null) : null;
  }, [chosen, controls]);
}

export function useAcpShownControls(
  slot: string,
  agent: AcpAgentStatus | undefined,
  agentId: string | null,
  session: AcpSession | undefined,
): AcpControls | null {
  const remembered = useAcpAgentMemory((state) => (agentId ? (state.controls[agentId] ?? null) : null));
  const choices = useAcpAgentMemory((state) => slotChoices(state, slot, agentId));
  const ready = session?.status === "ready";
  const chosen = choices !== null;
  useEffect(() => {
    if (session && ready) rememberAcpControls(session, useAcpSessionsStore.getState().warm[session.id] !== undefined);
  }, [ready, session]);
  useEffect(() => {
    if (ready && chosen) void settleAcpChoices(slot);
  }, [chosen, ready, slot]);
  return useMemo(
    () => shownAcpControls(session, remembered ?? catalogControls(agent), choices),
    [agent, choices, remembered, session],
  );
}
