import type { AssistantScopeValue } from "@/components/ai/assistant-scope";

function noCachedContent(): undefined {
  return undefined;
}

export async function workScopeFor(scope: AssistantScopeValue, workProjectId: string | null): Promise<AssistantScopeValue> {
  if (!workProjectId || workProjectId === scope.projectId) return scope;
  const { createTreeToolsHost } = await import("@/lib/ai-tools");
  return {
    ...scope,
    toolHost: createTreeToolsHost({ projectId: workProjectId, scope: scope.key, mainDoc: scope.mainDoc }),
    cachedContent: noCachedContent,
    features: { ...scope.features, outputs: false },
  };
}
