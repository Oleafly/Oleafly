import { Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { CopyPlus, Download, Ellipsis, PencilLine, RotateCcw, Save, Trash2, Upload } from "lucide-react";
import { SettingsRow } from "@/components/settings/SettingsRow";
import {
  exportKeymapProfile,
  importKeymapFile,
  type PickedVscodeFile,
  roomForProfile,
} from "@/components/settings/shortcuts/profile-files";
import { announce } from "@/components/ui/announcer";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NameDialog } from "@/components/ui/name-dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { isKeymapPresetId, KEYMAP_PRESET_IDS, KEYMAP_PRESET_NAMES } from "@/lib/keymap-presets";
import { lazy } from "@/lib/preloadable";
import { confirmAction } from "@/store/confirm-dialog";
import {
  freeProfileName,
  profileName,
  profileNameTaken,
  useKeymapChanged,
  useKeymapProfileStore,
} from "@/store/keymap-profiles";

const VscodeImportDialog = lazy(() =>
  import("@/components/settings/shortcuts/VscodeImportDialog").then((module) => ({ default: module.VscodeImportDialog })),
);

type Naming = "new" | "rename" | null;

function ProfileNameDialog({ naming, onClose }: Readonly<{ naming: Naming; onClose: () => void }>) {
  const { t } = useTranslation(["common", "settings"]);
  const { active, custom } = useKeymapProfileStore.getState();
  const current = profileName(active, custom);
  const [name, setName] = useState(() => (naming === "rename" ? current : freeProfileName(current)));
  const [error, setError] = useState<string | null>(null);
  const renaming = naming === "rename";

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (profileNameTaken(trimmed, renaming ? active : null)) {
      setError(t(($) => $.settings.shortcuts.profiles.nameTaken, { name: trimmed }));
      return;
    }
    const store = useKeymapProfileStore.getState();
    if (renaming) store.rename(active, trimmed);
    else store.saveAs(trimmed);
    announce(t(($) => $.settings.shortcuts.profiles.using, { name: trimmed }));
    onClose();
  };

  return (
    <NameDialog
      open
      nested
      titleId="keymap-profile-name-title"
      title={
        renaming
          ? t(($) => $.settings.shortcuts.profiles.renameTitle)
          : t(($) => $.settings.shortcuts.profiles.saveTitle)
      }
      value={name}
      onChange={(value) => {
        setName(value);
        setError(null);
      }}
      onSubmit={submit}
      onClose={onClose}
      closeLabel={t(($) => $.common.actions.close)}
      placeholder={t(($) => $.settings.shortcuts.profiles.name)}
      submitLabel={renaming ? t(($) => $.common.actions.rename) : t(($) => $.common.actions.save)}
      submitIcon={renaming ? <PencilLine className="size-4" /> : <Save className="size-4" />}
      error={error}
    />
  );
}

export function KeymapProfileRow() {
  const { t } = useTranslation(["common", "settings"]);
  const active = useKeymapProfileStore((state) => state.active);
  const base = useKeymapProfileStore((state) => state.base);
  const custom = useKeymapProfileStore((state) => state.custom);
  const edits = useKeymapProfileStore((state) => state.edits);
  const changed = useKeymapChanged();
  const [naming, setNaming] = useState<Naming>(null);
  const [importing, setImporting] = useState<{ file: PickedVscodeFile | null } | null>(null);
  const preset = isKeymapPresetId(active);
  const name = profileName(active, custom);
  const label = t(($) => $.settings.shortcuts.profiles.label);
  const edited = t(($) => $.settings.shortcuts.profiles.edited);

  const choose = (id: string) => {
    useKeymapProfileStore.getState().select(id);
    announce(t(($) => $.settings.shortcuts.profiles.using, { name: profileName(id, custom) }));
  };

  const undoChanges = async () => {
    const confirmed = await confirmAction({
      message: t(($) => $.settings.shortcuts.profiles.undoConfirm, { name: KEYMAP_PRESET_NAMES[base] }),
      confirmLabel: t(($) => $.settings.reset.button),
      destructive: true,
    });
    if (confirmed) useKeymapProfileStore.getState().reset();
  };

  const remove = async () => {
    const confirmed = await confirmAction({
      message: t(($) => $.settings.shortcuts.profiles.deleteConfirm, { name, base: KEYMAP_PRESET_NAMES[base] }),
      confirmLabel: t(($) => $.common.actions.delete),
      destructive: true,
    });
    if (confirmed) useKeymapProfileStore.getState().remove(active);
  };

  const importFile = async () => {
    const file = await importKeymapFile();
    if (file) setImporting({ file });
  };

  return (
    <>
      <SettingsRow
        testId="keymap-profile"
        label={label}
        adornment={
          preset && changed ? (
            <Badge variant="muted" size="sm" data-testid="keymap-profile-edited">
              {edited}
            </Badge>
          ) : undefined
        }
        description={
          preset
            ? t(($) => $.settings.shortcuts.profiles.descriptions[active])
            : t(($) => $.settings.shortcuts.profiles.descriptions.custom, { base: KEYMAP_PRESET_NAMES[base] })
        }
        control={
          <div className="flex shrink-0 items-center gap-2">
            <Select value={active} onValueChange={choose}>
              <SelectTrigger className="w-56" aria-label={label} data-testid="keymap-profile-trigger">
                <SelectValue>{name}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel className="text-xs font-medium text-muted-foreground">
                    {t(($) => $.settings.shortcuts.profiles.builtIn)}
                  </SelectLabel>
                  {KEYMAP_PRESET_IDS.map((id) => (
                    <SelectItem
                      key={id}
                      value={id}
                      trailing={
                        (id === active ? changed : edits[id] !== undefined) ? (
                          <span className="text-xs text-muted-foreground">{edited}</span>
                        ) : undefined
                      }
                    >
                      {KEYMAP_PRESET_NAMES[id]}
                    </SelectItem>
                  ))}
                </SelectGroup>
                {custom.length > 0 && (
                  <SelectGroup>
                    <SelectLabel className="text-xs font-medium text-muted-foreground">
                      {t(($) => $.settings.shortcuts.profiles.yours)}
                    </SelectLabel>
                    {custom.map((profile) => (
                      <SelectItem key={profile.id} value={profile.id}>
                        {profile.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <TooltipIconButton
                  label={t(($) => $.settings.shortcuts.profiles.more)}
                  className="size-9"
                  data-testid="keymap-profile-menu"
                >
                  <Ellipsis className="size-4" />
                </TooltipIconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => roomForProfile() && setNaming("new")}>
                  <CopyPlus aria-hidden className="size-4" />
                  {t(($) => $.settings.shortcuts.profiles.saveAs)}
                </DropdownMenuItem>
                {!preset && (
                  <DropdownMenuItem onSelect={() => setNaming("rename")}>
                    <PencilLine aria-hidden className="size-4" />
                    {t(($) => $.settings.shortcuts.profiles.rename)}
                  </DropdownMenuItem>
                )}
                {changed && (
                  <DropdownMenuItem onSelect={() => void undoChanges()}>
                    <RotateCcw aria-hidden className="size-4" />
                    {t(($) => $.settings.shortcuts.profiles.undoChanges)}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void importFile()}>
                  <Upload aria-hidden className="size-4" />
                  {t(($) => $.settings.shortcuts.profiles.importFile)}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => roomForProfile() && setImporting({ file: null })}>
                  <Upload aria-hidden className="size-4" />
                  {t(($) => $.settings.shortcuts.profiles.importVscode)}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void exportKeymapProfile()}>
                  <Download aria-hidden className="size-4" />
                  {t(($) => $.settings.shortcuts.profiles.export)}
                </DropdownMenuItem>
                {!preset && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => void remove()}>
                      <Trash2 aria-hidden className="size-4" />
                      {t(($) => $.settings.shortcuts.profiles.delete)}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />
      {naming && <ProfileNameDialog naming={naming} onClose={() => setNaming(null)} />}
      {importing && (
        <Suspense fallback={null}>
          <VscodeImportDialog file={importing.file} onClose={() => setImporting(null)} />
        </Suspense>
      )}
    </>
  );
}
