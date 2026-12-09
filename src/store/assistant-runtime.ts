import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isWorkspaceScope } from "@/components/ai/chat-run-registry";
import { followPersistedStore } from "@/lib/storage-sync";

export type AssistantRuntime = "built-in" | "acp";

const SCOPED_DEFAULT = "scoped-default";
const MAX_SCOPED_RUNTIMES = 100;

interface AssistantRuntimeState {
  runtime: AssistantRuntime;
  runtimeByScope: Readonly<Record<string, AssistantRuntime>>;
  setRuntime: (runtime: AssistantRuntime) => void;
  setScopeRuntime: (scope: string, runtime: AssistantRuntime) => void;
}

type RuntimeHandler = (runtime: AssistantRuntime) => void;

const scopeHandlers = new Map<string, RuntimeHandler>();

export function handleScopeRuntime(scope: string, handler: RuntimeHandler): () => void {
  scopeHandlers.set(scope, handler);
  return () => {
    if (scopeHandlers.get(scope) === handler) scopeHandlers.delete(scope);
  };
}

export function selectScopeRuntime(scope: string) {
  return (state: Pick<AssistantRuntimeState, "runtime" | "runtimeByScope">): AssistantRuntime => {
    if (isWorkspaceScope(scope)) return state.runtime;
    return state.runtimeByScope[scope] ?? state.runtimeByScope[SCOPED_DEFAULT] ?? "built-in";
  };
}

function isRuntime(value: unknown): value is AssistantRuntime {
  return value === "built-in" || value === "acp";
}

function savedScopes(value: unknown): Record<string, AssistantRuntime> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      (entry): entry is [string, AssistantRuntime] => isRuntime(entry[1]),
    ),
  );
}

function withScope(
  current: Readonly<Record<string, AssistantRuntime>>,
  scope: string,
  runtime: AssistantRuntime,
): Record<string, AssistantRuntime> {
  const { [scope]: _previous, [SCOPED_DEFAULT]: _default, ...rest } = current;
  const kept = Object.entries(rest).slice(-(MAX_SCOPED_RUNTIMES - 2));
  return { ...Object.fromEntries(kept), [scope]: runtime, [SCOPED_DEFAULT]: runtime };
}

export const useAssistantRuntimeStore = create<AssistantRuntimeState>()(
  persist(
    (set) => ({
      runtime: "built-in",
      runtimeByScope: {},
      setRuntime: (runtime) => set({ runtime }),
      setScopeRuntime: (scope, runtime) => {
        const handler = scopeHandlers.get(scope);
        if (handler) {
          handler(runtime);
          return;
        }
        if (isWorkspaceScope(scope)) {
          set({ runtime });
          return;
        }
        set((state) => ({ runtimeByScope: withScope(state.runtimeByScope, scope, runtime) }));
      },
    }),
    {
      name: "oleafly.assistant-runtime.v1",
      partialize: (state) =>
        Object.keys(state.runtimeByScope).length > 0
          ? { runtime: state.runtime, runtimeByScope: state.runtimeByScope }
          : { runtime: state.runtime },
      merge: (persisted, current) => {
        const saved = persisted as Partial<AssistantRuntimeState> | null;
        return {
          ...current,
          runtime: saved?.runtime === "acp" ? "acp" : "built-in",
          runtimeByScope: savedScopes(saved?.runtimeByScope),
        };
      },
    },
  ),
);

followPersistedStore(useAssistantRuntimeStore);
