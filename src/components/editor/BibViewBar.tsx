import { Plus, Sparkles, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CleanLibraryDialog } from "@/components/layout/CleanLibraryDialog";
import { ImportReferenceLibraryDialog } from "@/components/layout/ImportReferenceLibraryDialog";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { formatNumber } from "@/lib/intl";
import { cn } from "@/lib/utils";
import { bibViewKey, registerBibSearch, useBibViewStore } from "@/store/bib-view";
import { useCitationStore } from "@/store/citation";
import { useFilesStore } from "@/store/files";
import { matchesBibRow, useBibContent, useBibRows } from "./bib-entries";

const LABEL = "@max-[46rem]:sr-only";
const SQUARE = "@max-[46rem]:w-7 @max-[46rem]:px-0";

export default function BibViewBar({ path }: Readonly<{ path: string }>) {
  const { t } = useTranslation(["editor", "shell"]);
  const projectId = useFilesStore((state) => state.projectId);
  const viewKey = bibViewKey(projectId, path);
  const search = useBibViewStore((state) => state.searches[viewKey] ?? "");
  const setSearch = useBibViewStore((state) => state.setSearch);
  const rows = useBibRows(useBibContent(path));
  const field = useRef<HTMLInputElement>(null);
  const [cleanOpen, setCleanOpen] = useState(false);
  useEffect(() => {
    registerBibSearch(viewKey, field.current);
    return () => registerBibSearch(viewKey, null);
  }, [viewKey]);
  const [importOpen, setImportOpen] = useState(false);
  const query = search.trim().toLowerCase();
  const shown = query ? rows.filter((row) => matchesBibRow(row, query)).length : rows.length;
  const count =
    shown === rows.length
      ? t(($) => $.editor.bibList.count, { count: rows.length })
      : t(($) => $.editor.bibList.matchCount, {
          count: rows.length,
          shown: formatNumber(shown),
          total: formatNumber(rows.length),
        });
  return (
    <>
      <div className="flex min-w-0 items-center justify-center gap-2">
        <SearchField
          value={search}
          onChange={(value) => setSearch(viewKey, value)}
          label={t(($) => $.editor.bibList.search)}
          placeholder={t(($) => $.editor.bibList.search)}
          clearLabel={t(($) => $.editor.bibList.clearSearch)}
          clearOnEscape
          inputRef={field}
          className="w-72 min-w-0 shrink"
        />
        <output className="shrink-0 text-xs tabular-nums text-muted-foreground @max-[38rem]:hidden">{count}</output>
      </div>
      <div className="flex min-w-0 items-center justify-end gap-1">
        <Button variant="ghost" size="compact" className={cn("text-muted-foreground", SQUARE)} onClick={() => setCleanOpen(true)}>
          <Sparkles aria-hidden />
          <span className={LABEL}>{t(($) => $.editor.bibList.cleanUp)}</span>
        </Button>
        <Button variant="ghost" size="compact" className={cn("text-muted-foreground", SQUARE)} onClick={() => setImportOpen(true)}>
          <Upload aria-hidden />
          <span className={LABEL}>{t(($) => $.editor.bibList.import)}</span>
        </Button>
        <Button size="compact" className={SQUARE} data-testid="bib-add-citation" onClick={() => useCitationStore.getState().openFor(path)}>
          <Plus aria-hidden />
          <span className={LABEL}>{t(($) => $.shell.addCitation.title)}</span>
        </Button>
      </div>
      <CleanLibraryDialog open={cleanOpen} onClose={() => setCleanOpen(false)} />
      <ImportReferenceLibraryDialog open={importOpen} onOpenChange={setImportOpen} />
    </>
  );
}
