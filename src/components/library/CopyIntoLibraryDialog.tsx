import { useTranslation } from "react-i18next";
import { ProgressDialog } from "@/components/ui/progress-dialog";
import { formatBytes } from "@/lib/format-bytes";
import { formatNumber } from "@/lib/intl";
import { useCopyIntoLibraryStore } from "@/store/copy-into-library";

export function CopyIntoLibraryDialog() {
  const { t } = useTranslation(["library"]);
  const target = useCopyIntoLibraryStore((state) => state.target);
  const status = useCopyIntoLibraryStore((state) => state.status);
  const progress = useCopyIntoLibraryStore((state) => state.progress);
  const error = useCopyIntoLibraryStore((state) => state.error);
  const cancel = useCopyIntoLibraryStore((state) => state.cancel);
  const close = useCopyIntoLibraryStore((state) => state.close);
  if (!target) return null;

  const copying = progress?.phase === "copying";
  const byBytes = copying && progress.bytesTotal > 0;
  const [done, total] = byBytes
    ? [progress.bytesDone, progress.bytesTotal]
    : [progress?.entriesDone ?? 0, progress?.entriesTotal ?? 0];
  const percent = copying && total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null;
  const amount = byBytes ? formatBytes : formatNumber;
  const phaseLabel = copying
    ? t(($) => $.library.folder.copy.copying)
    : t(($) => $.library.folder.copy.counting);

  return (
    <ProgressDialog
      title={t(($) => $.library.folder.copy.title, { name: target.name })}
      description={t(($) => $.library.folder.copy.description)}
      label={phaseLabel}
      amount={copying ? t(($) => $.library.folder.copy.count, { done: amount(done), total: amount(total) }) : null}
      percent={percent}
      error={status === "failed" ? error : null}
      stopping={status === "cancelling"}
      onStop={cancel}
      onClose={close}
    />
  );
}
