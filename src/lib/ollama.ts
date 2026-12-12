import { invoke } from "@tauri-apps/api/core";
import { errorStartsWith } from "@/lib/error-prefix";
import { sharedReads } from "@/lib/shared-read";

// IPv4 loopback literal, not "localhost": Ollama binds 127.0.0.1 by default and
// on Windows "localhost" can resolve to ::1 (IPv6) first and fail to connect.
export const DEFAULT_OLLAMA_HOST = "http://127.0.0.1:11434";

export function ollamaUnreachable(error: unknown): boolean {
  return errorStartsWith(error, "Ollama not reachable at ");
}

const modelReads = sharedReads<string[]>();
const detailReads = sharedReads<OllamaModelInfo[]>();

export function listOllamaModels(host: string): Promise<string[]> {
  const target = host.trim() || DEFAULT_OLLAMA_HOST;
  return modelReads(target, () => invoke<string[]>("ollama_list_models", { host: target }));
}

/** A pulled model and what it can do ("vision", "tools", ...); null when
 * Ollama did not say. `remote` marks an Ollama Cloud model: the local Ollama
 * lists it, but its requests go to another computer. `stopsThinking` marks a
 * thinking model that Ollama can tell not to think. */
export interface OllamaModelInfo {
  name: string;
  capabilities: string[] | null;
  remote?: boolean;
  stopsThinking?: boolean;
}

// Like listOllamaModels, with each model's capabilities. Older Ollama
// versions are asked per model through /api/show, within a few seconds.
export function listOllamaModelDetails(host: string): Promise<OllamaModelInfo[]> {
  const target = host.trim() || DEFAULT_OLLAMA_HOST;
  return detailReads(target, () => invoke<OllamaModelInfo[]>("ollama_list_model_details", { host: target }));
}

/** The models whose thinking Ollama turns off for `reasoning_effort: "none"`.
 * A think-only model is left out: it would think anyway, into its answer. */
export function switchableThinkingModels(models: readonly OllamaModelInfo[]): Set<string> {
  return new Set(models.filter((model) => model.stopsThinking === true).map((model) => model.name));
}

export function ollamaInstalled(): Promise<boolean> {
  return invoke<boolean>("ollama_installed");
}

// Spawns `ollama serve`. Resolves once the process starts; the caller re-checks
// reachability, since the server needs a moment to bind its port.
export function startOllama(): Promise<void> {
  return invoke<void>("ollama_start");
}
