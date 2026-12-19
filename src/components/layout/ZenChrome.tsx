import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Play, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { WindowControls } from "@/components/layout/WindowControls";
import { recompileWithPreview } from "@/lib/compile-preview";
import { mainDocumentMissing } from "@/lib/main-document";
import { useFullscreen } from "@/lib/use-fullscreen";
import { cn } from "@/lib/utils";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { useShortcutKey } from "@/store/shortcuts";
import { toggleZenCompileLog } from "@/lib/zen-mode";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { paneVisibility } from "@/store/pane-layout";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import { useSettingsStore } from "@/store/settings";
import { useZenStore } from "@/store/zen";

const CORNER_REACH_PX = 160;
const PILL =
  "flex h-8 items-center gap-1.5 rounded-full border bg-background/95 px-3 text-xs font-medium text-foreground shadow-sm";

function useTitleStripShown(): boolean {
  const fullscreen = useFullscreen();
  const entering = useZenStore((state) => state.fullscreen === "entering");
  return !fullscreen && !entering;
}

export function ZenTitleStrip() {
  if (!useTitleStripShown()) return null;
  return (
    <div
      data-testid="zen-title-strip"
      data-tauri-drag-region
      className="flex h-7 shrink-0 items-center justify-end bg-background"
    >
      <WindowControls compact />
    </div>
  );
}

function usePointerNearCorner(): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const onMove = (event: PointerEvent | MouseEvent) => {
      setNear(event.clientX >= window.innerWidth - CORNER_REACH_PX && event.clientY <= CORNER_REACH_PX);
    };
    const onLeave = () => setNear(false);
    window.addEventListener("pointermove", onMove);
    document.documentElement.addEventListener("mouseleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("mouseleave", onLeave);
    };
  }, []);
  return near;
}

function useCompileFailed(): boolean {
  return useCompileStore((state) => state.status === "error" || state.status === "unavailable");
}

function CompilingPill() {
  const { t } = useTranslation(["shell"]);
  return (
    <output data-testid="zen-compile-pill" className={cn(PILL, "pointer-events-auto")}>
      <Spinner size="sm" />
      {t(($) => $.shell.zen.compiling)}
    </output>
  );
}

function FailedPill() {
  const { t } = useTranslation(["shell"]);
  const logsOpen = useZenStore((state) => state.logsOpen);
  const logLabel = logsOpen ? t(($) => $.shell.zen.hideLog) : t(($) => $.shell.zen.showLog);
  return (
    <Tooltip label={logLabel} side="bottom">
      <button
        type="button"
        data-testid="zen-compile-pill"
        aria-pressed={logsOpen}
        onClick={toggleZenCompileLog}
        className={cn(
          PILL,
          "pointer-events-auto text-red-600 transition-colors hover:bg-accent dark:text-red-400",
          logsOpen && "bg-accent",
        )}
      >
        <XCircle className="size-3.5" aria-hidden />
        {t(($) => $.shell.zen.compileFailed)}
      </button>
    </Tooltip>
  );
}

export function ZenCompileButton({ placement, revealed = true }: Readonly<{ placement: "corner" | "toolbar"; revealed?: boolean }>) {
  const { t } = useTranslation(["shell"]);
  const [focused, setFocused] = useState(false);
  const status = useCompileStore((state) => state.status);
  const compiling = status === "compiling";
  const engine = useFilesStore((state) => state.engine);
  const engineLoaded = useFilesStore((state) => state.engineLoaded);
  const blocked = useFilesStore(mainDocumentMissing);
  const hasResult = status === "success" || status === "error";
  const label = hasResult ? t(($) => $.shell.compile.recompile) : t(($) => $.shell.compile.compile);
  const visible = placement === "toolbar" || revealed || focused;
  const corner = placement === "corner";
  const recompileKey = useShortcutKey("recompile");
  return (
    <Tooltip
      keys={blocked ? undefined : recompileKey}
      label={
        blocked
          ? t(($) => $.shell.openedFolder.noMain)
          : t(($) => $.shell.compile.runTooltip, {
              action: label,
              engine: engine.label,
            })
      }
      side="bottom"
    >
      <Button
        data-testid="zen-compile-button"
        data-visible={visible}
        variant="ghost"
        size="sm"
        aria-label={label}
        aria-keyshortcuts={ariaKeyShortcuts(recompileKey)}
        disabled={blocked || !engineLoaded || compiling}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void recompileWithPreview()}
        className={cn(
          "pointer-events-auto gap-1.5 bg-primary text-white transition-opacity hover:bg-primary hover:text-white",
          corner ? "h-8 rounded-full px-3 shadow-sm" : "h-7 px-2.5",
          visible ? "opacity-100" : "opacity-0",
        )}
      >
        {compiling ? <Spinner size="sm" /> : null}
        {!compiling && hasResult ? <RefreshCw className="size-3.5" aria-hidden /> : null}
        {!compiling && !hasResult ? <Play className="size-3.5" aria-hidden /> : null}
        <span className="text-xs font-medium">{compiling ? t(($) => $.shell.zen.compiling) : label}</span>
      </Button>
    </Tooltip>
  );
}

function usePdfPaneInWindow(): boolean {
  const projectId = useFilesStore((state) => state.projectId);
  const detached = usePreviewDetachedStore((state) => projectId !== null && state.projectId === projectId);
  const shown = useSettingsStore((state) => paneVisibility(state).pdf);
  return shown && !detached;
}

export function ZenCompileCorner() {
  const near = usePointerNearCorner();
  const compiling = useCompileStore((state) => state.status === "compiling");
  const failed = useCompileFailed();
  const belowTitleStrip = useTitleStripShown();
  if (usePdfPaneInWindow()) return null;
  return (
    <div
      data-testid="zen-compile-corner"
      className={cn(
        "pointer-events-none fixed right-4 z-30 flex items-center gap-2",
        belowTitleStrip ? "top-10" : "top-4",
      )}
    >
      {compiling ? <CompilingPill /> : null}
      {!compiling && failed ? <FailedPill /> : null}
      {compiling ? null : <ZenCompileButton placement="corner" revealed={near} />}
    </div>
  );
}
