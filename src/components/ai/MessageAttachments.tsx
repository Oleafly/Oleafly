import { Suspense, useContext, useState } from "react";
import { lazy } from "@/lib/preloadable";
import { FileCode2, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AttachmentGalleryContext, attachmentKind, galleryImages, useGallery } from "@/components/ai/attachment-gallery";
import type { StoredAttachmentRef } from "@/components/ai/composer/types";
import { useAttachmentUrl } from "@/components/ai/composer/use-attachment-url";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { attachmentRead } from "@/lib/attachments";
import { bytesToBase64 } from "@/lib/base64";
import { formatBytes } from "@/lib/format-bytes";
import { logError } from "@/lib/log";
import { withOccurrenceKeys } from "@/lib/occurrence-keys";
import { pickSavePath } from "@/lib/native-file-dialog";
import { writeBytesFile } from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { AttachmentMeta } from "@/store/chats";
import { useFilesStore } from "@/store/files";

const AttachmentPreviewDialog = lazy(() => import("@/components/ai/composer/AttachmentPreviewDialog"), { warm: true });

function AttachmentGallery({
  images,
  start,
  scope,
  onClose,
}: Readonly<{ images: readonly AttachmentMeta[]; start: number; scope: string | null; onClose: () => void }>) {
  const { index, nav } = useGallery(images.length, start);
  const meta = images[index];
  const ref: StoredAttachmentRef | undefined = meta.sha256 ? { sha256: meta.sha256, mime: meta.mediaType } : undefined;
  const { url } = useAttachmentUrl(scope, ref);
  return <AttachmentPreviewDialog open name={meta.name} url={url} nav={nav} onClose={onClose} />;
}

function ImageChip({
  meta,
  scope,
  siblings,
}: Readonly<{ meta: AttachmentMeta; scope: string | null; siblings: readonly AttachmentMeta[] }>) {
  const { t } = useTranslation(["common", "ai"]);
  const ref: StoredAttachmentRef | undefined = meta.sha256
    ? { sha256: meta.sha256, mime: meta.mediaType }
    : undefined;
  const { url, failed } = useAttachmentUrl(scope, ref);
  const gallery = useContext(AttachmentGalleryContext);
  const images = gallery?.includes(meta) ? gallery : siblings;
  const [openAt, setOpenAt] = useState<number | null>(null);
  const chip = (
    <Button
      type="button"
      variant="outline"
      data-testid="message-attachment"
      data-state={failed ? "missing" : "ready"}
      disabled={!url}
      onClick={() => setOpenAt(Math.max(0, images.indexOf(meta)))}
      aria-label={t(($) => $.ai.attachments.open, { name: meta.name })}
      className={cn(
        "h-auto gap-1.5 bg-background/60 p-0.5 pr-2 text-xs font-normal disabled:pointer-events-auto disabled:cursor-default disabled:opacity-100",
        failed && "opacity-60 disabled:opacity-60",
      )}
    >
      {url ? (
        <img src={url} alt="" className="size-10 rounded object-cover" />
      ) : (
        <span className="size-10 rounded bg-muted" />
      )}
      <span className="max-w-[140px] truncate">{meta.name}</span>
    </Button>
  );
  return (
    <>
      {failed ? <Tooltip label={t(($) => $.ai.attachments.missing, { name: meta.name })}>{chip}</Tooltip> : chip}
      {openAt !== null && url && (
        <Suspense fallback={null}>
          <AttachmentGallery images={images.length > 0 ? images : [meta]} start={openAt} scope={scope} onClose={() => setOpenAt(null)} />
        </Suspense>
      )}
    </>
  );
}

function FileChip({ meta, scope }: Readonly<{ meta: AttachmentMeta; scope: string | null }>) {
  const { t } = useTranslation(["common", "ai"]);
  const [missing, setMissing] = useState(false);
  const pdf = attachmentKind(meta) === "pdf";
  const Icon = pdf ? FileText : FileCode2;
  const detail = [
    meta.size !== undefined ? formatBytes(meta.size) : null,
    pdf && meta.pages ? t(($) => $.ai.attachments.pages, { count: meta.pages }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const save = async () => {
    if (!meta.sha256) return;
    try {
      const destination = await pickSavePath({ defaultPath: meta.name });
      if (!destination) return;
      const bytes = new Uint8Array(await attachmentRead(scope, meta.sha256));
      await writeBytesFile(destination, bytesToBase64(bytes));
      toast.success(t(($) => $.ai.attachments.saved, { name: meta.name }));
    } catch (error) {
      void logError("save attachment copy", error);
      setMissing(true);
      toast.error(t(($) => $.ai.attachments.saveFailed, { name: meta.name }));
    }
  };
  const chip = (
    <Button
      type="button"
      variant="outline"
      data-testid="message-attachment"
      data-state={missing ? "missing" : "ready"}
      onClick={() => void save()}
      aria-label={t(($) => $.ai.attachments.saveCopy, { name: meta.name })}
      className={cn(
        "h-auto gap-1.5 bg-background/60 px-2 py-1 text-xs font-normal",
        missing && "opacity-60",
      )}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 text-left">
        <span className="block max-w-[160px] truncate">{meta.name}</span>
        {detail && <span className="block text-[0.625rem] text-muted-foreground">{detail}</span>}
      </span>
    </Button>
  );
  return missing ? (
    <Tooltip label={t(($) => $.ai.attachments.missing, { name: meta.name })}>{chip}</Tooltip>
  ) : (
    chip
  );
}

export default function MessageAttachments({
  attachments,
}: Readonly<{ attachments: readonly AttachmentMeta[] }>) {
  const scope = useFilesStore((state) => state.projectId);
  const siblings = galleryImages([attachments]);
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {withOccurrenceKeys(attachments, (meta) => meta.sha256 ?? meta.name).map(({ item: meta, key }) =>
        attachmentKind(meta) === "image" ? (
          <ImageChip key={key} meta={meta} scope={scope} siblings={siblings} />
        ) : (
          <FileChip key={key} meta={meta} scope={scope} />
        ),
      )}
    </div>
  );
}
