import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BadgeCheck, BookMarked, Quote, X } from "lucide-react";
import type { EffortLevel } from "@oleafly/ai-core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { addCitation } from "@/features/citation";
import { insertCitationKeys } from "@/features/cite-insert";
import type { ProviderOverride } from "@/lib/agent-backend";
import { referenceQuery } from "@/lib/ai-inline";
import {
  bibtexForLiteratureRecord,
  DEFAULT_LITERATURE_SOURCES,
  LITERATURE_SOURCES,
  type LiteratureRecord,
  searchLiterature,
} from "@/lib/literature-search";
import { logError } from "@/lib/log";
import { cn, FROSTED } from "@/lib/utils";
import { useIndexStore } from "@/store/project-index";

const SHOWN = 6;
const PRESELECTED = 2;
const FALLBACK_WORDS = 8;
const FILLER = new Set([
  "also", "been", "does", "each", "from", "have", "into", "more", "most", "only", "over", "same", "some",
  "such", "than", "that", "their", "them", "then", "there", "these", "they", "this", "very", "were", "what",
  "when", "which", "while", "with", "would",
]);

type Search =
  | { readonly stage: "terms" }
  | { readonly stage: "searching"; readonly query: string }
  | { readonly stage: "done"; readonly query: string; readonly results: readonly LiteratureRecord[] }
  | { readonly stage: "error"; readonly message: string };

const CITING = /\\(?:[A-Za-z]*cite[A-Za-z]*|[A-Za-z]*ref|label)\*?(?:\[[^\]]*\])*\{[^}]*\}/gu;

function fallbackQuery(selection: string): string {
  return selection
    .replaceAll(CITING, " ")
    .replaceAll(/\\[A-Za-z]+\*?/gu, " ")
    .replaceAll(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/u)
    .filter((word) => word.length > 3 && !FILLER.has(word.toLowerCase()))
    .slice(0, FALLBACK_WORDS)
    .join(" ");
}

function bibliographyWith(doi: string | null, texts: Readonly<Record<string, string>>): string | null {
  if (!doi) return null;
  const wanted = doi.toLowerCase();
  for (const [path, text] of Object.entries(texts)) {
    if (/\.(bib|ya?ml)$/iu.test(path) && text.toLowerCase().includes(wanted)) return path.split("/").pop() ?? path;
  }
  return null;
}

function citeAt(doc: string, to: number): number {
  return /[.,;:!?]/u.test(doc.charAt(to - 1)) ? to - 1 : to;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sourceName(record: LiteratureRecord): string | null {
  const first = record.sources[0];
  return LITERATURE_SOURCES.find((source) => source.id === first)?.shortLabel ?? null;
}

function meta(record: LiteratureRecord): string {
  const authors = record.authors.length > 3 ? `${record.authors.slice(0, 3).join(", ")} et al.` : record.authors.join(", ");
  return [authors, record.year, record.venue].filter(Boolean).join(" · ");
}

export function InlineReferences({
  selection,
  doc,
  to,
  model,
  effort,
  onClose,
  onInserted,
}: Readonly<{
  selection: string;
  doc: () => string;
  to: number;
  model: ProviderOverride | undefined;
  effort: EffortLevel | undefined;
  onClose: () => void;
  onInserted: () => void;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const texts = useIndexStore((state) => state.texts);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useState<Search>({ stage: "terms" });
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [inserting, setInserting] = useState(false);
  const [insertError, setInsertError] = useState<string | null>(null);
  const providerId = model?.provider_id;
  const modelId = model?.model_id;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const run = async () => {
      setSearch({ stage: "terms" });
      let query = "";
      try {
        const override = providerId && modelId ? { provider_id: providerId, model_id: modelId } : undefined;
        query = await referenceQuery({ selection, model: override, effort, signal });
      } catch (error) {
        if (signal.aborted) return;
        void logError("ai", error);
      }
      if (signal.aborted) return;
      query ||= fallbackQuery(selection);
      setSearch({ stage: "searching", query });
      const response = await searchLiterature({
        query,
        sources: DEFAULT_LITERATURE_SOURCES,
        limit: 5,
        ignoreCache: round > 0,
      });
      if (signal.aborted) return;
      const results = response.results.slice(0, SHOWN);
      const fresh = results.filter((record) => !bibliographyWith(record.doi, useIndexStore.getState().texts));
      setPicked(new Set(fresh.slice(0, PRESELECTED).map((record) => record.id)));
      setSearch({ stage: "done", query, results });
    };
    run().catch((error: unknown) => {
      if (signal.aborted) return;
      void logError("literature search", error);
      setSearch({ stage: "error", message: errorMessage(error) });
    });
    return () => controller.abort();
  }, [effort, modelId, providerId, round, selection]);

  const results = search.stage === "done" ? search.results : [];
  const chosen = results.filter((record) => picked.has(record.id));

  const insert = async () => {
    setInserting(true);
    setInsertError(null);
    try {
      const keys = await chosen.reduce<Promise<string[]>>(async (earlier, record) => {
        const done = await earlier;
        const added = await addCitation(bibtexForLiteratureRecord(record), { cite: false });
        if ("error" in added) throw new Error(added.error);
        return [...done, added.key];
      }, Promise.resolve([]));
      insertCitationKeys(keys, citeAt(doc(), to));
      onInserted();
    } catch (error) {
      void logError("insert citations", error);
      setInsertError(errorMessage(error));
    } finally {
      setInserting(false);
    }
  };

  const toggle = (id: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const status = () => {
    if (search.stage === "terms") return <span className="ai-shimmer">{t(($) => $.editor.inlineAi.references.choosingTerms)}</span>;
    if (search.stage === "searching") {
      return <span className="ai-shimmer">{t(($) => $.editor.inlineAi.references.searching, { query: search.query })}</span>;
    }
    if (insertError) return <span className="text-destructive">{insertError}</span>;
    if (search.stage === "error") {
      return <span className="text-destructive">{t(($) => $.editor.inlineAi.references.failed, { message: search.message })}</span>;
    }
    if (search.results.length === 0) return t(($) => $.editor.inlineAi.references.none, { query: search.query });
    return t(($) => $.editor.inlineAi.references.found, { count: search.results.length, query: search.query });
  };

  return (
    <div
      data-testid="inline-ai-references"
      className={cn("rounded-composer border text-popover-foreground shadow-xs dark:shadow-none", FROSTED)}
    >
      <div className="flex min-h-10 items-center gap-2 border-b py-1.5 pl-4 pr-2 text-xs">
        <BookMarked aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium">{t(($) => $.editor.inlineAi.actions.references)}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground" aria-live="polite">
          {status()}
        </span>
        <TooltipIconButton label={t(($) => $.common.actions.close)} keys="Escape" size="icon-compact" tone="muted" onClick={onClose}>
          <X />
        </TooltipIconButton>
      </div>
      {results.length > 0 ? (
        <ul className="divide-y">
          {results.map((record) => {
            const have = bibliographyWith(record.doi, texts);
            const source = sourceName(record);
            return (
              <li key={record.id} className="flex items-start gap-3 px-4 py-2.5 hover:bg-primary/10">
                <Checkbox
                  id={`inline-reference-${record.id}`}
                  checked={picked.has(record.id)}
                  onCheckedChange={(on) => toggle(record.id, on === true)}
                  className="mt-0.5"
                />
                <label htmlFor={`inline-reference-${record.id}`} className="min-w-0 flex-1 cursor-pointer">
                  <span className="block truncate text-sm font-medium">{record.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {meta(record)}
                    {record.doi ? <span className="font-mono">{` · doi:${record.doi}`}</span> : null}
                  </span>
                </label>
                <span className="flex shrink-0 items-center gap-1.5">
                  {have ? <Badge variant="secondary">{t(($) => $.editor.inlineAi.references.inBibliography, { file: have })}</Badge> : null}
                  {source ? (
                    <Badge variant="success" className="gap-1">
                      <BadgeCheck aria-hidden className="size-3" />
                      {source}
                    </Badge>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {search.stage === "done" || search.stage === "error" ? (
        <div className="flex items-center justify-end gap-2 border-t px-4 py-2.5">
          <Button size="compact" variant="secondary" onClick={() => setRound((value) => value + 1)}>
            {t(($) => $.editor.inlineAi.references.searchAgain)}
          </Button>
          {results.length > 0 ? (
            <Button size="compact" disabled={chosen.length === 0 || inserting} onClick={() => void insert()}>
              <Quote aria-hidden />
              {t(($) => $.editor.inlineAi.references.insert, { count: chosen.length })}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
