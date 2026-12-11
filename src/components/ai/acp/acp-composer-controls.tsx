import { Lock } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ModelPickerModel, RuntimeTarget } from "@/components/ai/assistant-contracts";
import { AssistantModelPicker } from "@/components/ai/model-picker/AssistantModelPicker";
import { WORKSPACE_ASSISTANT_SCOPE } from "@/components/ai/chat-run-registry";
import { useBuiltInPickerSource } from "@/components/ai/model-picker/built-in-source";
import { choicePickerControl } from "@/components/ai/model-picker/ChoicePicker";
import { useConfiguredBuiltInGroups } from "@/components/ai/model-picker/configured-groups";
import { pickAgent, pickBuiltInModel } from "@/components/ai/model-picker/runtime-pick";
import { type AssistantScopeModelMemory, workspaceSessionMemory } from "@/components/ai/scope-model-memory";
import { usageTooltipLine } from "@/components/ai/usage/usage-tone";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";
import {
  acpError, acpSetLaunchOptions, type AcpAgentStatus, type AcpConfigOption, type AcpConfigValue, type AcpModelCatalog,
  type AcpSession, type AcpSessionStatus, type AcpSnapshot,
} from "@/lib/acp";
import {
  type AcpChoices, type AcpControls, acpChoicesDeferred, chooseAcpControl, MODE_CHOICE, MODEL_CHOICE, rememberAcpPick,
  slotChoices, takeAcpChoices, useAcpAgentMemory, withAcpChoices,
} from "@/store/acp-agent-memory";
import { acpPickComposerId, useAcpSessionsStore } from "@/store/acp-sessions";
import { useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { useSettingsStore } from "@/store/settings";
import { useAcpRememberedControls, useAcpShownControls } from "./acp-choices";
import {
  currentModelId, groupControls, keepContextWindow, modelIds, probedControls, standardContextWindow,
} from "./acp-controls";
import {
  acpAccessItems, acpAutoCompactControl, acpContextWindowControl, acpEffort, acpEffortControl, acpModeRequest,
  acpModelRequest, acpOptionControls, acpOptionRequest, acpPickerModelParts,
} from "./acp-picker-controls";
import { useAcpModelCatalog } from "./acp-picker-data";
import { useAcpPickerSource } from "./acp-picker-source";
import { toUsageSnapshot } from "./acp-usage";

interface AcpComposerControlsInput {
  readonly projectId: string;
  readonly slot: string;
  readonly session: AcpSession | undefined;
  readonly agent: AcpAgentStatus | undefined;
  readonly agentId: string | null;
  readonly agentName: string;
  readonly connecting: boolean;
  readonly running: boolean;
  readonly composerId: string;
  readonly runtimeScope?: string;
  readonly builtInMemory?: AssistantScopeModelMemory;
  readonly builtInComposerId?: string;
  readonly onError: (message: string | null) => void;
}

interface AcpComposerControls {
  readonly leading: ReactNode;
  readonly pickers: readonly ToolbarControl[];
  readonly openPicker: () => void;
}

const TURN: ReadonlySet<AcpSessionStatus> = new Set(["running", "cancelling"]);
const KEEPS_QUEUE: ReadonlySet<AcpSessionStatus> = new Set(["running", "cancelling", "connecting", "auth_required"]);

function openProviderSettings(): void {
  const settings = useSettingsStore.getState();
  settings.setSettingsInitialSection("ai");
  settings.setSettingsOpen(true);
}

function preStartControls(shown: AcpControls | null, catalog: AcpModelCatalog | undefined, choices: AcpChoices | null) {
  const probed = probedControls(catalog, shown);
  const chosen = probed && probed !== shown ? withAcpChoices(probed, choices) : probed;
  return chosen && typeof choices?.[MODEL_CHOICE] !== "string" ? standardContextWindow(chosen) : chosen;
}

export function useAcpComposerControls(input: AcpComposerControlsInput): AcpComposerControls {
  const {
    projectId, slot, session, agent, agentId, agentName, connecting, running, composerId, runtimeScope, builtInMemory,
    builtInComposerId, onError,
  } = input;
  const { t } = useTranslation(["common", "ai"]);
  const builtInSource = useBuiltInPickerSource(useConfiguredBuiltInGroups());
  const acpSource = useAcpPickerSource(slot, useAcpRememberedControls(slot));
  const shown = useAcpShownControls(slot, agent, agentId, session);
  const catalog = useAcpModelCatalog(agentId);
  const choices = useAcpAgentMemory((state) => slotChoices(state, slot, agentId));
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const queuedFor = useRef<string | null>(null);
  const live = session?.status === "ready";
  const deferred = acpChoicesDeferred(session);
  const turn = session !== undefined && TURN.has(session.status);
  const locked = running || pending || (!live && !deferred);
  const busyReason = running || pending ? t(($) => $.ai.composer.lockedWhileRunning) : undefined;
  const controls = useMemo(
    () => (deferred ? preStartControls(shown, catalog, choices) : shown),
    [catalog, choices, deferred, shown],
  );
  const groups = useMemo(() => (controls ? groupControls(controls) : null), [controls]);

  useEffect(() => {
    if (running) setOpen(false);
  }, [running]);

  const sessionId = session?.id;
  const status = session?.status;
  useEffect(() => {
    const owner = queuedFor.current;
    if (owner === null) return;
    if (sessionId === owner && status && KEEPS_QUEUE.has(status)) return;
    queuedFor.current = null;
    if ((sessionId !== owner || status !== "ready") && agentId) takeAcpChoices(slot, agentId);
  }, [agentId, sessionId, slot, status]);

  const apply = useCallback((request: Promise<AcpSnapshot> | null, applied?: () => void) => {
    if (!request) return;
    onError(null);
    setPending(true);
    void request
      .then((snapshot) => useAcpSessionsStore.getState().setSnapshot(snapshot))
      .then(applied)
      .catch((error: unknown) => onError(acpError(error)))
      .finally(() => setPending(false));
  }, [onError]);

  const choose = useCallback((key: string, value: AcpConfigValue, request: (live: AcpSession) => Promise<AcpSnapshot> | null) => {
    if (session?.status === "ready") apply(request(session), () => rememberAcpPick(session.agentId, key, value));
    else if (agentId && acpChoicesDeferred(session)) chooseAcpControl(slot, agentId, key, value);
  }, [agentId, apply, session, slot]);

  const setOption = useCallback((option: AcpConfigOption, value: AcpConfigValue) => {
    choose(option.id, value, (ready) => acpOptionRequest(projectId, ready.id, option, value));
  }, [choose, projectId]);

  const pickInCard = useCallback((option: AcpConfigOption, value: AcpConfigValue) => {
    if (!turn || !session || !agentId) {
      setOption(option, value);
      return;
    }
    queuedFor.current = session.id;
    chooseAcpControl(slot, agentId, option.id, value);
  }, [agentId, session, setOption, slot, turn]);

  const target = useMemo<RuntimeTarget>(() => ({
    setRuntime: (runtime) =>
      useAssistantRuntimeStore.getState().setScopeRuntime(runtimeScope ?? WORKSPACE_ASSISTANT_SCOPE, runtime),
    acpSlot: slot,
    builtInMemory: builtInMemory ?? workspaceSessionMemory,
    fromComposerId: composerId,
  }), [builtInMemory, composerId, runtimeScope, slot]);

  const model = groups?.model ?? null;
  const onPick = useCallback((entryId: string, modelId: string | null) => {
    const picked = acpSource.entries.find((entry) => entry.id === entryId)?.agentId;
    if (picked) {
      const windowed = modelId && picked === agentId ? keepContextWindow(modelIds(model), currentModelId(model), modelId) : modelId;
      pickAgent(target, picked, acpPickComposerId(slot, picked), windowed);
      return;
    }
    if (modelId) pickBuiltInModel(target, { providerId: entryId, modelId }, builtInComposerId);
  }, [acpSource.entries, agentId, builtInComposerId, model, slot, target]);

  const sources = useMemo(() => [builtInSource, acpSource], [acpSource, builtInSource]);
  const usage = useMemo(() => {
    const snapshot = toUsageSnapshot(session?.usage);
    return { snapshot, line: usageTooltipLine(snapshot) };
  }, [session?.usage]);
  const picker = useMemo<ModelPickerModel>(() => ({
    ...acpPickerModelParts(session, controls, groups, { agentId, agentName, connecting, disabled: running }),
    sources,
    usage,
    onPick,
    onOpenProviderSettings: openProviderSettings,
  }), [agentId, agentName, connecting, controls, groups, onPick, running, session, sources, usage]);

  const leading = useMemo(
    () => <AssistantModelPicker model={picker} open={open} onOpenChange={setOpen} />,
    [picker, open],
  );

  const pickers = useMemo(() => {
    const lock = { locked, reason: busyReason };
    const effort = acpEffort(groups);
    const reasoning = effort && acpEffortControl({
      effort,
      queued: turn ? choices : null,
      lock: turn ? { locked: pending, reason: busyReason } : lock,
      onPick: pickInCard,
    });
    const window = acpContextWindowControl(groups, lock, (next) => {
      choose(MODEL_CHOICE, next, (ready) => acpModelRequest(projectId, ready.id, groups?.model ?? null, next));
    });
    const compact = acpAutoCompactControl(session, agentName, { locked: pending || !(live || turn), reason: busyReason }, (tokens) => {
      if (session && tokens !== (session.launch?.autoCompactTokens ?? null)) {
        apply(acpSetLaunchOptions(projectId, session.id, { autoCompactTokens: tokens }));
      }
    });
    const access = acpAccessItems(groups);
    const current = access.items.find((item) => item.value === access.value);
    const modes = choicePickerControl({
      id: "access",
      items: access.items,
      value: access.value,
      onChange: (next) => choose(MODE_CHOICE, next, (ready) => acpModeRequest(projectId, ready.id, groups?.mode ?? null, next)),
      name: t(($) => $.ai.approval.selectorAriaLabel, { mode: current?.label ?? "" }),
      icon: Lock,
      showIcon: true,
      tooltip: [current?.label, current?.description].filter((line): line is string => Boolean(line)),
      disabled: locked,
      reason: busyReason,
      footer: access.footer,
      testId: "acp-mode-picker",
    });
    const options = acpOptionControls(groups, setOption, lock, effort?.fast ?? null);
    return [reasoning, window, compact, modes, ...options].filter((control): control is ToolbarControl => control !== null);
  }, [
    agentName, apply, busyReason, choices, choose, groups, live, locked, pending, pickInCard, projectId, session, setOption, t,
    turn,
  ]);

  const openPicker = useCallback(() => setOpen(true), []);

  return { leading, pickers, openPicker };
}
