import { create } from "zustand";
import type { AcpConfigOption, AcpConfigValue, AcpSession } from "@/lib/acp";
import { readJson, writeJson } from "@/lib/local-storage";

export type AcpControls = AcpSession["controls"];
export type AcpChoices = Readonly<Record<string, AcpConfigValue>>;

export const MODEL_CHOICE = "\u0000model";
export const MODE_CHOICE = "\u0000mode";

const STORAGE_KEY = "oleafly.acp.agentControls";
const NOTE_SURFACE = "#note-";
const DEFERRED: ReadonlySet<string> = new Set(["connecting", "auth_required"]);

interface SlotChoices {
  readonly agentId: string;
  readonly values: AcpChoices;
}

interface AcpAgentMemoryState {
  readonly controls: Readonly<Record<string, AcpControls>>;
  readonly chosen: Readonly<Record<string, SlotChoices>>;
}

function readControls(value: unknown): Record<string, AcpControls> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => Array.isArray((entry as Partial<AcpControls> | null)?.models)),
  ) as Record<string, AcpControls>;
}

export const useAcpAgentMemory = create<AcpAgentMemoryState>()(() => ({
  controls: readJson(STORAGE_KEY, {}, readControls),
  chosen: {},
}));

export function hasAcpControls(controls: AcpControls): boolean {
  return controls.models.length > 0 || (controls.options?.length ?? 0) > 0 || (controls.modes?.length ?? 0) > 0;
}

export function rememberAcpControls(session: AcpSession): void {
  if (session.status !== "ready" || session.taskId || session.parentSessionId) return;
  if (session.surface?.includes(NOTE_SURFACE) || !hasAcpControls(session.controls)) return;
  const known = useAcpAgentMemory.getState().controls;
  if (JSON.stringify(known[session.agentId]) === JSON.stringify(session.controls)) return;
  const controls = { ...known, [session.agentId]: session.controls };
  useAcpAgentMemory.setState({ controls });
  writeJson(STORAGE_KEY, controls);
}

export function chooseAcpControl(slot: string, agentId: string, key: string, value: AcpConfigValue): void {
  useAcpAgentMemory.setState((state) => {
    const current = state.chosen[slot];
    const values = current?.agentId === agentId ? current.values : {};
    return { chosen: { ...state.chosen, [slot]: { agentId, values: { ...values, [key]: value } } } };
  });
}

export function takeAcpChoices(slot: string, agentId: string): AcpChoices | null {
  const current = useAcpAgentMemory.getState().chosen[slot];
  if (!current) return null;
  useAcpAgentMemory.setState((state) => {
    const { [slot]: _taken, ...chosen } = state.chosen;
    return { chosen };
  });
  return current.agentId === agentId ? current.values : null;
}

export function slotChoices(state: AcpAgentMemoryState, slot: string | null, agentId: string | null): AcpChoices | null {
  const current = slot ? state.chosen[slot] : undefined;
  return current && current.agentId === agentId ? current.values : null;
}

function chosenValue(option: AcpConfigOption, value: AcpConfigValue | undefined): AcpConfigOption {
  if (option.kind.type === "select" && typeof value === "string") return { ...option, kind: { ...option.kind, currentValue: value } };
  if (option.kind.type === "boolean" && typeof value === "object") return { ...option, kind: { ...option.kind, currentValue: value.value } };
  return option;
}

export function withAcpChoices(controls: AcpControls, choices: AcpChoices | null): AcpControls {
  if (!choices) return controls;
  const model = choices[MODEL_CHOICE];
  const mode = choices[MODE_CHOICE];
  const byCategory: Readonly<Record<string, AcpConfigValue | undefined>> = { model, mode };
  return {
    ...controls,
    options: controls.options?.map((option) => chosenValue(option, choices[option.id] ?? byCategory[option.category ?? ""])),
    ...(typeof model === "string" ? { modelId: model } : {}),
    ...(typeof mode === "string" ? { modeId: mode } : {}),
  };
}

export function shownAcpControls(
  session: AcpSession | undefined,
  remembered: AcpControls | null,
  choices: AcpChoices | null,
): AcpControls | null {
  if (session && !DEFERRED.has(session.status)) return session.controls;
  const base = remembered ?? session?.controls ?? null;
  return base ? withAcpChoices(base, choices) : null;
}

export function acpChoicesDeferred(session: AcpSession | undefined): boolean {
  return !session || DEFERRED.has(session.status);
}
