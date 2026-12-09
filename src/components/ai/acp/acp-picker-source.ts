import { createElement, useMemo, useState } from "react";
import type {
  ContractAction, PickerEntry, PickerModel, PickerModelGroup, PickerReadiness, PickerSource,
} from "@/components/ai/assistant-contracts";
import { useAcpCatalog } from "@/components/ai/use-agent-targets";
import { i18n } from "@/i18n";
import {
  acpError, acpInstall, acpReadiness, type AcpAgentStatus, type AcpConfigOption, type AcpReadiness, type AcpSession,
} from "@/lib/acp";
import { displayText } from "@/lib/display-path";
import { toast } from "@/lib/toast";
import { useAcpSessionView, useAcpSessionsStore } from "@/store/acp-sessions";
import { AgentLogo } from "./AgentLogo";
import { openCliAgentSettings } from "./agent-settings";

type Controls = AcpSession["controls"];

interface AcpModelChoice {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly group: string | null;
  readonly blocked: boolean;
}

const READINESS: Record<AcpReadiness, PickerReadiness> = {
  ready: "ready",
  "bridge-missing": "setup",
  "cli-missing": "setup",
  unavailable: "unavailable",
};

export function acpEntryId(agentId: string): string {
  return `acp:${agentId}`;
}

export function modelConfigOption(controls: Controls): AcpConfigOption | undefined {
  return controls.options?.find((option) => option.category === "model" && option.kind.type === "select");
}

export function sessionModelChoices(controls: Controls): AcpModelChoice[] {
  const model = modelConfigOption(controls);
  if (model?.kind.type === "select") {
    return model.kind.options.map((choice) => ({
      id: choice.value, name: choice.name, description: choice.description, group: choice.group, blocked: choice.blocked,
    }));
  }
  return controls.models.map((entry) => ({
    id: entry.modelId, name: entry.name, description: null, group: null, blocked: false,
  }));
}

export function sessionModelName(controls: Controls): string | null {
  const option = modelConfigOption(controls);
  const id = option?.kind.type === "select" ? option.kind.currentValue : controls.modelId;
  if (!id) return null;
  return sessionModelChoices(controls).find((choice) => choice.id === id)?.name ?? id;
}

function modelGroups(agentId: string, choices: readonly AcpModelChoice[]): PickerModelGroup[] {
  const groups: { id: string; heading?: string; models: PickerModel[] }[] = [];
  let current: string | null = null;
  for (const choice of choices) {
    const heading: string | null = choice.group ?? current;
    if (groups.length === 0 || heading !== current) {
      groups.push({ id: `${agentId}:${groups.length}`, ...(heading ? { heading } : {}), models: [] });
      current = heading;
    }
    groups[groups.length - 1].models.push({
      id: choice.id,
      name: choice.name,
      ...(choice.description ? { description: choice.description } : {}),
      testId: `acp-model-${choice.id}`,
    });
  }
  return groups;
}

function readinessReason(agent: AcpAgentStatus, readiness: AcpReadiness): string {
  if (readiness === "bridge-missing") {
    return i18n.t(($) => $.ai.acp.readiness.bridgeMissing, { version: agent.definition.version });
  }
  if (readiness === "cli-missing") return i18n.t(($) => $.ai.acp.readiness.cliNotFound);
  return agent.reason ? displayText(agent.reason) : i18n.t(($) => $.ai.acp.readiness.unavailable);
}

function setupAction(
  agent: AcpAgentStatus,
  readiness: AcpReadiness,
  installing: string | null,
  install: (agentId: string) => void,
): ContractAction {
  const { id, name } = agent.definition;
  if (readiness === "bridge-missing" && agent.canInstall) {
    return {
      label: installing === id ? i18n.t(($) => $.ai.acp.installing) : i18n.t(($) => $.ai.acp.installBridge),
      run: () => install(id),
      disabled: installing !== null,
      testId: `acp-picker-install-${id}`,
    };
  }
  return {
    label: i18n.t(($) => $.ai.acp.setup.setUp, { name }),
    run: () => openCliAgentSettings(id),
    testId: `acp-picker-set-up-${id}`,
  };
}

function agentEntry(agent: AcpAgentStatus, installing: string | null, install: (agentId: string) => void): PickerEntry {
  const { id, name } = agent.definition;
  const readiness = acpReadiness(agent);
  return {
    id: acpEntryId(id),
    kind: "agent",
    name,
    logo: (size) => createElement(AgentLogo, { agentId: id, size }),
    readiness: READINESS[readiness],
    ...(readiness === "ready"
      ? {}
      : { reason: readinessReason(agent, readiness), setup: setupAction(agent, readiness, installing, install) }),
    agentId: id,
    testId: `agent-${id}`,
  };
}

const NO_AGENTS: PickerSource = { id: "acp", entries: [], state: "ready", groupsFor: () => [] };

export function useAcpPickerSource(slot: string | null, remembered?: (agent: AcpAgentStatus) => Controls | null): PickerSource {
  const { data, isError, refetch } = useAcpCatalog(slot !== null);
  const sessionId = useAcpSessionsStore((state) => (slot ? (state.activeByProject[slot] ?? null) : null));
  const session = useAcpSessionView(sessionId);
  const [installing, setInstalling] = useState<string | null>(null);
  return useMemo((): PickerSource => {
    if (slot === null) return NO_AGENTS;
    const install = (agentId: string) => {
      setInstalling(agentId);
      void acpInstall(agentId)
        .catch((error: unknown) => toast.error(acpError(error)))
        .finally(() => setInstalling(null));
    };
    const catalog = data ?? [];
    const agentOf = (id: string) => catalog.find((agent) => acpEntryId(agent.definition.id) === id);
    const controlsOf = (agent: AcpAgentStatus | undefined) => {
      if (!agent || acpReadiness(agent) !== "ready") return null;
      const own = session?.agentId === agent.definition.id ? session : undefined;
      if (own && own.status !== "connecting" && own.status !== "auth_required") return own.controls;
      const starting = own && sessionModelChoices(own.controls).length > 0 ? own.controls : null;
      return remembered?.(agent) ?? starting;
    };
    let state: PickerSource["state"] = "loading";
    if (data) state = "ready";
    else if (isError) state = "error";
    return {
      id: "acp",
      entries: catalog.map((agent) => agentEntry(agent, installing, install)),
      state,
      ...(state === "error"
        ? { retry: { label: i18n.t(($) => $.common.actions.retry), run: () => void refetch() } }
        : {}),
      groupsFor: (id) => {
        const agent = agentOf(id);
        const controls = controlsOf(agent);
        if (!agent || !controls) return "after-start";
        return modelGroups(agent.definition.id, sessionModelChoices(controls).filter((choice) => !choice.blocked));
      },
      noteFor: (id) => {
        const agent = agentOf(id);
        if (!agent || acpReadiness(agent) !== "ready") return null;
        const controls = controlsOf(agent);
        if (!controls) return i18n.t(($) => $.ai.acp.picker.afterStart, { agent: agent.definition.name });
        return sessionModelChoices(controls).length > 0 ? null : i18n.t(($) => $.ai.acp.modelManaged);
      },
    };
  }, [slot, data, isError, refetch, session, installing, remembered]);
}
