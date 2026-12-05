import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { logError } from "@/lib/log";
import { type ForwardedFile, windowClaimProject, windowOpenFile, windowSettleProject } from "@/lib/tauri-windows";

const TITLE = "Oleafly";

export async function claimProjectWindow(projectId: string): Promise<boolean> {
  if (!isTauri()) return true;
  try {
    return (await windowClaimProject(projectId)).granted;
  } catch (error) {
    void logError("check which window shows the project", error);
    return true;
  }
}

export function settleProjectWindow(projectId: string | null): void {
  if (!isTauri()) return;
  void windowSettleProject(projectId).catch((error: unknown) =>
    logError("tell Oleafly which project this window shows", error),
  );
}

export function windowTitle(projectName: string): string {
  const name = projectName.trim();
  return name ? `${name} - ${TITLE}` : TITLE;
}

export function showProjectInTitle(projectName: string): void {
  if (!isTauri()) return;
  const report = (error: unknown) => void logError("name the window after its project", error);
  try {
    void getCurrentWindow().setTitle(windowTitle(projectName)).catch(report);
  } catch (error) {
    report(error);
  }
}

export async function openFileInOwnerWindow(projectId: string, path: string, line: number): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    return await windowOpenFile(projectId, path, line);
  } catch (error) {
    void logError("open the file in the window that shows its project", error);
    return false;
  }
}

export async function openForwardedFile(
  request: ForwardedFile,
  shown: () => string | null,
  open: (path: string) => Promise<unknown>,
  goTo: (line: number) => void,
): Promise<void> {
  if (shown() !== request.projectId) return;
  await open(request.path);
  if (request.line > 0) goTo(request.line);
}
