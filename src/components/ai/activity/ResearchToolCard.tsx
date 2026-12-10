import { useId, useState, type MouseEvent } from "react";
import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ToolEntry } from "@/store/chats";
import { resolveSourceUrl, type ResearchArtifactPreview, type ResearchChatActions } from "@/lib/chat-activity";
import { useDisplayPath } from "@/lib/display-path";
import { formatNumber } from "@/lib/intl";
import { cn } from "@/lib/utils";
import { ArgumentList } from "@/components/ai/work/bodies/ArgumentList";
import { CommandBody } from "@/components/ai/work/bodies/CommandBody";
import { ChangeList } from "@/components/ai/acp/ChangeList";
import { DiffPreview } from "@/components/ai/turns/DiffPreview";
import { FileFrame } from "@/components/ai/work/bodies/FileFrame";
import { searchHits, SearchResults } from "@/components/ai/work/bodies/SearchResults";
import { webResults, WebResults } from "@/components/ai/work/bodies/WebResults";
import { toolRowModel, type ToolRowModel } from "@/components/ai/work/tool-labels";
import { editDiffs, numberOf, textOf, toolView, type ToolView, writtenText } from "@/components/ai/work/tool-view";
import { KIND_ICONS } from "@/components/ai/work/work-icons";
import {
  WORK_BUTTON,
  WORK_DETAIL,
  WORK_LABEL,
  WORK_PANEL,
  WORK_TRAILING,
  WorkChevron,
  WorkIcon,
} from "@/components/ai/work/work-row";
import { Button } from "@/components/ui/button";
import { TONES } from "@/components/ui/tones";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { usePersistentExpansion } from "./expansion-state";
import { ToolPicture } from "./ToolPicture";

const PREVIEW_LIMIT = 4_000;
const FILE_READS = new Set([
  "read_file", "read_related_project_file", "read_research_root_file", "read_linked_file", "read_skill_file",
]);
const PANEL_KINDS = new Set(["command", "read", "search", "list", "edit", "mcp", "app", "agent", "apps", "web", "fetch"]);

type Translate = TFunction<["common", "ai"]>;

function LiteratureResults({ view, actions }: Readonly<{ view: ToolView; actions?: ResearchChatActions }>) {
  const { t } = useTranslation(["common", "ai"]);
  if (view.results.length === 0) return null;
  return (
    <ol className="space-y-2 py-1">
      {view.results.slice(0, 10).map((result, index) => {
        const canOpen = Boolean(
          actions?.openSource && resolveSourceUrl({ sourceId: result.id, url: result.url, doi: result.doi }),
        );
        return (
          <li key={result.id ?? result.doi ?? `${result.title}:${index}`} className="min-w-0">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium leading-snug text-foreground">{result.title}</p>
                {(result.authors.length > 0 || result.year) && (
                  <p className="mt-0.5 truncate text-muted-foreground">
                    {[result.authors.slice(0, 3).join(", "), result.year].filter(Boolean).join(" · ")}
                  </p>
                )}
                {(result.source || result.doi) && (
                  <p className="mt-0.5 truncate text-muted-foreground">
                    {[result.source, result.doi ? t(($) => $.ai.toolCard.doi, { doi: result.doi }) : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                {result.abstract && (
                  <p className="mt-1 line-clamp-3 leading-relaxed text-muted-foreground">{result.abstract}</p>
                )}
              </div>
              {canOpen && (
                <TooltipIconButton
                  label={t(($) => $.ai.toolCard.openSourceTitled, { title: result.title })}
                  tone="muted"
                  className="size-6 shrink-0"
                  onClick={() => actions?.openSource?.({ sourceId: result.id, url: result.url, doi: result.doi })}
                >
                  <ExternalLink className="size-3.5" />
                </TooltipIconButton>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function ToolHeader({
  model,
  waiting,
  unverified,
  expanded,
  regionId,
  onToggle,
}: Readonly<{
  model: ToolRowModel;
  waiting: boolean;
  unverified: boolean;
  expanded: boolean;
  regionId: string;
  onToggle: (header: HTMLButtonElement) => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const failed = model.status === "failed" || model.status === "declined";
  return (
    <button
      type="button"
      aria-controls={model.expandable ? regionId : undefined}
      aria-expanded={model.expandable ? expanded : undefined}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        if (model.expandable) onToggle(event.currentTarget);
      }}
      className={cn(WORK_BUTTON, !model.expandable && "cursor-default")}
    >
      <WorkIcon
        icon={KIND_ICONS[model.kind]}
        className={cn(failed && "text-destructive", waiting && TONES.amber.icon)}
      />
      <span aria-hidden={failed || undefined} className={WORK_LABEL}>
        {model.label}
      </span>
      {failed && <span className="sr-only">{t(($) => $.ai.chat.timeline.toolFailed, { label: model.label })}</span>}
      {waiting || model.summary ? " " : null}
      {waiting ? (
        <span className={cn(WORK_TRAILING, TONES.amber.text)}>{t(($) => $.ai.approvalRow.waiting)}</span>
      ) : (
        model.summary && (
          <span className={cn(WORK_TRAILING, "max-w-[45%]", unverified && "text-destructive")}>{model.summary}</span>
        )
      )}
      {model.expandable && <WorkChevron expanded={expanded} />}
    </button>
  );
}

function artifactPreviewBody(preview: ResearchArtifactPreview, t: Translate) {
  return (
    <div className="py-1">
      <p className="mb-1 truncate font-medium">{preview.relativePath}</p>
      {preview.isBinary ? (
        <p className="text-muted-foreground">{t(($) => $.ai.toolCard.binaryPreview)}</p>
      ) : (
        <pre data-select-all-scope className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-muted-foreground">{preview.content}</pre>
      )}
      {preview.truncated && <p className="mt-1 text-muted-foreground">{t(($) => $.ai.toolCard.previewTruncated)}</p>}
    </div>
  );
}

function PlainOutput({ view, full }: Readonly<{ view: ToolView; full: boolean }>) {
  const preview = full ? view.output : view.output.slice(0, PREVIEW_LIMIT);
  if (!preview) return null;
  return (
    <pre data-select-all-scope className="max-h-64 overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted/45 px-2.5 py-1.5 font-mono text-xs leading-relaxed text-muted-foreground">{preview}</pre>
  );
}

function readPath(view: ToolView): string | undefined {
  return view.path ?? textOf(view.input?.path);
}

function fileRead(view: ToolView, model: ToolRowModel): boolean {
  return (
    model.kind === "read" &&
    (FILE_READS.has(view.name) || view.acpKind === "read") &&
    Boolean(view.output && readPath(view)) &&
    view.output.split("\n").length <= 2_000
  );
}

function readFrame(view: ToolView, path: string) {
  const start = numberOf(view.meta?.offset) ?? numberOf(view.input?.offset) ?? 1;
  const total = numberOf(view.meta?.total_lines);
  const count = numberOf(view.meta?.lines_returned);
  const partial = start > 1 || (total !== undefined && count !== undefined && count < total);
  return <FileFrame path={path} content={view.output} start={start} partial={partial} />;
}

function resultsBody(view: ToolView, model: ToolRowModel, actions?: ResearchChatActions) {
  if (model.kind === "search") {
    const hits = searchHits(view.data, view.output);
    return hits.length > 0 ? <SearchResults hits={hits} /> : null;
  }
  if (model.kind !== "web" && model.kind !== "fetch") return null;
  const results = webResults(view.data, model.kind === "web" ? view.output : "");
  if (results.length === 0) return null;
  const openSource = actions?.openSource;
  return (
    <WebResults
      query={textOf(view.input?.query)}
      results={results}
      onOpen={openSource ? (url) => openSource({ url }) : undefined}
    />
  );
}

function EditBody({ tc, view }: Readonly<{ tc: ToolEntry; view: ToolView }>) {
  const { t } = useTranslation(["ai"]);
  const displayPath = useDisplayPath();
  const diffs = editDiffs(tc, view);
  const only = diffs.length === 1 && !diffs[0].truncated ? diffs[0] : null;
  if (only) {
    return (
      <div data-testid="tool-diffs">
        <DiffPreview
          path={only.path}
          oldText={only.oldText ?? ""}
          newText={only.newText ?? ""}
          label={t(($) => $.ai.toolCard.diffLabel, { path: displayPath(only.path) })}
          loadingLabel={t(($) => $.ai.acp.permission.diff.loading)}
        />
      </div>
    );
  }
  if (diffs.length > 0) return <ChangeList testId="tool-diffs" changes={diffs} />;
  const written = writtenText(view);
  const path = readPath(view);
  return written !== undefined && path ? <FileFrame path={path} content={written} partial={false} /> : null;
}

function settledEdit(model: ToolRowModel): boolean {
  return model.kind === "edit" && model.status === "done";
}

function ToolBody({
  tc,
  view,
  model,
  full,
  actions,
}: Readonly<{ tc: ToolEntry; view: ToolView; model: ToolRowModel; full: boolean; actions?: ResearchChatActions }>) {
  if (settledEdit(model)) return <EditBody tc={tc} view={view} />;
  if (model.kind === "command") {
    return (
      <CommandBody
        command={view.command ?? ""}
        output={view.output}
        status={model.status}
        exitCode={view.exitCode}
        timedOut={view.timedOut}
        truncated={view.data?.truncated === true || view.meta?.truncated === true}
      />
    );
  }
  const path = readPath(view);
  if (fileRead(view, model) && path) return readFrame(view, path);
  const results = resultsBody(view, model, actions);
  if (results) return results;
  if ((model.kind === "mcp" || model.kind === "app" || model.kind === "agent" || model.kind === "apps") && tc.input) {
    return <ArgumentList args={view.input} output={view.output} />;
  }
  if (model.kind === "literature" && view.results.length > 0) return null;
  return <PlainOutput view={view} full={full} />;
}

function OpenActions({
  view,
  actions,
  truncated,
  full,
  setFull,
  artifactLoading,
  onOpenArtifact,
}: Readonly<{
  view: ToolView;
  actions?: ResearchChatActions;
  truncated: boolean;
  full: boolean;
  setFull: (value: boolean | ((current: boolean) => boolean)) => void;
  artifactLoading: boolean;
  onOpenArtifact: () => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const canOpenArtifact = Boolean(actions?.openArtifact && view.artifactTarget);
  const canOpenSource = Boolean(actions?.openSource && resolveSourceUrl({ url: view.url, doi: view.doi }));
  const canOpenSession = Boolean(actions?.openSession && view.threadId);
  if (!truncated && !canOpenArtifact && !canOpenSource && !canOpenSession) return null;
  let artifactLabel = t(($) => $.ai.toolCard.openFile);
  if (view.artifactTarget?.scope === "linked") {
    artifactLabel = artifactLoading ? t(($) => $.ai.toolCard.loadingSource) : t(($) => $.ai.toolCard.inspectSource);
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      {truncated && (
        <Button type="button" variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setFull((value) => !value)}>
          {full
            ? t(($) => $.common.actions.showLess)
            : t(($) => $.ai.toolCard.showAll, { characters: formatNumber(view.output.length) })}
        </Button>
      )}
      {canOpenArtifact && (
        <Button type="button" variant="ghost" size="xs" disabled={artifactLoading} onClick={onOpenArtifact}>
          {artifactLabel}
        </Button>
      )}
      {canOpenSource && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => actions?.openSource?.({ url: view.url, doi: view.doi, page: view.page })}
        >
          {t(($) => $.ai.toolCard.openSource)}
        </Button>
      )}
      {canOpenSession && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => {
            if (view.threadId) actions?.openSession?.({ threadId: view.threadId });
          }}
        >
          {t(($) => $.ai.toolCard.openTask)}
        </Button>
      )}
    </div>
  );
}

function plainBody(view: ToolView, model: ToolRowModel): boolean {
  if (model.kind === "command" || model.kind === "search" || model.kind === "web" || model.kind === "fetch") return false;
  if (settledEdit(model)) return false;
  return !fileRead(view, model) && !(["mcp", "app", "agent", "apps"].includes(model.kind) && view.input);
}

function toolResult(status: ToolRowModel["status"]): "success" | "error" | undefined {
  if (status === "done") return "success";
  return status === "failed" ? "error" : undefined;
}

export function ResearchToolCard({
  tc,
  actions,
  expansionKey,
  live = false,
  onToggle,
  model: given,
  waiting = false,
}: Readonly<{
  tc: ToolEntry;
  actions?: ResearchChatActions;
  expansionKey?: string;
  live?: boolean;
  onToggle?: (header: HTMLElement) => void;
  model?: ToolRowModel;
  waiting?: boolean;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const { t: worklog } = useTranslation("worklog");
  const model = given ?? toolRowModel(tc, { live: true, t: worklog });
  const view = toolView(tc, model.status === "running");
  const [expanded, setExpanded] = usePersistentExpansion(expansionKey, false);
  const [full, setFull] = usePersistentExpansion(expansionKey ? `${expansionKey}:full` : undefined, false);
  const [artifactPreview, setArtifactPreview] = useState<ResearchArtifactPreview>();
  const [artifactError, setArtifactError] = useState(false);
  const [artifactLoading, setArtifactLoading] = useState(false);
  const regionId = useId();
  const hasPicture = Boolean(tc.image || tc.imageRef);
  const truncated = plainBody(view, model) && view.output.length > PREVIEW_LIMIT;
  const openArtifact = () => {
    if (!view.artifactTarget || !actions?.openArtifact) return;
    setArtifactLoading(true);
    setArtifactError(false);
    Promise.resolve(actions.openArtifact(view.artifactTarget))
      .then((result) => {
        if (result) setArtifactPreview(result);
      })
      .catch(() => setArtifactError(true))
      .finally(() => setArtifactLoading(false));
  };
  const toggle = (header: HTMLButtonElement) => {
    onToggle?.(header);
    setExpanded((value) => !value);
  };
  const titleShown = view.title && view.title !== model.label ? view.title : null;
  return (
    <div
      data-tool-name={tc.name}
      data-tool-status={tc.status}
      data-tool-result={toolResult(model.status)}
      data-research-status={model.status}
      data-tool-waiting={waiting || undefined}
      data-testid={model.kind === "command" ? "exec-card" : "research-tool-card"}
      data-exec-status={model.kind === "command" ? model.status : undefined}
      className="min-w-0"
    >
      <ToolHeader
        model={model}
        waiting={waiting}
        unverified={view.verified === false}
        expanded={expanded}
        regionId={regionId}
        onToggle={toggle}
      />
      {hasPicture && (live || expanded) && (
        <div className="mb-1 ml-1 w-fit max-w-full overflow-hidden rounded-md border">
          <ToolPicture tc={tc} />
        </div>
      )}
      {expanded && (
        <div id={regionId} className={PANEL_KINDS.has(model.kind) ? WORK_PANEL : cn(WORK_DETAIL, "space-y-2 text-xs")}>
          {titleShown && <p className="select-text break-words text-muted-foreground">{titleShown}</p>}
          <LiteratureResults view={view} actions={actions} />
          {view.diagnostics.length > 0 && (
            <ul className="space-y-1 py-1 text-destructive">
              {[...new Set(view.diagnostics)].slice(0, 20).map((diagnostic) => (
                <li key={diagnostic}>{diagnostic}</li>
              ))}
            </ul>
          )}
          <ToolBody tc={tc} view={view} model={model} full={full} actions={actions} />
          {artifactPreview && artifactPreviewBody(artifactPreview, t)}
          {artifactError && <p className="py-1 text-destructive">{t(($) => $.ai.toolCard.previewFailed)}</p>}
          <OpenActions
            view={view}
            actions={actions}
            truncated={truncated}
            full={full}
            setFull={setFull}
            artifactLoading={artifactLoading}
            onOpenArtifact={openArtifact}
          />
        </div>
      )}
    </div>
  );
}
