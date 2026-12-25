import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileJson } from "lucide-react";
import { KeyChips } from "@/components/settings/shortcuts/KeyActionRow";
import { keyActionLabel } from "@/components/settings/shortcuts/key-labels";
import { announceImported, importKeymapFile, type PickedVscodeFile } from "@/components/settings/shortcuts/profile-files";
import { Button } from "@/components/ui/button";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState, LoadingState } from "@/components/ui/empty";
import { EmptyArt } from "@/components/ui/empty-art";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { actionId } from "@/lib/keymap-conflicts";
import { logError } from "@/lib/log";
import { findVscodeKeybindings, type VscodeEditor } from "@/lib/settings-file/native";
import { isVscodeKeybindings, parseJsonWithComments, readVscodeKeybindings, type VscodeImport } from "@/lib/vscode-keybindings";
import { useKeymapProfileStore } from "@/store/keymap-profiles";

interface Source {
  readonly name: string;
  readonly read: VscodeImport;
}

interface Found {
  readonly sources: readonly Source[];
  // Installed editors whose own keys nobody has changed.
  readonly untouched: readonly string[];
}

function sourceFrom(name: string, text: string): Source | null {
  try {
    const rules = parseJsonWithComments(text);
    if (!isVscodeKeybindings(rules) || rules.length === 0) return null;
    return { name, read: readVscodeKeybindings(rules) };
  } catch {
    return null;
  }
}

function foundIn(editors: readonly VscodeEditor[]): Found {
  const sources: Source[] = [];
  const untouched: string[] = [];
  for (const { name, files } of editors) {
    const own = files.flatMap(({ profile, text }) => sourceFrom(profile ? `${name} · ${profile}` : name, text) ?? []);
    if (own.length === 0) untouched.push(name);
    sources.push(...own);
  }
  return { sources, untouched };
}

function fromFile(file: PickedVscodeFile): Found {
  return { sources: [{ name: file.name, read: readVscodeKeybindings(file.rules) }], untouched: [] };
}

function Preview({ read }: Readonly<{ read: VscodeImport }>) {
  const { t } = useTranslation(["settings"]);
  return (
    <div className="max-h-[min(24rem,45vh)] overflow-y-auto rounded-lg border bg-card">
      {read.imported.length === 0 && (
        <p className="p-3 text-sm text-muted-foreground">{t(($) => $.settings.shortcuts.vscode.nothing)}</p>
      )}
      <ul className="divide-y">
        {read.imported.map(({ action, key }) => (
          <li key={actionId(action)} className="flex min-h-11 items-center justify-between gap-4 px-3 py-2 text-sm">
            <span className="min-w-0 break-words">{keyActionLabel(action)}</span>
            {key ? (
              <KeyChips keys={[key]} />
            ) : (
              <span className="text-xs text-muted-foreground">
                {t(($) => $.settings.shortcuts.application.unbound)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {read.skipped.length > 0 && (
        <div className={read.imported.length > 0 ? "border-t" : undefined}>
          <CollapsibleSection
            id="vscode-skipped"
            variant="row"
            headingLevel="h3"
            title={t(($) => $.settings.shortcuts.vscode.skipped, { count: read.skipped.length })}
          >
            <ul className="space-y-1.5 px-3 pb-3 text-xs text-muted-foreground">
              {read.skipped.map(({ key, command, reason }) => (
                <li key={`${key} ${command}`} className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <code className="min-w-0 break-all font-mono text-[0.6875rem] text-foreground">{`${key}  ${command}`}</code>
                  <span>{t(($) => $.settings.shortcuts.vscode.reasons[reason])}</span>
                </li>
              ))}
            </ul>
          </CollapsibleSection>
        </div>
      )}
    </div>
  );
}

/** Shows what a VS Code setup turns into before it becomes a profile. */
export function VscodeImportDialog({ file, onClose }: Readonly<{ file: PickedVscodeFile | null; onClose: () => void }>) {
  const { t } = useTranslation(["common", "settings"]);
  const [found, setFound] = useState<Found | null>(() => (file ? fromFile(file) : null));
  const [chosen, setChosen] = useState(0);

  useEffect(() => {
    if (file) return;
    let current = true;
    findVscodeKeybindings()
      .catch((error: unknown) => {
        void logError("find VS Code keybindings", error);
        return [];
      })
      .then((editors) => {
        if (current) setFound(foundIn(editors));
      });
    return () => {
      current = false;
    };
  }, [file]);

  const source = found?.sources[chosen] ?? null;
  const importable = useMemo(() => source?.read.imported.length ?? 0, [source]);

  const importSource = () => {
    if (!source) return;
    useKeymapProfileStore.getState().add({ name: source.name.replace(/\.json$/iu, ""), ...source.read.source });
    announceImported(source.read.skipped.length);
    onClose();
  };

  const chooseFile = async () => {
    const before = useKeymapProfileStore.getState().active;
    const picked = await importKeymapFile();
    if (picked) {
      setFound(fromFile(picked));
      setChosen(0);
    } else if (useKeymapProfileStore.getState().active !== before) onClose();
  };

  const empty = found && found.sources.length === 0;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl" data-testid="vscode-import">
        <DialogHeader>
          <DialogTitle>{t(($) => $.settings.shortcuts.vscode.title)}</DialogTitle>
          <DialogDescription>{t(($) => $.settings.shortcuts.vscode.description)}</DialogDescription>
        </DialogHeader>
        {!found && <LoadingState label={t(($) => $.common.state.loading)} />}
        {empty && (
          <EmptyState
            icon={<EmptyArt name="shortcuts" />}
            title={
              found.untouched.length > 0
                ? t(($) => $.settings.shortcuts.vscode.untouchedTitle, { name: found.untouched[0] })
                : t(($) => $.settings.shortcuts.vscode.missingTitle)
            }
            description={
              found.untouched.length > 0
                ? t(($) => $.settings.shortcuts.vscode.untouched)
                : t(($) => $.settings.shortcuts.vscode.missing)
            }
          />
        )}
        {source && (
          <div className="flex min-w-0 flex-col gap-3">
            {found && found.sources.length > 1 && (
              <Select value={String(chosen)} onValueChange={(value) => setChosen(Number(value))}>
                <SelectTrigger aria-label={t(($) => $.settings.shortcuts.vscode.source)} data-testid="vscode-import-source">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {found.sources.map(({ name }, index) => (
                    <SelectItem key={name} value={String(index)}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Preview read={source.read} />
          </div>
        )}
        <DialogFooter className="sm:justify-between">
          <Button type="button" variant="ghost" onClick={() => void chooseFile()}>
            <FileJson aria-hidden />
            {t(($) => $.settings.shortcuts.vscode.chooseFile)}
          </Button>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t(($) => $.common.actions.cancel)}
            </Button>
            <Button type="button" disabled={importable === 0} onClick={importSource} data-testid="vscode-import-submit">
              {t(($) => $.settings.shortcuts.vscode.submit)}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
