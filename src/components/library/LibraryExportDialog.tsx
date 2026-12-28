import { useTranslation } from "react-i18next";
import { ProgressDialog } from "@/components/ui/progress-dialog";
import { formatNumber } from "@/lib/intl";
import { useLibraryExportStore } from "@/store/library-export";

export function LibraryExportDialog() {
  const { t } = useTranslation(["library"]);
  const { name, progress, stopping, error, stop, close } = useLibraryExportStore();
  if (!progress && error === null) return null;
  const { done, total } = progress ?? { done: 0, total: 0 };
  return (
    <ProgressDialog
      title={t(($) => $.library.organize.export.title, { name })}
      description={t(($) => $.library.organize.export.description)}
      label={t(($) => $.library.organize.export.counting)}
      amount={t(($) => $.library.organize.export.progress, { done: formatNumber(done), total: formatNumber(total) })}
      percent={total > 0 ? Math.round((done / total) * 100) : null}
      error={error}
      stopping={stopping}
      onStop={stop}
      onClose={close}
    />
  );
}
