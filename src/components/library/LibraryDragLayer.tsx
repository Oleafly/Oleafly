import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { Book } from "@/components/library/Book";
import { FolderCover } from "@/components/library/FolderCover";
import { attachGhost, DRAG_LAYER } from "@/components/library/library-drag";
import { type FolderInfo, folderIdOf } from "@/components/library/library-items";
import { useCoverProjects } from "@/components/library/NewFolderPreview";
import { projectKindLabel } from "@/components/library/ProjectCollection";
import { folderLookOf } from "@/lib/folder-look";
import { formatNumber } from "@/lib/intl";
import { folderById } from "@/lib/library-layout";
import { useFilesStore } from "@/store/files";
import { useLibraryDragStore } from "@/store/library-drag";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useSettingsStore } from "@/store/settings";
import type { LibraryFolder } from "@oleafly/backend-port";

const STACKED = 3;

type InfoOf = (folder: LibraryFolder) => FolderInfo;

function DraggedCard({ itemKey, infoOf }: Readonly<{ itemKey: string; infoOf: InfoOf }>) {
  const { t } = useTranslation(["common", "library"]);
  const look = useSettingsStore(useShallow(folderLookOf));
  const folder = useLibraryLayoutStore(({ layout }) => folderById(layout, folderIdOf(itemKey)));
  const kind = useFilesStore((state) => state.projects.find((project) => project.id === itemKey)?.kind);
  const [project] = useCoverProjects([itemKey]);
  if (folder) {
    return <FolderCover name={folder.name} color={folder.color} projects={infoOf(folder).covers} look={look} />;
  }
  if (!project) return null;
  return <Book title={project.name} color={project.color} kind={projectKindLabel(t, kind)} width={178} />;
}

export function LibraryDragLayer({
  infoOf,
  scrollRef,
}: Readonly<{ infoOf: InfoOf; scrollRef: RefObject<HTMLElement | null> }>) {
  const keys = useLibraryDragStore((state) => state.keys);
  const hint = useLibraryDragStore((state) => state.hint);
  if (keys.size === 0) return null;
  const stack = [...keys].slice(0, STACKED);
  return createPortal(
    <div
      {...{ [DRAG_LAYER]: "" }}
      className="fixed inset-0 z-[200] cursor-grabbing overflow-hidden"
      onWheel={(event) => scrollRef.current?.scrollBy({ top: event.deltaY })}
    >
      <div ref={attachGhost} className="pointer-events-none absolute left-0 top-0 will-change-transform">
        <div
          inert
          className="animate-in fade-in-50 zoom-in-150 duration-200 ease-out [transform-origin:0_0] motion-reduce:animate-none"
        >
          {stack
            .map((key, index) => (
              <div
                key={key}
                className="absolute left-0 top-0 w-[178px] [transform-origin:0_0]"
                style={{
                  transform: `translate(${index * 7}px, ${index * 6}px) scale(0.5) rotate(${2 + index * 2.5}deg)`,
                }}
              >
                <DraggedCard itemKey={key} infoOf={infoOf} />
              </div>
            ))
            .reverse()}
          {keys.size > 1 ? (
            <span className="absolute -top-[9px] left-[82px] h-5 min-w-5 rounded-[10px] bg-primary px-1.5 text-center text-[0.6875rem] font-semibold leading-5 text-primary-foreground">
              {formatNumber(keys.size)}
            </span>
          ) : null}
        </div>
        {hint ? (
          <output className="absolute left-[30px] top-[104px] block animate-in whitespace-nowrap rounded-lg border bg-popover px-[9px] py-1 text-xs font-medium text-popover-foreground shadow-lg fade-in-0 duration-150 motion-reduce:animate-none">
            {hint}
          </output>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
