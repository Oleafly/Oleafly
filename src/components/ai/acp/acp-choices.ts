import { useCallback, useEffect, useMemo } from "react";
import {
  acpError, acpSetConfigOption, acpSetMode, acpSetModel, type AcpAgentStatus, type AcpConfigValue, type AcpSession,
  type AcpSnapshot,
} from "@/lib/acp";
import {
  type AcpChoices, type AcpControls, acpChoicesDeferred, chooseAcpControl, MODE_CHOICE, MODEL_CHOICE, rememberAcpControls,
  shownAcpControls, slotChoices, takeAcpChoices, useAcpAgentMemory,
} from "@/store/acp-agent-memory";
import { acpSlotProject, setAcpPromptPrep, useAcpSessionsStore } from "@/store/acp-sessions";
import { currentModeId, currentModelId, groupControls, modeChoices } from "./acp-controls";

export function catalogControls(agent: AcpAgentStatus | undefined): AcpControls | null {
  const models = agent?.runtime?.models;
  return models?.length ? { models, modelId: null, modelConfigId: null } : null;
}

export type AcpChoiceStep =
  | { readonly kind: "model" | "mode"; readonly value: string }
  | { readonly kind: "option"; readonly id: string; readonly value: AcpConfigValue };

function sameValue(current: string | boolean | null, value: AcpConfigValue): boolean {
  return typeof value === "string" ? current === value : current === value.value;
}

function optionStep(controls: AcpControls, id: string, value: AcpConfigValue): AcpChoiceStep | null {
  const option = controls.options?.find((entry) => entry.id === id);
  if (option?.kind.type === "boolean") {
    return typeof value === "object" && !sameValue(option.kind.currentValue, value) ? { kind: "option", id, value } : null;
  }
  if (option?.kind.type !== "select" || typeof value !== "string" || option.kind.currentValue === value) return null;
  const offered = option.kind.options.some((choice) => choice.value === value && !choice.blocked);
  return offered ? { kind: "option", id, value } : null;
}

export function acpChoiceSteps(controls: AcpControls, choices: AcpChoices): AcpChoiceStep[] {
  const groups = groupControls(controls);
  const steps: AcpChoiceStep[] = [];
  const model = choices[MODEL_CHOICE];
  if (typeof model === "string" && model !== currentModelId(groups.model) && controls.models.some((entry) => entry.modelId === model)) {
    steps.push({ kind: "model", value: model });
  }
  const mode = choices[MODE_CHOICE];
  if (typeof mode === "string" && groups.mode && mode !== currentModeId(groups.mode)) {
    if (modeChoices(groups.mode).some((choice) => choice.id === mode && !choice.blocked)) steps.push({ kind: "mode", value: mode });
  }
  for (const [id, value] of Object.entries(choices)) {
    if (id === MODEL_CHOICE || id === MODE_CHOICE) continue;
    const step = optionStep(controls, id, value);
    if (step) steps.push(step);
  }
  return steps;
}

function request(projectId: string, sessionId: string, step: AcpChoiceStep): Promise<AcpSnapshot> {
  if (step.kind === "option") return acpSetConfigOption(projectId, sessionId, step.id, step.value);
  return step.kind === "model" ? acpSetModel(projectId, sessionId, step.value) : acpSetMode(projectId, sessionId, step.value);
}

async function applyChoices(slot: string, session: AcpSession, choices: AcpChoices): Promise<void> {
  const projectId = acpSlotProject(slot);
  for (const step of acpChoiceSteps(session.controls, choices)) {
    const current = useAcpSessionsStore.getState().sessions[session.id];
    if (!current || acpChoiceSteps(current.controls, { [stepKey(step)]: step.value }).length === 0) continue;
    try {
      useAcpSessionsStore.getState().setSnapshot(await request(projectId, session.id, step));
    } catch (error) {
      useAcpSessionsStore.getState().setSessionError(session.id, acpError(error));
    }
  }
}

function stepKey(step: AcpChoiceStep): string {
  if (step.kind === "option") return step.id;
  return step.kind === "model" ? MODEL_CHOICE : MODE_CHOICE;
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

async function settleSessionChoices(sessionId: string): Promise<void> {
  const { chosen } = useAcpAgentMemory.getState();
  const slots = Object.entries(useAcpSessionsStore.getState().activeByProject)
    .filter(([slot, id]) => id === sessionId && chosen[slot])
    .map(([slot]) => slot);
  await Promise.all(slots.map(settleAcpChoices));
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
    if (session && ready) rememberAcpControls(session);
  }, [ready, session]);
  useEffect(() => {
    if (ready && chosen) void settleAcpChoices(slot);
  }, [chosen, ready, slot]);
  return useMemo(
    () => shownAcpControls(session, remembered ?? catalogControls(agent), choices),
    [agent, choices, remembered, session],
  );
}
