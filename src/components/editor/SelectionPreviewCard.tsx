import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw, X } from "lucide-react";
import { getEditorView } from "@/components/editor/cm/controller";
import { AnchoredPopover } from "@/components/ui/anchored-popover";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import {
  closeSelectionPreview,
  type PreviewProblem,
  type PreviewRange,
  previewSelection,
  useSelectionPreview,
} from "@/features/selection-preview";

function rectOf(range: PreviewRange): DOMRect {
  const view = getEditorView();
  const size = view?.state.doc.length ?? 0;
  const start = view?.coordsAtPos(Math.min(range.from, size), 1);
  const end = view?.coordsAtPos(Math.min(range.to, size), -1);
  const pane = view?.scrollDOM.getBoundingClientRect();
  if (!pane) return new DOMRect(0, 0, 0, 0);
  const top = Math.max(pane.top, start?.top ?? pane.top);
  const bottom = Math.min(pane.bottom, Math.max(top, end?.bottom ?? pane.bottom));
  return new DOMRect(start?.left ?? pane.left + 16, top, 1, Math.max(0, bottom - top));
}

function Problem({ problem }: Readonly<{ problem: PreviewProblem }>) {
  const { t } = useTranslation(["editor"]);
  return (
    <p role="alert" className="select-text break-words px-3 py-2 text-xs text-destructive">
      {problem.line === null
        ? problem.message
        : t(($) => $.editor.selectionPreview.line, { line: problem.line, message: problem.message })}
    </p>
  );
}

export function SelectionPreviewCard() {
  const { t } = useTranslation(["editor"]);
  const preview = useSelectionPreview((state) => state.preview);
  const range = preview.status === "idle" ? null : preview.range;
  const anchor = useCallback(() => (range ? rectOf(range) : new DOMRect(0, 0, 0, 0)), [range]);
  if (preview.status === "idle") return null;
  return (
    <AnchoredPopover
      open
      onOpenChange={(open) => {
        if (!open) closeSelectionPreview();
      }}
      anchor={anchor}
      contextElement={getEditorView()?.dom}
      sides={["bottom", "top", "right"]}
      sideOffset={8}
      className="w-auto min-w-64 max-w-[min(44rem,92vw)] p-0"
      ariaLabel={t(($) => $.editor.selectionPreview.title)}
      onOpenAutoFocus={(event) => event.preventDefault()}
      onFocusOutside={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        getEditorView()?.focus();
      }}
    >
      <div data-testid="selection-preview" data-status={preview.status}>
        <div className="flex items-center gap-1 border-b py-1 pl-3 pr-1 text-xs">
          <span className="min-w-0 flex-1 truncate font-medium">
            {preview.status === "compiling"
              ? t(($) => $.editor.selectionPreview.compiling)
              : t(($) => $.editor.selectionPreview.title)}
          </span>
          {preview.status === "compiling" ? <Spinner size="xs" className="mr-1" /> : null}
          <Tooltip label={t(($) => $.editor.selectionPreview.again)}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={preview.status === "compiling"}
              aria-label={t(($) => $.editor.selectionPreview.again)}
              onClick={() => void previewSelection()}
            >
              <RefreshCw aria-hidden className="size-3.5" />
            </Button>
          </Tooltip>
          <Tooltip label={t(($) => $.editor.selectionPreview.close)}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t(($) => $.editor.selectionPreview.close)}
              onClick={closeSelectionPreview}
            >
              <X aria-hidden className="size-3.5" />
            </Button>
          </Tooltip>
        </div>
        {preview.status === "ready" ? (
          <div className="max-h-[50vh] overflow-auto rounded-b-md bg-white">
            <img src={preview.image} alt={t(($) => $.editor.selectionPreview.title)} className="max-w-full" style={{ zoom: 0.75 }} />
          </div>
        ) : null}
        {preview.status === "ready" && preview.more ? (
          <p className="px-3 py-2 text-xs text-muted-foreground">{t(($) => $.editor.selectionPreview.firstPage)}</p>
        ) : null}
        {preview.status === "ready" && preview.problem ? <Problem problem={preview.problem} /> : null}
        {preview.status === "failed" ? <Problem problem={preview.problem} /> : null}
      </div>
    </AnchoredPopover>
  );
}
