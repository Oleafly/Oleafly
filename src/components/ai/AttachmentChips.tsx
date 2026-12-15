import { Suspense, useState, type ReactNode } from "react";
import { ImageIcon, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cutMiddle } from "@/components/ai/composer/composer-input";
import type { AttachmentKind, ComposerAttachment } from "@/components/ai/composer/types";
import { useGallery } from "@/components/ai/attachment-gallery";
import { useAttachmentUrl } from "@/components/ai/composer/use-attachment-url";
import { FileIcon } from "@/components/files/fileIcon";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { formatBytes } from "@/lib/format-bytes";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";

const AttachmentPreviewDialog = lazy(() => import("@/components/ai/composer/AttachmentPreviewDialog"), {
  warm: true,
});

const PDF_PAGE_LIMIT = 100;
const NAME_CHARS = 36;
const NAME_TAIL = 14;
const TILE_FRAME =
  "flex size-full items-center justify-center overflow-hidden rounded-lg border border-border/80 bg-background";

type ChipItem = ComposerAttachment & { kind?: AttachmentKind; sha256?: string; scope?: string | null };

function isImage(item: ChipItem): boolean {
  return item.kind === "image" || item.mime.startsWith("image/");
}

function storedRef(item: ChipItem) {
  return item.status === "ready" && item.sha256 ? { sha256: item.sha256, mime: item.mime } : undefined;
}

function WithError({ item, children }: Readonly<{ item: ChipItem; children: ReactNode }>) {
  if (item.status !== "error" || !item.error) return children;
  return (
    <Tooltip label={item.error} wide>
      {children}
    </Tooltip>
  );
}

function RemoveButton({ item, onRemove, className }: Readonly<{ item: ChipItem; onRemove: (id: string) => void; className: string }>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <Button
      danger
      type="button"
      variant="ghost"
      size="icon"
      onClick={() => onRemove(item.id)}
      aria-label={t(($) => $.ai.attachments.remove, { name: item.name })}
      className={cn("size-6", className)}
    >
      <X />
    </Button>
  );
}

function TileGallery({
  items,
  start,
  onClose,
}: Readonly<{ items: readonly ChipItem[]; start: number; onClose: () => void }>) {
  const { index, nav } = useGallery(items.length, start);
  const item = items[index];
  const { url } = useAttachmentUrl(item.scope ?? null, storedRef(item));
  return (
    <Suspense fallback={null}>
      <AttachmentPreviewDialog open name={item.name} url={url ?? item.thumbnailUrl ?? null} nav={nav} onClose={onClose} />
    </Suspense>
  );
}

function ImageTile({
  item,
  onRemove,
  onOpen,
}: Readonly<{ item: ChipItem; onRemove?: (id: string) => void; onOpen: () => void }>) {
  const { t } = useTranslation(["common", "ai"]);
  const stored = useAttachmentUrl(item.scope ?? null, item.thumbnailUrl ? undefined : storedRef(item));
  const thumbnail = item.status === "ready" ? (item.thumbnailUrl ?? stored.url) : null;
  return (
    <WithError item={item}>
      <div
        data-testid="composer-attachment"
        data-status={item.status}
        aria-busy={item.status === "processing" || undefined}
        className="relative size-16 shrink-0"
      >
        {item.status === "processing" ? (
          <span className={TILE_FRAME}>
            <Spinner size="sm" />
            <span className="sr-only">{t(($) => $.ai.attachments.processing, { name: item.name })}</span>
          </span>
        ) : (
          <button
            type="button"
            disabled={!thumbnail}
            onClick={onOpen}
            aria-label={t(($) => $.ai.attachments.preview, { name: item.name })}
            className={cn(
              TILE_FRAME,
              "cursor-zoom-in transition-colors focus-visible:border-focus disabled:cursor-default",
              item.status === "error" && "border-destructive/50 text-destructive",
            )}
          >
            {thumbnail ? (
              <img src={thumbnail} alt="" className="size-full object-cover" />
            ) : (
              <ImageIcon className="size-4 text-muted-foreground" />
            )}
          </button>
        )}
        {onRemove && (
          <RemoveButton
            item={item}
            onRemove={onRemove}
            className="absolute right-1 top-1 rounded-md border border-white/20 bg-black/65 text-white hover:bg-black/80 hover:text-white [&_svg]:size-3.5"
          />
        )}
      </div>
    </WithError>
  );
}

function FileRow({ item, onRemove }: Readonly<{ item: ChipItem; onRemove?: (id: string) => void }>) {
  const { t } = useTranslation(["common", "ai"]);
  const processing = item.status === "processing";
  const pages = item.mime === "application/pdf" ? (item.pages ?? 0) : 0;
  const name = cutMiddle(item.name, NAME_CHARS, NAME_TAIL);
  const meta = [
    processing ? null : formatBytes(item.size),
    pages ? t(($) => $.ai.attachments.pages, { count: pages }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const limited = pages > PDF_PAGE_LIMIT;
  return (
    <WithError item={item}>
      <div
        data-testid="composer-attachment"
        data-status={item.status}
        aria-busy={processing || undefined}
        className={cn("flex min-w-0 items-center gap-2 text-xs", item.status === "error" && "text-destructive")}
      >
        {processing ? <Spinner size="sm" /> : <FileIcon name={item.name} className="size-4 shrink-0" />}
        <span className="min-w-0">
          <span className="block truncate">
            {processing ? t(($) => $.ai.attachments.processing, { name }) : name}
          </span>
          {limited && (
            <span className="block text-[0.625rem] text-muted-foreground">
              {t(($) => $.ai.attachments.pagesLimited, { limit: PDF_PAGE_LIMIT, count: pages })}
            </span>
          )}
        </span>
        {meta && <span className="shrink-0 text-[0.625rem] text-muted-foreground">{meta}</span>}
        {onRemove && <RemoveButton item={item} onRemove={onRemove} className="ml-auto text-muted-foreground [&_svg]:size-3" />}
      </div>
    </WithError>
  );
}

export function AttachmentChips({
  items,
  onRemove,
}: Readonly<{
  items: readonly ChipItem[];
  onRemove?: (id: string) => void;
}>) {
  const [openAt, setOpenAt] = useState<number | null>(null);
  if (items.length === 0) return null;
  const images = items.filter(isImage);
  const files = items.filter((item) => !isImage(item));
  return (
    <>
      {images.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {images.map((item, index) => (
            <ImageTile key={item.id} item={item} onRemove={onRemove} onOpen={() => setOpenAt(index)} />
          ))}
        </div>
      )}
      {openAt !== null && images.length > 0 ? (
        <TileGallery items={images} start={Math.min(openAt, images.length - 1)} onClose={() => setOpenAt(null)} />
      ) : null}
      {files.length > 0 && (
        <div className="mb-2 flex flex-col gap-1">
          {files.map((item) => (
            <FileRow key={item.id} item={item} onRemove={onRemove} />
          ))}
        </div>
      )}
    </>
  );
}
