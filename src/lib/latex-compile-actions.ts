import type { LatexBuild } from "@oleafly/backend-port";
import { i18n } from "@/i18n";
import { decodeAppError, describeError, SHELL_ESCAPE_DECLINED } from "@/lib/app-error";
import { setLatexBuild, setLatexRecipe } from "@/lib/latex-build";
import { logError } from "@/lib/log";
import { toast } from "@/lib/toast";
import { recompileWithPreview } from "@/lib/compile-preview";
import { useEngineStore } from "@/store/engine";
import { latexmkBlocked } from "@/lib/tex-distributions";
import { useEnginePickerStore } from "@/store/engine-picker";
import { engineSwitchToastKey, useFilesStore } from "@/store/files";

export function shellEscapeDeclined(error: unknown): boolean {
  return decodeAppError(error)?.code === SHELL_ESCAPE_DECLINED;
}

export async function chooseLatexRecipe(name: string | null): Promise<void> {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return;
  try {
    await setLatexRecipe(projectId, name);
    await useFilesStore.getState().refreshEngine();
  } catch (error) {
    void logError("choose the build recipe", error);
    toast.errorUnique(
      engineSwitchToastKey(projectId),
      decodeAppError(error) ? describeError(error) : i18n.t(($) => $.shell.compile.recipes.saveFailed),
    );
    return;
  }
  void recompileWithPreview();
}

export async function saveLatexBuild(projectId: string, build: LatexBuild, recompile: boolean): Promise<void> {
  await setLatexBuild(projectId, build);
  if (useFilesStore.getState().projectId !== projectId) return;
  await useFilesStore.getState().refreshEngine();
  if (recompile) void recompileWithPreview();
}

export async function offerTexSetupAfterSwitch(): Promise<void> {
  const { projectId } = useFilesStore.getState();
  const engine = useEngineStore.getState();
  if (engine.installing) return;
  await engine.refresh({ rescan: "full" });
  const blocked = latexmkBlocked(useEngineStore.getState().info);
  const files = useFilesStore.getState();
  if (blocked && files.projectId === projectId && files.engine.id === "latexmk") {
    useEnginePickerStore.getState().openPicker("tex-missing", []);
  }
}

interface ShellEscapeChange {
  readonly projectId: string;
  readonly allow: boolean;
  change: Promise<boolean>;
}

let shellEscapeChange: ShellEscapeChange | null = null;

export function applyShellEscape(
  allow: boolean,
  options: Readonly<{ recompile?: boolean }> = {},
): Promise<boolean> {
  const files = useFilesStore.getState();
  const projectId = files.projectId;
  if (!projectId) return Promise.resolve(false);
  const pending = shellEscapeChange?.projectId === projectId ? shellEscapeChange : null;
  if (pending?.allow === allow) return pending.change;
  if (!pending && files.engine.allow_shell_escape === allow) return Promise.resolve(true);
  const entry: ShellEscapeChange = { projectId, allow, change: Promise.resolve(false) };
  const latest = () => shellEscapeChange === entry && useFilesStore.getState().projectId === projectId;
  const run = () => (latest() ? changeShellEscape(projectId, allow, options, latest) : Promise.resolve(false));
  shellEscapeChange = entry;
  entry.change = (pending ? pending.change.then(run, run) : run()).finally(() => {
    if (shellEscapeChange === entry) shellEscapeChange = null;
  });
  return entry.change;
}

async function changeShellEscape(
  projectId: string,
  allow: boolean,
  { recompile = false }: Readonly<{ recompile?: boolean }>,
  latest: () => boolean,
): Promise<boolean> {
  if (!allow || recompile) {
    const { compileIsBusy, useCompileStore } = await import("@/store/compile");
    if (compileIsBusy()) await useCompileStore.getState().stopCompile();
    if (!latest()) return false;
  }
  try {
    await useFilesStore.getState().setShellEscape(allow);
  } catch (error) {
    if (shellEscapeDeclined(error)) return false;
    void logError("update external command access", error);
    toast.errorUnique(
      engineSwitchToastKey(projectId),
      decodeAppError(error)
        ? describeError(error)
        : i18n.t(($) => $.shell.enginePicker.shellEscapeFailed),
    );
    return false;
  }
  if (!latest()) return false;
  if (recompile) void recompileWithPreview();
  return true;
}
