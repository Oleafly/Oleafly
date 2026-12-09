import { StarOff } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { acpEntryId } from "@/components/ai/acp/acp-picker-source";
import { useModelFavorites } from "@/components/ai/model-picker/use-model-favorites";
import { useAcpCatalog } from "@/components/ai/use-agent-targets";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { useProviderConfig } from "@/hooks/use-provider-config";
import { configuredProviders } from "@/lib/ai-model-groups";
import { type ModelFavorite, modelKey } from "@/lib/ai-model-state";
import { effectiveProviderKeys, getProvider } from "@/lib/ai-providers";
import { CLI_AGENT_PREFIX } from "@/lib/ai-route";
import type { AppConfig } from "@/lib/tauri";

export function orphanedFavorites(config: AppConfig, agentEntries: ReadonlySet<string> | null): ModelFavorite[] {
  const configured = new Set(
    configuredProviders({
      keys: effectiveProviderKeys(config),
      customProviders: config.ai_custom_providers ?? [],
      providerModels: {},
    }).map((provider) => provider.id),
  );
  return (config.ai_model_favorites ?? []).filter((favorite) => {
    if (configured.has(favorite.provider)) return false;
    if (!favorite.provider.startsWith(CLI_AGENT_PREFIX)) return true;
    return agentEntries !== null && !agentEntries.has(favorite.provider);
  });
}

function providerLabel(provider: string, config: AppConfig): string {
  if (provider.startsWith(CLI_AGENT_PREFIX)) return provider.slice(CLI_AGENT_PREFIX.length);
  return (
    getProvider(provider)?.name ??
    config.ai_custom_providers?.find((custom) => custom.id === provider)?.name ??
    provider
  );
}

export function OrphanedFavorites() {
  const { t } = useTranslation(["common", "settings", "ai"]);
  const { config } = useProviderConfig();
  const favorites = useModelFavorites(config?.ai_model_favorites);
  const catalog = useAcpCatalog(true);
  const agentEntries = useMemo(
    () => (catalog.data ? new Set(catalog.data.map((agent) => acpEntryId(agent.definition.id))) : null),
    [catalog.data],
  );
  const orphans = useMemo(
    () =>
      config
        ? orphanedFavorites(config, agentEntries).filter((favorite) =>
            favorites.keys.has(modelKey(favorite.provider, favorite.model)),
          )
        : [],
    [config, agentEntries, favorites.keys],
  );
  if (!config || orphans.length === 0) return null;

  return (
    <section data-testid="ai-orphaned-favorites" className="space-y-1.5 rounded-lg border bg-card p-3">
      <h3 className="text-xs font-medium">{t(($) => $.settings.ai.models.favorites.title)}</h3>
      <p className="text-[0.6875rem] text-muted-foreground">{t(($) => $.settings.ai.models.favorites.description)}</p>
      <ul className="space-y-1">
        {orphans.map((favorite) => {
          const provider = providerLabel(favorite.provider, config);
          return (
            <li
              key={modelKey(favorite.provider, favorite.model)}
              data-testid={`ai-orphaned-favorite-${favorite.provider}-${favorite.model}`}
              className="flex items-center gap-2 rounded-md px-1.5 py-1"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-xs">{favorite.model}</span>
                <span className="truncate text-[0.6875rem] text-muted-foreground">{provider}</span>
              </span>
              <TooltipIconButton
                label={t(($) => $.settings.ai.models.favorites.removeOrphanAriaLabel, {
                  model: favorite.model,
                  provider,
                })}
                tooltip={t(($) => $.ai.models.removeFavorite)}
                tone="muted"
                side="top"
                onClick={() => favorites.set(favorite.provider, favorite.model, false)}
                className="size-6"
              >
                <StarOff aria-hidden className="size-3.5" />
              </TooltipIconButton>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
