import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { DiffPreview } from "@/components/ai/turns/DiffPreview";
import { FileChangeRow } from "@/components/ui/file-change-row";
import { useDisplayPath } from "@/lib/display-path";
import { cn } from "@/lib/utils";

export interface ProposedChange {
  path: string;
  oldText: string | null;
  newText: string | null;
  truncated?: boolean;
}

const SHORT_PATH = 20;
const FITS_APPROVAL = "max-h-[calc(min(24rem,40vh)_-_1rem)] min-h-24";

function alreadyNames(text: string | undefined, path: string): boolean {
  return text !== undefined && path.length <= SHORT_PATH && (text === path || text.endsWith(` ${path}`));
}

function ChangePreview({
  change,
  shown,
  editorClassName,
}: Readonly<{ change: ProposedChange; shown: string; editorClassName?: string }>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <DiffPreview
      path={change.path}
      oldText={change.oldText ?? ""}
      newText={change.newText ?? ""}
      label={t(($) => $.ai.acp.permission.diff.label, { path: shown })}
      loadingLabel={t(($) => $.ai.acp.permission.diff.loading)}
      editorClassName={editorClassName}
    />
  );
}

function ChangeRow({
  change,
  open,
  onToggle,
}: Readonly<{ change: ProposedChange; open: boolean; onToggle: () => void }>) {
  const { t } = useTranslation(["common", "ai"]);
  const displayPath = useDisplayPath();
  const shown = displayPath(change.path);
  const panelId = useId();
  if (change.truncated) {
    return (
      <li className="px-1 py-0.5 text-[0.6875rem] text-muted-foreground">
        {t(($) => $.ai.acp.permission.diff.large, { path: shown })}
      </li>
    );
  }
  return (
    <li>
      <FileChangeRow path={shown} onOpen={onToggle} expanded={open} controls={panelId} className="rounded-md" />
      {open ? (
        <div id={panelId} className="mt-1 mb-1.5">
          <ChangePreview change={change} shown={shown} />
        </div>
      ) : null}
    </li>
  );
}

export function ChangeList({
  changes,
  paths = [],
  className,
  testId,
  initialOpen = null,
  namedBy,
}: Readonly<{
  changes: readonly ProposedChange[];
  paths?: readonly string[];
  className?: string;
  testId?: string;
  initialOpen?: number | null;
  namedBy?: string;
}>) {
  const [open, setOpen] = useState<number | null>(initialOpen);
  const displayPath = useDisplayPath();
  const shown = new Set(changes.map((change) => change.path));
  const seen = new Map<string, number>();
  const keys = changes.map((change) => {
    const occurrence = seen.get(change.path) ?? 0;
    seen.set(change.path, occurrence + 1);
    return occurrence === 0 ? change.path : `${change.path}#${occurrence}`;
  });
  const others = [...new Set(paths)].filter((path) => !shown.has(path));
  if (changes.length === 0 && others.length === 0) return null;
  const only = changes.length === 1 && others.length === 0 && !changes[0].truncated ? changes[0] : null;
  if (only && alreadyNames(namedBy, displayPath(only.path))) {
    return (
      <div data-testid={testId} className={className}>
        <ChangePreview change={only} shown={displayPath(only.path)} editorClassName={FITS_APPROVAL} />
      </div>
    );
  }
  return (
    <ul data-testid={testId} className={cn("space-y-0.5", className)}>
      {changes.map((change, index) => (
        <ChangeRow
          key={keys[index]}
          change={change}
          open={open === index}
          onToggle={() => setOpen((current) => (current === index ? null : index))}
        />
      ))}
      {others.map((path) => (
        <li key={path}>
          <FileChangeRow path={displayPath(path)} />
        </li>
      ))}
    </ul>
  );
}
