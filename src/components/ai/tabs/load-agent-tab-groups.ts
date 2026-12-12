import { lazy } from "@/lib/preloadable";

type AgentTabGroupsModule = typeof import("./AgentTabGroups");

let loaded: AgentTabGroupsModule | null = null;

export const LazyAgentTabGroups = lazy(() =>
  import("./AgentTabGroups").then((module) => {
    loaded = module;
    return { default: module.AgentTabGroups };
  }),
);

export function loadAgentTabGroups(): Promise<AgentTabGroupsModule> {
  return LazyAgentTabGroups.preload().then(() => loaded as AgentTabGroupsModule);
}

export function loadedAgentTabGroups(): AgentTabGroupsModule | null {
  if (!loaded) void loadAgentTabGroups().catch(() => undefined);
  return loaded;
}
