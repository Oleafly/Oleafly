import type { ResearchTaskAgentOption } from "./ResearchTasksPanel";

type AgentIdentity = Pick<ResearchTaskAgentOption, "runtimeId" | "agentId" | "modelId">;

export function taskAgentKey(agent: AgentIdentity): string {
  return `${agent.runtimeId}\u0000${agent.agentId}\u0000${agent.modelId}`;
}

export interface TaskAgentChoices {
  readonly usable: readonly ResearchTaskAgentOption[];
  readonly shown: readonly ResearchTaskAgentOption[];
  readonly hidden: readonly ResearchTaskAgentOption[];
}

function matches(agent: ResearchTaskAgentOption, terms: readonly string[]): boolean {
  const text = [agent.label, agent.agentName, agent.modelLabel].filter(Boolean).join(" ").toLocaleLowerCase();
  return terms.every((term) => text.includes(term));
}

export function taskAgentChoices(agents: readonly ResearchTaskAgentOption[], query: string): TaskAgentChoices {
  const seen = new Set<string>();
  const usable: ResearchTaskAgentOption[] = [];
  const hidden: ResearchTaskAgentOption[] = [];
  for (const agent of agents) {
    const key = taskAgentKey(agent);
    if (seen.has(key)) continue;
    seen.add(key);
    (agent.available === false ? hidden : usable).push(agent);
  }
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return { usable, shown: terms.length > 0 ? usable.filter((agent) => matches(agent, terms)) : usable, hidden };
}
