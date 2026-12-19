import { BookOpen, FileText, Globe, GraduationCap, Newspaper, Presentation, Quote } from "lucide-react";
import { type ComponentType, useDeferredValue, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { renderLatexOutlineTitle } from "@oleafly/latex";
import { Badge } from "@/components/ui/badge";
import { Tooltip } from "@/components/ui/tooltip";
import { i18n } from "@/i18n";
import { andSeparator, commaSeparator, splitFirstVonLast, splitTopLevel } from "@/lib/citation/bibtex-names";
import { formatList, formatNumber } from "@/lib/intl";
import { parseBib } from "@/lib/latex-tools";
import { citationsByKey } from "@/lib/project-intelligence/selectors";
import type { ProjectIntelligenceSnapshot, ProjectUse } from "@/lib/project-intelligence/types";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";

export interface BibRow {
  readonly key: string;
  readonly type: string;
  readonly title: string;
  readonly authors: string;
  readonly year: string;
  readonly venue: string;
  readonly from: number;
}

const NOT_REFERENCES = new Set(["string", "preamble", "comment"]);
const ENTRY_HEAD = /@\s*([A-Za-z]+)\s*[{(]\s*([^,\s{}()]+)\s*,/gu;

function plain(value: string | undefined): string {
  return value ? renderLatexOutlineTitle(value).replaceAll(/\s+/gu, " ").trim() : "";
}

function surname(name: string): string {
  const parts = splitTopLevel(name, commaSeparator).filter(Boolean);
  if (parts.length > 1) return parts[0];
  return splitFirstVonLast(parts[0] ?? "").family;
}

export function authorLine(field: string | undefined): string {
  const names = splitTopLevel(field ?? "", andSeparator).filter(Boolean);
  const others = names.length > 1 && names.at(-1)?.toLowerCase() === "others";
  const surnames = (others ? names.slice(0, -1) : names).map((name) => plain(surname(name))).filter(Boolean);
  if (surnames.length === 0) return "";
  if (others || surnames.length > 2) return i18n.t(($) => $.editor.bibList.etAl, { author: surnames[0] });
  return formatList(surnames);
}

function entryOffsets(text: string): Map<string, number[]> {
  const offsets = new Map<string, number[]>();
  for (const match of text.matchAll(ENTRY_HEAD)) {
    const known = offsets.get(match[2]);
    if (known) known.push(match.index);
    else offsets.set(match[2], [match.index]);
  }
  return offsets;
}

export function bibRows(text: string): BibRow[] {
  const offsets = entryOffsets(text);
  return parseBib(text)
    .entries.filter((entry) => !NOT_REFERENCES.has(entry.type.toLowerCase()))
    .map(({ key, type, fields }) => ({
      key,
      type: type.toLowerCase(),
      title: plain(fields.title),
      authors: authorLine(fields.author ?? fields.editor),
      year: plain(fields.year ?? fields.date?.slice(0, 4)),
      venue: plain(fields.journal ?? fields.booktitle ?? fields.publisher ?? fields.school ?? fields.howpublished),
      from: offsets.get(key)?.shift() ?? 0,
    }));
}

let lastText: string | null = null;
let lastRows: BibRow[] = [];

function cachedRows(text: string): BibRow[] {
  if (text !== lastText) {
    lastText = text;
    lastRows = bibRows(text);
  }
  return lastRows;
}

export function useBibContent(path: string): string {
  return useDeferredValue(useFilesStore((state) => state.files[path]?.content ?? ""));
}

export function useBibRows(content: string): BibRow[] {
  return useMemo(() => cachedRows(content), [content]);
}

export function matchesBibRow(row: BibRow, query: string): boolean {
  if (!query) return true;
  return [row.key, row.title, row.authors, row.year, row.venue].some((part) => part.toLowerCase().includes(query));
}

export function useProjectSnapshot(): ProjectIntelligenceSnapshot | null {
  const projectId = useFilesStore((state) => state.projectId);
  const snapshot = useIndexStore((state) => state.intelligenceState.data);
  return projectId && snapshot?.identity.projectId === projectId ? snapshot : null;
}

export function useCitations(snapshot: ProjectIntelligenceSnapshot | null): ReadonlyMap<string, readonly ProjectUse[]> | null {
  return useMemo(() => (snapshot ? citationsByKey(snapshot) : null), [snapshot]);
}

const TYPE_ICONS: Readonly<Record<string, ComponentType<{ className?: string; "aria-hidden"?: boolean }>>> = {
  article: Newspaper,
  book: BookOpen,
  inbook: BookOpen,
  incollection: BookOpen,
  inproceedings: Presentation,
  conference: Presentation,
  phdthesis: GraduationCap,
  mastersthesis: GraduationCap,
  thesis: GraduationCap,
  online: Globe,
  misc: Globe,
};

export function BibTypeTile({ type }: Readonly<{ type: string }>) {
  const Icon = TYPE_ICONS[type] ?? FileText;
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <Icon aria-hidden className="size-4" />
    </span>
  );
}

export function CiteCount({ count }: Readonly<{ count: number }>) {
  const { t } = useTranslation(["editor"]);
  if (count === 0) {
    return (
      <Badge variant="warning" size="sm" className="shrink-0">
        {t(($) => $.editor.bibList.notCited)}
      </Badge>
    );
  }
  return (
    <Tooltip label={t(($) => $.editor.bibList.cited, { count })} className="shrink-0">
      <Badge variant="countTint" size="sm" className="gap-1 tabular-nums">
        <Quote aria-hidden className="size-2.5" />
        {formatNumber(count)}
      </Badge>
    </Tooltip>
  );
}
