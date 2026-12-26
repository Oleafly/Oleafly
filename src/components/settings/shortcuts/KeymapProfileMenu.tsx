import { Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, CopyPlus, Download, FileJson, PencilLine, RotateCcw, Save, Trash2 } from "lucide-react";
import { VsCodeBrandIcon } from "@/components/settings/IntegrationBrandIcons";
import {
  exportKeymapProfile,
  importKeymapFile,
  type PickedVscodeFile,
  roomForProfile,
} from "@/components/settings/shortcuts/profile-files";
import { announce } from "@/components/ui/announcer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NameDialog } from "@/components/ui/name-dialog";
import { Tooltip } from "@/components/ui/tooltip";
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

// The way a menu notes something about a choice, as in "Fast [draft]".
function EditedNote({ text }: Readonly<{ text: string }>) {
  const { i18n } = useTranslation();
  return <span className="ml-1 text-muted-foreground">{`[${text.toLocaleLowerCase(i18n.language)}]`}</span>;
}

/** Picks the profile in use, and saves, imports and exports profiles. */
export function KeymapProfileMenu() {
  const { t } = useTranslation(["common", "settings"]);
  const active = useKeymapProfileStore((state) => state.active);
  const base = useKeymapProfileStore((state) => state.base);
  const custom = useKeymapProfileStore((state) => state.custom);
  const edits = useKeymapProfileStore((state) => state.edits);
  const changed = useKeymapChanged();
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState<Naming>(null);
  const [importing, setImporting] = useState<{ file: PickedVscodeFile | null } | null>(null);
  const preset = isKeymapPresetId(active);
  const name = profileName(active, custom);
  const label = t(($) => $.settings.shortcuts.profiles.label);
  const edited = t(($) => $.settings.shortcuts.profiles.edited);
  const description = preset
    ? t(($) => $.settings.shortcuts.profiles.descriptions[active])
    : t(($) => $.settings.shortcuts.profiles.descriptions.custom, { base: KEYMAP_PRESET_NAMES[base] });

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
      {/* Reversed, so the label is what wraps out of sight when the tabs leave too little room. */}
      <div
        className="flex h-9 min-w-28 flex-1 flex-row-reverse flex-wrap items-center gap-x-2 overflow-hidden"
        data-settings-row=""
        data-testid="keymap-profile"
      >
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <Tooltip label={description} suppressed={open} className="min-w-0">
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`${label}: ${name}`}
                data-testid="keymap-profile-trigger"
                className="flex h-9 w-48 min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-field px-3 py-2 text-sm focus-visible:border-focus focus-visible:bg-accent/40"
              >
                <span className="flex h-5 min-w-0 flex-wrap items-center gap-x-2 overflow-hidden whitespace-nowrap">
                  <span className="max-w-full truncate">{name}</span>
                  {preset && changed && (
                    <span className="text-xs text-muted-foreground" data-testid="keymap-profile-edited">
                      {edited}
                    </span>
                  )}
                </span>
                <ChevronDown aria-hidden className="size-4 shrink-0 opacity-50" />
              </button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent
            align="end"
            className="max-h-(--radix-dropdown-menu-content-available-height) min-w-(--radix-dropdown-menu-trigger-width) max-w-72 overflow-y-auto [&_svg]:shrink-0"
          >
            <DropdownMenuLabel>{t(($) => $.settings.shortcuts.profiles.heading)}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={active} onValueChange={choose}>
              {KEYMAP_PRESET_IDS.map((id) => (
                <DropdownMenuRadioItem key={id} value={id}>
                  {KEYMAP_PRESET_NAMES[id]}
                  {(id === active ? changed : edits[id] !== undefined) && <EditedNote text={edited} />}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            {custom.length > 0 && (
              <>
                <DropdownMenuLabel>{t(($) => $.settings.shortcuts.profiles.saved)}</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={active} onValueChange={choose}>
                  {custom.map((profile) => (
                    <DropdownMenuRadioItem key={profile.id} value={profile.id}>
                      <span className="truncate">{profile.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </>
            )}
            <DropdownMenuItem onSelect={() => roomForProfile() && setNaming("new")}>
              <CopyPlus aria-hidden className="size-4" />
              {t(($) => $.settings.shortcuts.profiles.saveAs)}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t(($) => $.settings.shortcuts.profiles.import)}</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => void importFile()}>
              <FileJson aria-hidden className="size-4" />
              {t(($) => $.settings.shortcuts.profiles.importFile)}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => roomForProfile() && setImporting({ file: null })}>
              <VsCodeBrandIcon className="size-4" />
              {t(($) => $.settings.shortcuts.profiles.importVscode)}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {changed && (
              <DropdownMenuItem onSelect={() => void undoChanges()}>
                <RotateCcw aria-hidden className="size-4" />
                {t(($) => $.settings.shortcuts.profiles.undoChanges)}
              </DropdownMenuItem>
            )}
            {!preset && (
              <DropdownMenuItem onSelect={() => setNaming("rename")}>
                <PencilLine aria-hidden className="size-4" />
                {t(($) => $.settings.shortcuts.profiles.rename)}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => void exportKeymapProfile()}>
              <Download aria-hidden className="size-4" />
              {t(($) => $.settings.shortcuts.profiles.export)}
            </DropdownMenuItem>
            {!preset && (
              <DropdownMenuItem onSelect={() => void remove()}>
                <Trash2 aria-hidden className="size-4" />
                {t(($) => $.settings.shortcuts.profiles.delete)}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="text-sm font-medium" aria-hidden data-testid="keymap-profile-label">
          {label}
        </span>
      </div>
      {naming && <ProfileNameDialog naming={naming} onClose={() => setNaming(null)} />}
      {importing && (
        <Suspense fallback={null}>
          <VscodeImportDialog file={importing.file} onClose={() => setImporting(null)} />
        </Suspense>
      )}
    </>
  );
}
