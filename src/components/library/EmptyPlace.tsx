import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { FolderCover } from "@/components/library/FolderCover";
import { EmptyArt } from "@/components/ui/empty-art";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { folderLookOf } from "@/lib/folder-look";
import { useSettingsStore } from "@/store/settings";

export function EmptyPlace({
  folderColor,
  workspaceName,
}: Readonly<{ folderColor: string | undefined; workspaceName: string }>) {
  const { t } = useTranslation(["library"]);
  const look = useSettingsStore(useShallow(folderLookOf));
  return (
    <Empty className="min-h-[50vh]">
      <EmptyHeader>
        {folderColor === undefined ? (
          <EmptyArt name="projects" className="mb-2 max-w-[15rem]" />
        ) : (
          <div inert className="mb-3 h-[117px] w-[90px]">
            <div className="w-[180px] origin-top-left scale-50 rtl:origin-top-right">
              <FolderCover name="" color={folderColor} projects={[]} look={look} pose="open" />
            </div>
          </div>
        )}
        <EmptyTitle>
          {folderColor === undefined
            ? t(($) => $.library.organize.empty.workspaceTitle, { name: workspaceName })
            : t(($) => $.library.organize.empty.folderTitle)}
        </EmptyTitle>
        <EmptyDescription>
          {folderColor === undefined
            ? t(($) => $.library.organize.empty.workspaceDescription)
            : t(($) => $.library.organize.empty.folderDescription)}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
