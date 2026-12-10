import {
  type QueryClient, queryOptions, skipToken, type UseQueryResult, useQueries, useQuery, useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import type { ContractAction } from "@/components/ai/assistant-contracts";
import { i18n } from "@/i18n";
import { acpRefreshModels, type AcpAgentStatus, type AcpModelCatalog, type AcpPreferences } from "@/lib/acp";

export interface AcpModelList {
  readonly catalog: AcpModelCatalog | undefined;
  readonly checking: boolean;
  readonly failed: boolean;
}

const NO_LISTS: ReadonlyMap<string, AcpModelList> = new Map();

function modelsKey(agentId: string) {
  return ["acp", "models", agentId];
}

function watchedModels(agentId: string) {
  return queryOptions<AcpModelCatalog>({ queryKey: modelsKey(agentId), queryFn: skipToken, staleTime: Number.POSITIVE_INFINITY });
}

function modelList(result: UseQueryResult<AcpModelCatalog>): AcpModelList {
  return {
    catalog: result.data,
    checking: result.fetchStatus === "fetching",
    failed: result.isError || Boolean(result.data?.error),
  };
}

function fetchModels(client: QueryClient, agentId: string, force: boolean): Promise<unknown> {
  return client
    .fetchQuery({ queryKey: modelsKey(agentId), queryFn: () => acpRefreshModels(agentId, force), staleTime: 0 })
    .catch(() => undefined);
}

export function useAcpModelLists(agentIds: readonly string[]): ReadonlyMap<string, AcpModelList> {
  const key = agentIds.join("\u0000");
  const combine = useCallback(
    (results: UseQueryResult<AcpModelCatalog>[]) =>
      results.length === 0 ? NO_LISTS : new Map(key.split("\u0000").map((id, index) => [id, modelList(results[index])])),
    [key],
  );
  return useQueries({ queries: agentIds.map(watchedModels), combine });
}

export function useAcpModelCatalog(agentId: string | null): AcpModelCatalog | undefined {
  return useQuery(watchedModels(agentId ?? "")).data;
}

export function useAcpModelRefresh(agentId: string | null): ContractAction | null {
  const client = useQueryClient();
  const asked = useRef(new Map<string, Promise<unknown>>());
  useEffect(() => {
    if (agentId === null || asked.current.has(agentId)) return;
    asked.current.set(agentId, fetchModels(client, agentId, false));
  }, [agentId, client]);
  const list = modelList(useQuery(watchedModels(agentId ?? "")));
  if (agentId === null || !list.failed) return null;
  return {
    label: i18n.t(($) => $.common.actions.retry),
    disabled: list.checking,
    run: () => {
      if (client.isFetching({ queryKey: modelsKey(agentId) }) === 0) void fetchModels(client, agentId, true);
    },
    testId: `ai-model-list-retry-${agentId}`,
  };
}

export function pickerAgents(
  catalog: readonly AcpAgentStatus[],
  preferences: AcpPreferences | null,
  kept: string | null,
): AcpAgentStatus[] {
  const hidden = new Set(preferences?.hiddenAgents ?? []);
  const order = new Map((preferences?.agentOrder ?? []).map((id, index) => [id, index]));
  const rank = (agent: AcpAgentStatus) => order.get(agent.definition.id) ?? order.size;
  return catalog
    .filter((agent) => !hidden.has(agent.definition.id) || agent.definition.id === kept)
    .map((agent, index) => ({ agent, index }))
    .sort((left, right) => rank(left.agent) - rank(right.agent) || left.index - right.index)
    .map(({ agent }) => agent);
}
