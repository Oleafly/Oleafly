import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { type CoverProject, FolderCover } from "@/components/library/FolderCover";
import { newFolderColor } from "@/components/library/library-organize";
import { folderLookOf } from "@/lib/folder-look";
import { placeOf } from "@/lib/library-layout";
import { useFilesStore } from "@/store/files";
import { useLibraryDragStore } from "@/store/library-drag";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useProjectColorOf } from "@/store/project-colors";
import { useSettingsStore } from "@/store/settings";

export function useCoverProjects(ids: readonly string[]): CoverProject[] {
  const colorOf = useProjectColorOf();
  const projects = useFilesStore((state) => state.projects);
  return ids.flatMap((id) => {
    const project = projects.find((entry) => entry.id === id);
    return project ? [{ id, name: project.name, color: colorOf(project) }] : [];
  });
}

export function NewFolderPreview({ projectId }: Readonly<{ projectId: string }>) {
  const { t } = useTranslation(["library"]);
  const look = useSettingsStore(useShallow(folderLookOf));
  const layout = useLibraryLayoutStore((state) => state.layout);
  const dragged = useLibraryDragStore((state) => state.keys);
  const ids = [...dragged, projectId];
  const covers = useCoverProjects(ids);
  return (
    <div className="pointer-events-none absolute inset-0 z-20 animate-in fade-in-0 zoom-in-95 duration-300 motion-reduce:animate-none">
      <div className="border border-transparent">
        <FolderCover
          name={t(($) => $.library.organize.newFolder)}
          color={newFolderColor(placeOf(layout, projectId), ids)}
          projects={covers}
          look={look}
          pose="open"
        />
      </div>
    </div>
  );
}
