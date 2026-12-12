import { useEffect, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { useTranslation } from "react-i18next";
import { setEditorEndRoom, subscribeEditorDocument } from "@oleafly/editor";
import { OUTLINE_RAIL_ROOM, OutlineRail, type OutlineRailRow } from "@/components/ui/outline-rail";
import { OutlineFileBadge } from "@/components/layout/OutlineFileBadge";
import { jumpToOutlineItem, useDocumentOutline } from "@/components/layout/use-document-outline";
import type { OutlineItem } from "@/lib/index/outline";
import { outlineExcerpt } from "@/lib/index/outline-excerpt";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";

export const OUTLINE_RAIL_MIN_EDITOR_WIDTH = 420;

const OUTLINE_DOCUMENT = /\.(?:tex|latex|ltx|typ|md|markdown|qmd|rmd)$/iu;

export function isOutlineDocument(path: string | null | undefined): boolean {
  return !!path && OUTLINE_DOCUMENT.test(path);
}

interface EditorFrame {
  readonly panels: number;
  readonly narrow: boolean;
  readonly view: EditorView | null;
}

const NO_FRAME: EditorFrame = { panels: 0, narrow: false, view: null };

function useEditorFrame(): EditorFrame {
  const [frame, setFrame] = useState(NO_FRAME);
  useEffect(() => {
    let observer: ResizeObserver | null = null;
    const unsubscribe = subscribeEditorDocument((_path, view) => {
      observer?.disconnect();
      observer = null;
      if (!view) {
        setFrame(NO_FRAME);
        return;
      }
      const measure = () => {
        const scroller = view.scrollDOM;
        const panels = Math.max(
          0,
          Math.round(scroller.getBoundingClientRect().top - view.dom.getBoundingClientRect().top),
        );
        const narrow = scroller.clientWidth > 0 && scroller.clientWidth < OUTLINE_RAIL_MIN_EDITOR_WIDTH;
        setFrame((current) =>
          current.panels === panels && current.narrow === narrow && current.view === view
            ? current
            : { panels, narrow, view },
        );
      };
      observer = new ResizeObserver(measure);
      observer.observe(view.scrollDOM);
      measure();
    });
    return () => {
      unsubscribe();
      observer?.disconnect();
    };
  }, []);
  return frame;
}

const itemKey = (item: OutlineItem) => `${item.file}:${item.from}`;

export function EditorOutlineRail() {
  const { t } = useTranslation(["workspace"]);
  const activePath = useFilesStore((state) => state.activePath);
  const [pointed, setPointed] = useState(false);
  const [shown, setShown] = useState(false);
  const outline = useDocumentOutline("document", pointed);
  const { panels, narrow, view } = useEditorFrame();
  const { items, marks, title } = outline;

  useEffect(() => {
    if (!view || !shown) return;
    setEditorEndRoom(view, OUTLINE_RAIL_ROOM);
    return () => setEditorEndRoom(view, null);
  }, [view, shown]);

  const row = (item: OutlineItem, index: number): OutlineRailRow => {
    const number = marks[index]?.number ?? null;
    const page = marks[index]?.page ?? null;
    const heading = number === null ? title(item) : `${number} ${title(item)}`;
    return {
      label: heading,
      ariaLabel: page === null ? heading : t(($) => $.workspace.outline.onPage, { heading, page }),
      detail: (
        <>
          {item.file === activePath ? null : <OutlineFileBadge file={item.file} />}
          {page === null ? null : (
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {t(($) => $.workspace.outline.page, { page })}
            </span>
          )}
        </>
      ),
    };
  };

  return (
    <OutlineRail
      items={items}
      itemKey={itemKey}
      row={row}
      excerpt={(_item, index) => outlineExcerpt(useIndexStore.getState().texts, items, index)}
      onSelect={jumpToOutlineItem}
      activeIndex={outline.activeIndex}
      title={t(($) => $.workspace.outline.title)}
      hidden={!activePath || !isOutlineDocument(activePath) || narrow}
      top={panels}
      onPointedChange={setPointed}
      onShownChange={setShown}
    />
  );
}
