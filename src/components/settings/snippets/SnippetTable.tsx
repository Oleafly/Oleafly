import { EmptyArt } from "@/components/ui/empty-art";
import { memo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Plus } from "lucide-react";
import { EXPANDS, type Expand, SNIPPET_LANGUAGES, type SnippetLanguage, type SnippetRecord } from "@oleafly/snippets";
import { Badge } from "@/components/ui/badge";
import { LanguageTag } from "@/components/ui/language-tag";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SearchField } from "@/components/ui/search-field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableSpacerRow } from "@/components/ui/table";
import { Tooltip } from "@/components/ui/tooltip";
import { ROW_WINDOW_ITEM, useRowWindow } from "@/hooks/use-row-window";
import { expandLabel, languageLabel, placeLabel, shownLanguages, snippetName } from "@/features/snippets/records";
import { keyText } from "@/lib/keyboard";

export type SnippetStatus = "modified" | "off" | null;

export interface SnippetRow {
  record: SnippetRecord;
  status: SnippetStatus;
  inactive: boolean;
}

export interface SnippetFilters {
  query: string;
  language: SnippetLanguage | null;
  expand: Expand | null;
}

const ANY = "any";
const UNMEASURED_ROWS = 16;
const COLUMNS = 5;
/** "LaTeX" and "Typst" fit beside each other in their column. */
const LANGUAGE_LETTERS = 10;

function FilterMenu<Value extends string>({
  label,
  anyLabel,
  value,
  options,
  optionLabel,
  onChange,
  anyInTrigger = false,
}: Readonly<{
  label: string;
  anyLabel: string;
  anyInTrigger?: boolean;
  value: Value | null;
  options: readonly Value[];
  optionLabel: (value: Value) => string;
  onChange: (value: Value | null) => void;
}>) {
  const emptyLabel = anyInTrigger ? anyLabel : label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="h-[2.375rem] bg-transparent px-3" aria-label={label}>
          {value === null ? emptyLabel : optionLabel(value)}
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={value ?? ANY}
          onValueChange={(next) => onChange(next === ANY ? null : (next as Value))}
        >
          <DropdownMenuRadioItem value={ANY}>{anyLabel}</DropdownMenuRadioItem>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}>
              {optionLabel(option)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Languages({ record }: Readonly<{ record: SnippetRecord }>) {
  const languages = shownLanguages(record);
  const labels = languages.map(languageLabel);
  const fits = labels.length < 2 || labels.join("").length <= LANGUAGE_LETTERS;
  const tags = languages.slice(0, fits ? undefined : 1).map((language) => <LanguageTag key={language} language={language} label={languageLabel(language)} />);
  if (fits) return <span className="flex gap-1 overflow-hidden">{tags}</span>;
  return (
    <Tooltip label={labels.join(", ")} className="max-w-full">
      <span className="flex items-center gap-1 overflow-hidden">
        {tags}
        <span className="text-xs text-muted-foreground">+{labels.length - 1}</span>
      </span>
    </Tooltip>
  );
}

const SnippetTableRow = memo(function SnippetTableRow({
  record,
  status,
  inactive,
  index,
  onEdit,
  onRestore,
}: Readonly<
  SnippetRow & {
    index: number;
    onEdit: (record: SnippetRecord) => void;
    onRestore: (record: SnippetRecord) => void;
  }
>) {
  const { t } = useTranslation(["settings"]);
  const name = snippetName(record);
  return (
    <TableRow
      {...{ [ROW_WINDOW_ITEM]: "" }}
      aria-rowindex={index}
      data-testid="snippet-row"
      className={status === "off" || inactive ? "[&>td]:opacity-60" : undefined}
    >
      <TableCell className="max-w-0">
        <button
          type="button"
          className="-mx-1 flex max-w-full items-baseline gap-2 rounded-sm px-1 text-left hover:bg-primary/10 focus-visible:bg-focus focus-visible:text-focus-foreground"
          onClick={() => onEdit(record)}
        >
          {record.trigger !== null || !record.keys ? (
            <span className="truncate font-mono">{record.trigger ?? t(($) => $.settings.snippets.library.noTrigger)}</span>
          ) : null}
          {record.keys ? (
            <Tooltip label={keyText(record.keys)} className="max-w-full">
              <span className="truncate">{keyText(record.keys)}</span>
            </Tooltip>
          ) : null}
        </button>
      </TableCell>
      <TableCell className="max-w-0">
        <span className="flex items-center gap-1.5">
          <span className="truncate">{name}</span>
          {record.wraps ? (
            <Badge variant="info" size="sm">
              {t(($) => $.settings.snippets.library.wraps)}
            </Badge>
          ) : null}
          {status === "modified" ? (
            <Badge variant="warning" size="sm">
              {t(($) => $.settings.snippets.library.modified)}
            </Badge>
          ) : null}
          {status === "off" ? (
            <Badge variant="muted" size="sm">
              {t(($) => $.settings.snippets.library.turnedOff)}
            </Badge>
          ) : null}
          {status ? (
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto shrink-0 p-0"
              aria-label={t(($) => $.settings.snippets.library.restoreLabel, { name })}
              onClick={() => onRestore(record)}
            >
              {t(($) => $.settings.snippets.library.restore)}
            </Button>
          ) : null}
        </span>
      </TableCell>
      <TableCell className="max-w-0">
        <Languages record={record} />
      </TableCell>
      <TableCell className="max-w-0 truncate">{placeLabel(record.place)}</TableCell>
      <TableCell className="max-w-0 truncate">{expandLabel(record.expand)}</TableCell>
    </TableRow>
  );
});

export function SnippetTable({
  rows,
  total,
  filters,
  onFiltersChange,
  onEdit,
  onRestore,
  onNew,
}: Readonly<{
  rows: readonly SnippetRow[];
  total: number;
  filters: SnippetFilters;
  onFiltersChange: (filters: SnippetFilters) => void;
  onEdit: (record: SnippetRecord) => void;
  onRestore: (record: SnippetRecord) => void;
  onNew: () => void;
}>) {
  const { t } = useTranslation(["settings"]);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const shown = useRowWindow({ count: rows.length, listRef: bodyRef, unmeasuredCount: UNMEASURED_ROWS });
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <SearchField
          value={filters.query}
          onChange={(query) => onFiltersChange({ ...filters, query })}
          label={t(($) => $.settings.snippets.library.search)}
          placeholder={t(($) => $.settings.snippets.library.search)}
          clearOnEscape
          variant="large"
          className="min-w-40 flex-1"
        />
        <FilterMenu
          label={t(($) => $.settings.snippets.library.language)}
          anyLabel={t(($) => $.settings.snippets.library.allLanguages)}
          anyInTrigger
          value={filters.language}
          options={SNIPPET_LANGUAGES}
          optionLabel={languageLabel}
          onChange={(language) => onFiltersChange({ ...filters, language })}
        />
        <FilterMenu
          label={t(($) => $.settings.snippets.library.expands)}
          anyLabel={t(($) => $.settings.snippets.library.anyExpand)}
          value={filters.expand}
          options={EXPANDS}
          optionLabel={expandLabel}
          onChange={(expand) => onFiltersChange({ ...filters, expand })}
        />
        <Button type="button" className="h-[2.375rem] px-3" onClick={onNew}>
          <Plus aria-hidden />
          {t(($) => $.settings.snippets.library.newSnippet)}
        </Button>
      </div>
      <Table
        aria-rowcount={Math.max(rows.length, 1) + 1}
        className={rows.length === 0 ? "h-full table-fixed" : "table-fixed"}
        // As tall as the collections beside it. The basis keeps the rows themselves from stretching it.
        containerClassName="min-h-[28rem] grow basis-0 rounded-md border bg-card"
      >
        <TableHeader>
          <TableRow aria-rowindex={1}>
            <TableHead className="w-[20%]">{t(($) => $.settings.snippets.library.columns.trigger)}</TableHead>
            <TableHead>{t(($) => $.settings.snippets.library.columns.name)}</TableHead>
            <TableHead className="w-[20%]">{t(($) => $.settings.snippets.library.columns.languages)}</TableHead>
            <TableHead className="w-[15%]">{t(($) => $.settings.snippets.library.columns.where)}</TableHead>
            <TableHead className="w-[13%]">{t(($) => $.settings.snippets.library.columns.expands)}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody ref={bodyRef}>
          {shown.paddingTop > 0 ? <TableSpacerRow height={shown.paddingTop} span={COLUMNS} /> : null}
          {rows.slice(shown.start, shown.end).map((row, offset) => (
            <SnippetTableRow
              key={`${row.record.collection}\u0000${row.record.id}`}
              record={row.record}
              status={row.status}
              inactive={row.inactive}
              index={shown.start + offset + 2}
              onEdit={onEdit}
              onRestore={onRestore}
            />
          ))}
          {shown.paddingBottom > 0 ? <TableSpacerRow height={shown.paddingBottom} span={COLUMNS} /> : null}
          {rows.length === 0 ? (
            <TableRow aria-rowindex={2} className="border-0 hover:bg-transparent">
              <TableCell colSpan={COLUMNS} className="text-center align-middle text-muted-foreground">
                <EmptyArt name="snippets" className="mx-auto mb-3 max-w-[11rem]" />
                {t(($) => $.settings.snippets.library.noMatches)}
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <p className="px-1 text-right text-xs text-muted-foreground">
        {t(($) => $.settings.snippets.library.shown, { shown: rows.length, total })}
      </p>
    </div>
  );
}
