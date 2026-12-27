import type { ActionVariable, TemplateValues } from "@oleafly/actions";
import { create } from "zustand";
import { logError } from "@/lib/log";
import { useFilesStore } from "@/store/files";
import { runContext, valuesFor } from "./context";
import { type ActionFolders, actionFolders, locatePrograms } from "./ipc";

interface Known {
  projectId: string | null;
  folders: ActionFolders | null;
  /** Where each program is, or null when it isn't on this computer. */
  programs: Readonly<Record<string, string | null>>;
}

/** What the action editor shows beside a command: today's values and whether its program exists. */
export const useKnownPrograms = create<Known>(() => ({ projectId: null, folders: null, programs: {} }));

const LONG_VALUE = 60;
const asked = new Set<string>();

export async function refreshKnown(): Promise<void> {
  const { projectId } = useFilesStore.getState();
  asked.clear();
  useKnownPrograms.setState({ projectId, folders: null, programs: {} });
  if (!projectId) return;
  try {
    const folders = await actionFolders(projectId);
    if (useKnownPrograms.getState().projectId === projectId) useKnownPrograms.setState({ folders });
  } catch (error) {
    void logError("find the action folders", error);
  }
}

export function lookForProgram(name: string): void {
  const { projectId } = useFilesStore.getState();
  if (!projectId || !name || asked.has(name)) return;
  asked.add(name);
  locatePrograms(projectId, [name]).then(
    ([found]) => {
      if (useKnownPrograms.getState().projectId === projectId) useKnownPrograms.setState(({ programs }) => ({ programs: { ...programs, [name]: found?.path ?? null } }));
    },
    (error: unknown) => void logError("look for a program", error),
  );
}

export function currentValues(folder: "project" | "file" | "build" = "project"): TemplateValues | null {
  const { projectId, folders } = useKnownPrograms.getState();
  return projectId && folders && useFilesStore.getState().projectId === projectId ? valuesFor(folder, runContext(projectId, folders), {}, []) : null;
}

export function currentValue(name: ActionVariable): string {
  const value = currentValues()?.variables[name] ?? "";
  const line = value.split("\n")[0];
  return line.length > LONG_VALUE ? `${line.slice(0, LONG_VALUE)}…` : line;
}
