import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { BOOK_COLOR_OPTIONS } from "@/components/library/Book";
import { FolderCover } from "@/components/library/FolderCover";
import { SettingsOptionCards } from "@/components/settings/SettingsOptionCards";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { DotPattern } from "@/components/ui/dot-pattern";
import { FOLDER_CONTENTS, FOLDER_SHAPES, type FolderLook, folderLookOf } from "@/lib/folder-look";
import { useSettingsStore } from "@/store/settings";

const SAMPLES = ["introduction", "methods", "results", "slides", "poster"] as const;
const [, CREAM, PEACH, ROSE, , LILAC, SKY, , , MINT] = BOOK_COLOR_OPTIONS;
const SAMPLE_COLORS = [CREAM, ROSE, SKY, PEACH, MINT];

function FolderPreview({ look }: Readonly<{ look: FolderLook }>) {
  const { t } = useTranslation(["library"]);
  return (
    <div className="relative h-[156px] w-full overflow-hidden rounded bg-[var(--home-background)]" aria-hidden="true">
      <DotPattern width={10} height={10} radius={0.75} />
      <div className="absolute left-1/2 top-2 -ml-[89px] w-[178px] origin-top scale-[0.6] font-normal">
        <FolderCover
          name={t(($) => $.library.organize.sample.folder)}
          color={LILAC.hex}
          projects={SAMPLES.map((id, index) => ({
            id,
            name: t(($) => $.library.organize.sample[id]),
            color: SAMPLE_COLORS[index].hex,
          }))}
          look={look}
        />
      </div>
    </div>
  );
}

type Choice = "folderShape" | "folderContents";

export function FolderAppearanceTab() {
  const { t } = useTranslation(["settings"]);
  const look = useSettingsStore(useShallow(folderLookOf));
  const setFolderLook = useSettingsStore((state) => state.setFolderLook);
  const group = <K extends Choice>(
    key: K,
    values: readonly FolderLook[K][],
    copy: Readonly<{ label: string; description: string; options: Readonly<Record<FolderLook[K], string>> }>,
  ) => (
    <SettingsOptionCards<FolderLook[K]>
      label={copy.label}
      description={copy.description}
      value={look[key]}
      onChange={(value) => setFolderLook(key, value)}
      columns={2}
      optionTestId={(id) => `settings-${key}-${id}`}
      options={values.map((id) => ({
        id,
        label: copy.options[id],
        preview: <FolderPreview look={{ ...look, [key]: id }} />,
      }))}
    />
  );
  return (
    <div className="@container space-y-3" data-testid="settings-folders">
      <div className="grid gap-3 @min-[46rem]:grid-cols-2">
        {group("folderShape", FOLDER_SHAPES, {
          label: t(($) => $.settings.appearance.folders.shape.label),
          description: t(($) => $.settings.appearance.folders.shape.description),
          options: {
            curved: t(($) => $.settings.appearance.folders.shape.curved),
            flat: t(($) => $.settings.appearance.folders.shape.flat),
          },
        })}
        {group("folderContents", FOLDER_CONTENTS, {
          label: t(($) => $.settings.appearance.folders.contents.label),
          description: t(($) => $.settings.appearance.folders.contents.description),
          options: {
            stacked: t(($) => $.settings.appearance.folders.contents.stacked),
            bookshelf: t(($) => $.settings.appearance.folders.contents.bookshelf),
          },
        })}
      </div>
      <SettingsToggleRow
        testId="settings-folderProjectNames"
        label={t(($) => $.settings.appearance.folders.projectNames.label)}
        description={t(($) => $.settings.appearance.folders.projectNames.description)}
        checked={look.folderProjectNames}
        onChange={(shown) => setFolderLook("folderProjectNames", shown)}
      />
    </div>
  );
}
