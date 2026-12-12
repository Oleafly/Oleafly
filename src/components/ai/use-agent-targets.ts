import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { i18n } from "@/i18n";
import { acpCatalog, acpUsable } from "@/lib/acp";
import type { DelegationTarget } from "@/lib/agent-mentions";

interface ProviderGroup {
  id: string;
  name: string;
  models: readonly { id: string; name?: string; trust?: string }[];
}

const ACP_CATALOG_KEY = ["acp", "catalog"];
const watchedClients = new WeakSet<QueryClient>();

export function refreshAcpCatalog(client: QueryClient): Promise<void> {
  return client
    .cancelQueries({ queryKey: ACP_CATALOG_KEY })
    .then(() => client.invalidateQueries({ queryKey: ACP_CATALOG_KEY }));
}

function watchCatalogChanges(client: QueryClient): void {
  if (watchedClients.has(client)) return;
  watchedClients.add(client);
  window.addEventListener("oleafly:acp-catalog-changed", () => void refreshAcpCatalog(client));
}

export function useAcpCatalog(enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => watchCatalogChanges(queryClient), [queryClient]);
  return useQuery({
    queryKey: ACP_CATALOG_KEY,
    queryFn: () => acpCatalog(false),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

export function useAgentTargets(projectId: string | null, groups: readonly ProviderGroup[]) {
  const catalog = useAcpCatalog(!!projectId);
  return useMemo<DelegationTarget[]>(() => [
    ...(catalog.data ?? []).filter((agent) => acpUsable(agent)).map((agent) => ({
      id: agent.definition.id,
      label: agent.definition.name,
      detail: i18n.t(($) => $.ai.agents.cliDetail),
      runtime: "acp" as const,
      agentId: agent.definition.id,
      taskUnavailableReason: agent.taskUnavailableReason,
    })),
    ...groups.flatMap((group) => group.models.filter((model) => model.trust !== "blocked").map((model) => ({
      id: `api:${encodeURIComponent(group.id)}:${encodeURIComponent(model.id)}`,
      label: model.name ?? model.id,
      detail: i18n.t(($) => $.ai.agents.builtInDetail, { provider: group.name }),
      runtime: "built-in" as const,
      providerId: group.id,
      modelId: model.id,
    }))),
  ], [catalog.data, groups]);
}
