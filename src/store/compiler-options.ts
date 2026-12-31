import { create } from "zustand";
import { compilerOptions, setCompilerOptions, type CompilerId, type CompilerLines } from "@/lib/tauri";
import { COMPILER_IDS } from "@/lib/tex-compilers";
import { useSettingsStore } from "@/store/settings";

export const COMPILER_OPTIONS_SETTINGS_TARGET = "latex-compiler-options";

interface CompilerOptionsStore {
  lines: CompilerLines;
  drafts: CompilerLines;
  load: () => Promise<void>;
  save: (lines: CompilerLines) => Promise<void>;
  type: (compiler: CompilerId, line: string) => void;
  commit: (compiler: CompilerId, line: string) => Promise<void>;
}

let lastTask: Promise<void> = Promise.resolve();

function inOrder(task: () => Promise<void>): Promise<void> {
  const run = lastTask.then(task);
  lastTask = run.catch(() => {});
  return run;
}

export const useCompilerOptionsStore = create<CompilerOptionsStore>((set, get) => ({
  lines: {},
  drafts: {},
  load: () => inOrder(async () => set({ lines: await compilerOptions() })),
  save: (lines) => inOrder(async () => set({ lines: await setCompilerOptions(lines) })),
  type: (compiler, line) => set(({ drafts }) => ({ drafts: { ...drafts, [compiler]: line } })),
  commit: (compiler, line) =>
    inOrder(async () => {
      const { lines } = get();
      const saved = line.trim() === (lines[compiler] ?? "") ? lines : await setCompilerOptions({ [compiler]: line });
      set(({ drafts: { [compiler]: draft, ...others } }) => ({
        lines: saved,
        drafts: draft === undefined || draft === line ? others : { ...others, [compiler]: draft },
      }));
    }),
}));

export function replaceCompilerOptions(lines: CompilerLines): Promise<void> {
  useCompilerOptionsStore.setState({ drafts: {} });
  const every = COMPILER_IDS.map((compiler) => [compiler, lines[compiler] ?? ""]);
  return useCompilerOptionsStore.getState().save(Object.fromEntries(every));
}

export function openCompilerOptionsSettings(): void {
  const settings = useSettingsStore.getState();
  settings.setSettingsScrollTarget(COMPILER_OPTIONS_SETTINGS_TARGET);
  settings.openSettingsAt("engine");
}
