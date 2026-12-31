import { AlertCircle, Braces, Circle, CircleCheck, Globe, Library, Quote, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ZoteroHit } from "@oleafly/backend-port";
import { isImeEnter } from "@/components/ai/composer/ime";
import { FileTypeIcon, fileTypeIconKind } from "@/components/icons/FileTypeIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { HighlightedCode } from "@/components/ui/code-highlighter";
import { LoadingState } from "@/components/ui/empty";
import { InfoHint, InfoNote } from "@/components/ui/info-hint";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { ModalShell } from "@/components/ui/modal-shell";
import { SearchField } from "@/components/ui/search-field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { useZoteroSearch } from "@/components/zotero/use-zotero-search";
import { ZoteroHintBanner } from "@/components/zotero/ZoteroHintBanner";
import { addCitation, bibtexForHit, resolveCitation, suggestedCiteKey, validCiteKey } from "@/features/citation";
import { citationBibliographyChoices } from "@/features/citation-bibliographies";
import { addZoteroEntry, insertZoteroCitation } from "@/features/zotero-actions";
import { bibliographyFilesByDoi, projectBibliography } from "@/features/zotero-cite";
import { i18n } from "@/i18n";
import {
  preferredBibliography,
  rememberBibliography,
  rememberedBibliography,
} from "@/lib/citation/bibliography-choices";
import type { CitationHit } from "@/lib/citation/types";
import { logError } from "@/lib/log";
import { basename } from "@/lib/path-utils";
import { objectKey } from "@/lib/react-key";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { normalizeDoi } from "@/lib/zotero/bib-text";
import { hitDetail } from "@/lib/zotero/format";
import { zoteroSearchable } from "@/lib/zotero/hint";
import { useCitationStore } from "@/store/citation";
import { useFilesStore } from "@/store/files";
import { useZoteroLibraryStore } from "@/store/zotero-library";

type Source = "lookup" | "zotero" | "bibtex";
type Status = "idle" | "loading" | "hits" | "error";

const EXAMPLES = [
  { id: "doi", label: () => i18n.t(($) => $.shell.addCitation.examples.doi), value: "10.1038/nature14539" },
  { id: "arxiv", label: () => i18n.t(($) => $.shell.addCitation.examples.arxiv), value: "1706.03762" },
  { id: "title", label: () => i18n.t(($) => $.shell.addCitation.examples.title), value: "Attention is all you need" },
];

const ROW = "flex w-full items-center gap-3 border-b px-3 py-2.5 text-left last:border-b-0 focus-visible:bg-focus focus-visible:text-focus-foreground";

export function AddCitationDialog() {
  const open = useCitationStore((state) => state.open);
  return open ? <CitationDialog /> : null;
}

function close(): void {
  useCitationStore.getState().setOpen(false);
}

function added(cite: string): void {
  toast.success(i18n.t(($) => $.shell.addCitation.added, { cite }));
}

function useBibliographies(target: string | null): [readonly string[], string | null, (path: string) => void] {
  const [choices, setChoices] = useState<readonly string[]>(target ? [target] : []);
  const [chosen, setChosen] = useState<string | null>(target);
  useEffect(() => {
    if (target) return;
    let current = true;
    const projectId = useFilesStore.getState().projectId;
    void citationBibliographyChoices()
      .then((found) => {
        if (!current) return;
        setChoices(found);
        setChosen(preferredBibliography(found, projectId ? rememberedBibliography(projectId) : null));
      })
      .catch((error: unknown) => void logError("list citation bibliographies", error));
    return () => {
      current = false;
    };
  }, [target]);
  return [choices, chosen, setChosen];
}

function HitRow({
  hit,
  selected,
  fetching,
  file,
  onPick,
}: Readonly<{ hit: CitationHit; selected: boolean; fetching: boolean; file: string | undefined; onPick: () => void }>) {
  const { t } = useTranslation(["shell"]);
  let mark: ReactNode = <Circle aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />;
  if (selected) mark = fetching ? <Spinner size="sm" /> : <CircleCheck aria-hidden className="size-4 shrink-0 text-primary" />;
  return (
    <button type="button" aria-pressed={selected} onClick={onPick} className={cn(ROW, selected ? "bg-primary/10" : "hover:bg-accent")}>
      {mark}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{hit.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {[hit.authors.slice(0, 3).join(", "), hit.venue, hit.year].filter(Boolean).join(" · ")}
        </span>
      </span>
      {file ? (
        <Badge variant="success" size="sm" className="shrink-0">
          {t(($) => $.shell.addCitation.inFile, { file: basename(file) })}
        </Badge>
      ) : null}
    </button>
  );
}

function AddButtons({
  onlyBib,
  ready,
  adding,
  onAdd,
}: Readonly<{ onlyBib: boolean; ready: boolean; adding: "bib" | "cite" | null; onAdd: (cite: boolean) => Promise<void> }>) {
  const { t } = useTranslation(["shell"]);
  return (
    <>
      <Button
        variant={onlyBib ? "default" : "outline"}
        size="sm"
        data-testid="add-citation-to-bib"
        disabled={!ready}
        onClick={() => void onAdd(false)}
      >
        {adding === "bib" ? <Spinner size="sm" /> : null}
        {t(($) => $.shell.addCitation.addToBib)}
      </Button>
      {onlyBib ? null : (
        <Button size="sm" data-testid="add-citation-and-cite" disabled={!ready} onClick={() => void onAdd(true)}>
          {adding === "cite" ? <Spinner size="sm" /> : <Quote aria-hidden />}
          {t(($) => $.shell.addCitation.addAndCite)}
        </Button>
      )}
    </>
  );
}

function CitationDialog() {
  const { t } = useTranslation(["common", "shell", "researchTools"]);
  const target = useCitationStore((state) => state.target);
  const zoteroStatus = useZoteroLibraryStore((state) => state.status);
  const zoteroReady = zoteroSearchable(zoteroStatus);
  const [source, setSource] = useState<Source>("lookup");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [hits, setHits] = useState<CitationHit[]>([]);
  const [chosen, setChosen] = useState<CitationHit | null>(null);
  const [fetching, setFetching] = useState(false);
  const [found, setFound] = useState("");
  const [pasted, setPasted] = useState("");
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [adding, setAdding] = useState<"bib" | "cite" | null>(null);
  const [bibliographies, bibliography, setBibliography] = useBibliographies(target);
  const keyId = useId();
  const { hits: zoteroHits } = useZoteroSearch(source === "zotero" ? query : "", 8);
  const doiFiles = useMemo(() => bibliographyFilesByDoi(target), [target]);
  const taken = useMemo(() => projectBibliography(target).keys, [target]);
  const entry = source === "bibtex" ? pasted : found;
  const parsed = useMemo(() => entry.trim() !== "" && suggestedCiteKey(entry, taken) !== null, [entry, taken]);
  const ready = parsed && validCiteKey(key) && adding === null;

  const takeEntry = (text: string, keepOwn = false) => {
    setFound(text);
    setKey(suggestedCiteKey(text, taken, keepOwn) ?? "");
  };

  const search = async (raw = query) => {
    const q = raw.trim();
    if (!q) return;
    setError("");
    setChosen(null);
    setFound("");
    setStatus("loading");
    const result = await resolveCitation(q);
    if (result.error) {
      setError(result.error);
      setStatus("error");
      return;
    }
    if (result.bibtex) {
      setHits([]);
      setStatus("idle");
      takeEntry(result.bibtex);
      return;
    }
    const matches = result.hits ?? [];
    setHits(matches);
    if (matches.length > 0) setStatus("hits");
    else {
      setError(t(($) => $.shell.addCitation.noResults));
      setStatus("error");
    }
  };

  const choose = async (hit: CitationHit) => {
    setChosen(hit);
    setFetching(true);
    try {
      takeEntry(await bibtexForHit(hit));
    } finally {
      setFetching(false);
    }
  };

  const pickZotero = async (hit: ZoteroHit) => {
    if (target) {
      const addedKey = await addZoteroEntry(hit, target);
      if (!addedKey) return;
      close();
      added(addedKey);
      return;
    }
    const cite = insertZoteroCitation(hit);
    close();
    if (cite) added(cite);
  };

  const add = async (cite: boolean) => {
    if (!ready) return;
    setAdding(cite ? "cite" : "bib");
    setError("");
    const into = target ?? (bibliographies.length > 1 ? bibliography : null);
    try {
      const result = await addCitation(entry, { ...(into ? { bibliography: into } : {}), key, cite });
      if ("key" in result) {
        const projectId = useFilesStore.getState().projectId;
        if (into && !target && projectId) rememberBibliography(projectId, into);
        close();
        added(result.cite ?? result.key);
      } else {
        setError(result.error);
      }
    } catch (error_) {
      void logError("add citation", error_);
      setError(t(($) => $.researchTools.citationScan.addFailed));
    } finally {
      setAdding(null);
    }
  };

  const sources = [
    { value: "lookup" as const, label: t(($) => $.shell.addCitation.sourceLookup), icon: <Globe aria-hidden className="size-3.5" /> },
    ...(zoteroReady
      ? [{ value: "zotero" as const, label: t(($) => $.shell.addCitation.sourceZotero), icon: <Library aria-hidden className="size-3.5" /> }]
      : []),
    { value: "bibtex" as const, label: t(($) => $.shell.addCitation.sourceBibtex), icon: <Braces aria-hidden className="size-3.5" /> },
  ];

  const renderLookup = () => (
    <>
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <SearchField
            variant="large"
            value={query}
            onChange={setQuery}
            label={t(($) => $.shell.addCitation.sourceLookup)}
            placeholder={t(($) => $.shell.addCitation.placeholder)}
            initialFocus
            className="flex-1"
            onKeyDown={(event) => {
              if (event.key !== "Enter" || isImeEnter(event)) return;
              event.preventDefault();
              void search();
            }}
          />
          <Button className="h-[2.375rem]" disabled={status === "loading" || !query.trim()} onClick={() => void search()}>
            {status === "loading" ? <Spinner size="sm" /> : null}
            {t(($) => $.shell.addCitation.lookUp)}
          </Button>
        </div>
      </div>
      <ZoteroHintBanner onOpenSettings={close} />
      {status === "idle" && !found ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t(($) => $.shell.addCitation.hint)}</p>
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map((example) => (
              <Button
                key={example.id}
                variant="secondary"
                size="xs"
                onClick={() => {
                  setQuery(example.value);
                  void search(example.value);
                }}
              >
                <span className="font-medium">{`${example.label()}:`}</span> {example.value}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {status === "loading" ? (
        <LoadingState size="compact" label={t(($) => $.shell.addCitation.lookingUp, { query: query.trim() })} />
      ) : null}
      {status === "hits" ? (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">{t(($) => $.shell.addCitation.matches, { count: hits.length })}</p>
          <div className="overflow-hidden rounded-lg border">
            {hits.map((hit) => (
              <HitRow
                key={objectKey(hit, "citation")}
                hit={hit}
                selected={hit === chosen}
                fetching={fetching}
                file={hit.doi ? doiFiles.get(normalizeDoi(hit.doi) ?? "") : undefined}
                onPick={() => void choose(hit)}
              />
            ))}
          </div>
        </div>
      ) : null}
    </>
  );

  const renderZotero = () => (
    <div className="space-y-2">
      <SearchField
        variant="large"
        value={query}
        onChange={setQuery}
        label={t(($) => $.shell.addCitation.sourceZotero)}
        placeholder={t(($) => $.shell.addCitation.zoteroPlaceholder)}
        initialFocus
      />
      {zoteroHits.length > 0 ? (
        <div className="overflow-hidden rounded-lg border" data-testid="add-citation-zotero">
          {zoteroHits.map((hit) => (
            <button
              type="button"
              key={`${hit.library}:${hit.itemKey}`}
              onClick={() => void pickZotero(hit)}
              className={cn(ROW, "hover:bg-accent")}
            >
              <Library aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-xs">{hit.citationKey}</span>
                <span className="block truncate text-xs text-muted-foreground">{hitDetail(hit, zoteroStatus)}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );

  const renderEntry = () => {
    const keyValid = validCiteKey(key);
    const into = target ?? bibliography;
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
          <div className="min-w-0 space-y-1">
            <label htmlFor={keyId} className="block text-xs text-muted-foreground">
              {t(($) => $.shell.addCitation.citationKey)}
            </label>
            <Input
              {...LITERAL_INPUT}
              id={keyId}
              value={key}
              onChange={(event) => setKey(event.target.value.trim())}
              aria-invalid={!keyValid}
              autoComplete="off"
              className={cn("h-8 font-mono text-xs", !keyValid && "border-destructive")}
            />
          </div>
          {into ? (
            <div className="space-y-1">
              <span className="block text-xs text-muted-foreground">{t(($) => $.shell.addCitation.bibliography)}</span>
              {!target && bibliographies.length > 1 ? (
                <Select value={into} onValueChange={setBibliography}>
                  <SelectTrigger aria-label={t(($) => $.shell.addCitation.bibliography)} className="h-8 w-52 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {bibliographies.map((path) => (
                      <SelectItem key={path} value={path} className="text-xs">
                        {path}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="flex h-8 max-w-52 items-center gap-1.5 rounded-md border px-2.5 text-xs">
                  <FileTypeIcon kind={fileTypeIconKind(into)} className="size-3.5 shrink-0" />
                  <span className="truncate">{basename(into)}</span>
                </span>
              )}
            </div>
          ) : null}
        </div>
        {!target && bibliographies.length > 1 ? <InfoNote>{t(($) => $.shell.addCitation.bibliographyHint)}</InfoNote> : null}
        {source === "lookup" ? (
          <CodeBlock
            code={found}
            preClassName="max-h-40 whitespace-pre-wrap border-sidebar-border bg-background p-2.5 pr-10 [overflow-wrap:anywhere]"
          >
            <HighlightedCode language="bibtex" source={found} />
          </CodeBlock>
        ) : null}
      </div>
    );
  };

  return (
    <ModalShell
      open
      onClose={close}
      closeLabel={t(($) => $.shell.addCitation.close)}
      width="lg"
      align="top"
      labelledBy="citation-dialog-title"
      className="flex max-h-[82vh] flex-col"
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-5">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5">
            <h2 id="citation-dialog-title" className="text-base font-semibold">
              {t(($) => $.shell.addCitation.title)}
            </h2>
            <InfoHint label={t(($) => $.common.labels.about, { title: t(($) => $.shell.addCitation.title) })}>
              {t(($) => $.shell.addCitation.privacyNote)}
            </InfoHint>
          </div>
          <p className="text-xs text-muted-foreground">{t(($) => $.shell.addCitation.description)}</p>
        </div>
        <TooltipIconButton label={t(($) => $.shell.addCitation.close)} onClick={close}>
          <X className="size-4" />
        </TooltipIconButton>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <div className="flex justify-center">
          <SegmentedControl
            value={source}
            onValueChange={(next) => {
              setSource(next);
              setError("");
            }}
            ariaLabel={t(($) => $.shell.addCitation.sourceLabel)}
            options={sources}
          />
        </div>
        {source === "lookup" ? renderLookup() : null}
        {source === "zotero" ? renderZotero() : null}
        {source === "bibtex" ? (
          <Textarea
            value={pasted}
            onChange={(event) => {
              setPasted(event.target.value);
              setKey(suggestedCiteKey(event.target.value, taken, true) ?? "");
            }}
            placeholder={t(($) => $.shell.addCitation.bibtexPlaceholder)}
            aria-label={t(($) => $.shell.addCitation.sourceBibtex)}
            rows={8}
            {...LITERAL_INPUT}
            data-modal-initial-focus
            className="font-mono text-xs"
          />
        ) : null}
        {source !== "zotero" && parsed ? renderEntry() : null}
        {error ? (
          <InlineAlert icon={AlertCircle} bordered size="sm">
            {error}
          </InlineAlert>
        ) : null}
      </div>

      <div className="flex items-center justify-end gap-2 border-t px-5 py-4">
        <Button variant="ghost" size="sm" onClick={close}>
          {t(($) => $.common.actions.cancel)}
        </Button>
        {source === "zotero" ? null : <AddButtons onlyBib={target !== null} ready={ready} adding={adding} onAdd={add} />}
      </div>
    </ModalShell>
  );
}
