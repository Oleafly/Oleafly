import { Channel, invoke } from "@tauri-apps/api/core";
import type { ScriptLanguage } from "@oleafly/actions";

export interface ActionFileEntry {
  name: string;
  modifiedMs: number;
  text: string | null;
  error: string | null;
}

export type StepStart = { kind: "program"; argv: string[] } | { kind: "script"; language: ScriptLanguage; code: string; args: string[] };

export type StepFolderRequest = { kind: "project" } | { kind: "file"; path: string } | { kind: "build" };

export interface StepRequest {
  projectId: string;
  runId: string;
  start: StepStart;
  folder: StepFolderRequest;
  stdin?: string;
  env: Record<string, string>;
  capture: boolean;
  detached: boolean;
  limitSeconds?: number;
}

export type StepEvent = { event: "output"; stream: "stdout" | "stderr"; text: string } | { event: "skipped"; bytes: number };

export interface StepResult {
  outcome: "finished" | "started" | "stopped" | "timedOut";
  code: number | null;
  stdout: string | null;
  tooLong: boolean;
}

export interface ActionFolders {
  project: string;
  /** Relative to the project when it is inside it. */
  build: string;
  buildName: string;
}

export interface LocatedProgram {
  name: string;
  path: string | null;
}

export interface ImportSourceFile {
  id: "texmaker" | "texstudio" | "vscode";
  path: string;
  text: string;
  macros: string[];
}

export const listActionFiles = () => invoke<ActionFileEntry[]>("actions_list");
export const writeActionFile = (name: string, text: string) => invoke<void>("actions_write", { name, text });
export const actionFolders = (projectId: string) => invoke<ActionFolders>("actions_folders", { projectId });
export const actionFileStamp = (projectId: string, path: string) => invoke<string | null>("actions_file_stamp", { projectId, path });
export const openCompiledPdf = (projectId: string, name: string) => invoke<void>("actions_open_pdf", { projectId, name });
export const locatePrograms = (projectId: string, names: string[]) => invoke<LocatedProgram[]>("actions_locate", { projectId, names });
export const actionImportSources = () => invoke<ImportSourceFile[]>("actions_import_sources");
export const stopActionRun = (runId: string) => invoke<void>("actions_stop", { runId });

const LAST_OUTPUT_MS = 5000;

/** Long output travels apart from the result and can arrive after it, so this waits for all of it. */
export async function runActionStep(request: StepRequest, onEvent: (event: StepEvent) => void): Promise<StepResult> {
  const channel = new Channel<StepEvent | { event: "ended" }>();
  const ended = new Promise<void>((resolve) => {
    channel.onmessage = (event) => {
      if (event.event === "ended") resolve();
      else onEvent(event);
    };
  });
  const result = await invoke<StepResult>("actions_run_step", { request, channel });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([ended, new Promise<void>((resolve) => { timer = setTimeout(resolve, LAST_OUTPUT_MS); })]);
  clearTimeout(timer);
  return result;
}
