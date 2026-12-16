import { Suspense, useState } from "react";
import { Check, Code2, Copy, FolderDown, Image as ImageIcon, Maximize2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { i18n } from "@/i18n";
import type { ToolEntry } from "@/store/chats";
import { TikzSourceView } from "@/components/ai/TikzSourceView";
import { useAttachmentUrl } from "@/components/ai/composer/use-attachment-url";
import { Button } from "@/components/ui/button";
import { SlidingHighlight } from "@/components/ui/sliding-highlight";
import { TAB_HIGHLIGHT, tabsListVariants } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { useCopyStatus } from "@/components/ui/use-copy-status";
import { attachmentRead } from "@/lib/attachments";
import { bytesToBase64 } from "@/lib/base64";
import { logError } from "@/lib/log";
import { lazy } from "@/lib/preloadable";
import { writeProjectBytes } from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";

const AttachmentPreviewDialog = lazy(() => import("@/components/ai/composer/AttachmentPreviewDialog"));

const PAGE_RENDERS = /(?:^|__)(?:compile|verify_pdf_pages)$/u;

export function isPageRender(tc: Pick<ToolEntry, "name">): boolean {
  return PAGE_RENDERS.test(tc.name);
}

export function lastFinishedPicture(tools: readonly ToolEntry[]): ToolEntry[] {
  for (let i = tools.length - 1; i >= 0; i--) {
    const tool = tools[i];
    if ((tool.image || tool.imageRef) && tool.status === "done") return [tool];
  }
  return [];
}

export function freeFigurePath(
  existing: readonly string[],
  extension: string,
  base = "figure",
): string {
  const taken = new Set(existing.map((path) => path.toLowerCase()));
  const first = `figures/${base}.${extension}`;
  if (!taken.has(first.toLowerCase())) return first;
  for (let n = 2; n < 10_000; n++) {
    const candidate = `figures/${base}-${n}.${extension}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `figures/${base}-${Date.now()}.${extension}`;
}

async function saveToolPicture(tc: ToolEntry): Promise<string | null> {
  const files = useFilesStore.getState();
  const projectId = files.projectId;
  if (!projectId) return null;
  const existing = files.tree.map((entry) => entry.path);
  if (tc.code) {
    const path = freeFigurePath(existing, "tex");
    await files.writeProjectFile(
      projectId,
      path,
      tc.code.endsWith("\n") ? tc.code : `${tc.code}\n`,
    );
    return path;
  }
  if (tc.image || tc.imageRef) {
    const path = freeFigurePath(existing, "png");
    const base64 = tc.image
      ? (tc.image.split(",")[1] ?? "")
      : bytesToBase64(new Uint8Array(await attachmentRead(projectId, tc.imageRef?.sha256 ?? "")));
    await writeProjectBytes(projectId, path, base64);
    await files.refreshTree().catch((error: unknown) => logError("refresh tree after figure save", error));
    return path;
  }
  return null;
}

export function ToolPicture({ tc }: Readonly<{ tc: ToolEntry }>) {
  const { t } = useTranslation(["common", "ai"]);
  const [view, setView] = useState<"image" | "code">("image");
  const [enlarged, setEnlarged] = useState(false);
  const { copied, copy } = useCopyStatus();
  const [saving, setSaving] = useState(false);
  const projectId = useFilesStore((state) => state.projectId);
  const stored = useAttachmentUrl(projectId, tc.image ? undefined : tc.imageRef);
  const imageUrl = tc.image ?? stored.url ?? undefined;
  const hasCode = Boolean(tc.code);
  const saveable = !isPageRender(tc);
  const label =
    tc.name === "preview_figure"
      ? t(($) => $.ai.toolPicture.figurePreviewAlt)
      : t(($) => $.ai.toolPicture.toolImageAlt);
  const copyCode = async () => {
    if (tc.code) await copy(tc.code);
  };
  const saveToProject = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const path = await saveToolPicture(tc);
      if (path) toast.success(i18n.t(($) => $.ai.toolPicture.saved, { path }));
      else toast.error(i18n.t(($) => $.ai.toolPicture.saveNeedsProject));
    } catch (error) {
      void logError("save figure to project", error);
      toast.error(i18n.t(($) => $.ai.toolPicture.saveFailed));
    } finally {
      setSaving(false);
    }
  };
  const pill = (active: boolean) =>
    cn(
      "flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors",
      active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
    );
  const iconButton =
    "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-60";
  const enlarge = t(($) => $.ai.toolPicture.enlarge);
  return (
    <div data-testid="tool-picture-body" className="bg-background">
      {hasCode ? (
        <div className="grid grid-cols-[1fr_auto_1fr] items-center border-b px-2 py-1">
          <span />
          <div className={cn(tabsListVariants({ size: "sm" }), "h-7 text-[0.6875rem] font-medium")}>
            <SlidingHighlight column className={TAB_HIGHLIGHT} />
            <button
              type="button"
              data-testid="tool-picture-view-image"
              aria-label={t(($) => $.ai.toolPicture.showFigure)}
              aria-pressed={view === "image"}
              onClick={() => setView("image")}
              className={pill(view === "image")}
            >
              <ImageIcon className="size-3.5" />
              {t(($) => $.ai.toolPicture.figureTab)}
            </button>
            <button
              type="button"
              data-testid="tool-picture-view-code"
              aria-label={t(($) => $.ai.toolPicture.showTikz)}
              aria-pressed={view === "code"}
              onClick={() => setView("code")}
              className={pill(view === "code")}
            >
              <Code2 className="size-3.5" />
              {t(($) => $.ai.toolPicture.tikzTab)}
            </button>
          </div>
          <div className="flex items-center justify-end gap-0.5">
            <Tooltip label={copied ? t(($) => $.common.actions.copied) : t(($) => $.ai.toolPicture.copyCode)}>
              <button
                type="button"
                data-testid="tool-picture-copy"
                aria-label={t(($) => $.ai.toolPicture.copyCode)}
                onClick={() => void copyCode()}
                className={iconButton}
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              </button>
            </Tooltip>
          </div>
        </div>
      ) : null}
      {view === "image" || !hasCode ? (
        <div className="group/picture relative w-fit max-w-full p-1.5">
          <button
            type="button"
            data-testid="tool-picture-enlarge-image"
            aria-label={`${enlarge}: ${label}`}
            disabled={!imageUrl}
            onClick={() => setEnlarged(true)}
            className="block cursor-zoom-in rounded"
          >
            <img
              src={imageUrl}
              alt={label}
              data-testid="tool-image"
              className="max-h-24 w-auto max-w-full rounded object-contain"
            />
          </button>
          <div className="pointer-events-none absolute right-2.5 top-2.5 flex gap-1 opacity-0 transition-opacity group-focus-within/picture:pointer-events-auto group-focus-within/picture:opacity-100 group-hover/picture:pointer-events-auto group-hover/picture:opacity-100">
            <Tooltip label={enlarge}>
              <Button
                type="button"
                size="icon-compact"
                variant="secondary"
                aria-label={enlarge}
                data-testid="tool-picture-enlarge"
                disabled={!imageUrl}
                onClick={() => setEnlarged(true)}
              >
                <Maximize2 aria-hidden />
              </Button>
            </Tooltip>
            {saveable ? (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                data-testid="tool-picture-save"
                disabled={saving}
                onClick={() => void saveToProject()}
              >
                <FolderDown aria-hidden />
                {saving ? t(($) => $.ai.toolPicture.saving) : t(($) => $.ai.toolPicture.saveToProject)}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <TikzSourceView source={tc.code ?? ""} />
      )}
      {enlarged && imageUrl ? (
        <Suspense fallback={null}>
          <AttachmentPreviewDialog open name={label} url={imageUrl} onClose={() => setEnlarged(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}
