import { Gauge, Lock } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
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
  acpError, acpSetConfigOption, type AcpConfigOption, type AcpConfigValue, type AcpSession, type AcpSnapshot,
} from "@/lib/acp";
import { acpPickComposerId, useAcpSessionsStore } from "@/store/acp-sessions";
import { useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { useSettingsStore } from "@/store/settings";
import {
  acpAccessItems, acpEffortItems, acpEffortRequest, acpEffortValue, acpModeRequest, acpOptionControls, acpPickerModelParts,
} from "./acp-picker-controls";
import { useAcpPickerSource } from "./acp-picker-source";
import { toUsageSnapshot } from "./acp-usage";

interface AcpComposerControlsInput {
  readonly projectId: string;
  readonly slot: string;
  readonly session: AcpSession | undefined;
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

const EFFORT_FOLD = 2;

function openProviderSettings(): void {
  const settings = useSettingsStore.getState();
  settings.setSettingsInitialSection("ai");
  settings.setSettingsOpen(true);
}

export function useAcpComposerControls(input: AcpComposerControlsInput): AcpComposerControls {
  const {
    projectId, slot, session, agentId, agentName, connecting, running, composerId, runtimeScope, builtInMemory,
    builtInComposerId, onError,
  } = input;
  const { t } = useTranslation(["common", "ai"]);
  const builtInSource = useBuiltInPickerSource(useConfiguredBuiltInGroups());
  const acpSource = useAcpPickerSource(slot);
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const locked = running || pending || session?.status !== "ready";
  const busyReason = running || pending ? t(($) => $.ai.composer.lockedWhileRunning) : undefined;

  useEffect(() => {
    if (running) setOpen(false);
  }, [running]);

  const apply = useCallback((request: Promise<AcpSnapshot> | null) => {
    if (!request) return;
    onError(null);
    setPending(true);
    void request
      .then((snapshot) => useAcpSessionsStore.getState().setSnapshot(snapshot))
      .catch((error: unknown) => onError(acpError(error)))
      .finally(() => setPending(false));
  }, [onError]);

  const setOption = useCallback((option: AcpConfigOption, value: AcpConfigValue) => {
    if (session) apply(acpSetConfigOption(projectId, session.id, option.id, value));
  }, [apply, projectId, session]);

  const target = useMemo<RuntimeTarget>(() => ({
    setRuntime: (runtime) =>
      useAssistantRuntimeStore.getState().setScopeRuntime(runtimeScope ?? WORKSPACE_ASSISTANT_SCOPE, runtime),
    acpSlot: slot,
    builtInMemory: builtInMemory ?? workspaceSessionMemory,
    fromComposerId: composerId,
  }), [builtInMemory, composerId, runtimeScope, slot]);

  const onPick = useCallback((entryId: string, modelId: string | null) => {
    const picked = acpSource.entries.find((entry) => entry.id === entryId)?.agentId;
    if (picked) {
      pickAgent(target, picked, acpPickComposerId(slot, picked), modelId);
      return;
    }
    if (modelId) pickBuiltInModel(target, { providerId: entryId, modelId }, builtInComposerId);
  }, [acpSource.entries, builtInComposerId, slot, target]);

  const sources = useMemo(() => [builtInSource, acpSource], [acpSource, builtInSource]);
  const usage = useMemo(() => {
    const snapshot = toUsageSnapshot(session?.usage);
    return { snapshot, line: usageTooltipLine(snapshot) };
  }, [session?.usage]);
  const model = useMemo<ModelPickerModel>(() => ({
    ...acpPickerModelParts(session, { agentId, agentName, connecting, disabled: running }),
    sources,
    usage,
    onPick,
    onOpenProviderSettings: openProviderSettings,
  }), [agentId, agentName, connecting, onPick, running, session, sources, usage]);

  const leading = useMemo(
    () => <AssistantModelPicker model={model} open={open} onOpenChange={setOpen} />,
    [model, open],
  );

  const pickers = useMemo(() => {
    const items = acpEffortItems(session);
    const value = acpEffortValue(session);
    const name = t(($) => $.ai.effort.ariaLabel, { level: items.find((item) => item.value === value)?.label ?? "" });
    const effort = choicePickerControl({
      id: "effort",
      items,
      value,
      onChange: (next) => {
        if (session) apply(acpEffortRequest(projectId, session, next));
      },
      name,
      icon: Gauge,
      heading: t(($) => $.ai.effort.heading),
      tooltip: [name, t(($) => $.ai.effort.tooltip)],
      disabled: locked,
      reason: busyReason,
      testId: "acp-effort-picker",
      foldOrder: EFFORT_FOLD,
    });
    const access = acpAccessItems(session);
    const current = access.items.find((item) => item.value === access.value);
    const modes = choicePickerControl({
      id: "access",
      items: access.items,
      value: access.value,
      onChange: (next) => {
        if (session) apply(acpModeRequest(projectId, session, next));
      },
      name: t(($) => $.ai.approval.selectorAriaLabel, { mode: current?.label ?? access.fallback ?? "" }),
      icon: Lock,
      showIcon: true,
      tooltip: [current?.label ?? access.fallback, current?.description].filter((line): line is string => Boolean(line)),
      disabled: locked,
      reason: busyReason,
      footer: access.footer,
      fallback: access.fallback,
      testId: "acp-mode-picker",
    });
    const options = acpOptionControls(session, setOption, { locked, reason: busyReason });
    return [effort, modes, ...options].filter((control): control is ToolbarControl => control !== null);
  }, [apply, busyReason, locked, projectId, session, setOption, t]);

  const openPicker = useCallback(() => setOpen(true), []);

  return { leading, pickers, openPicker };
}
