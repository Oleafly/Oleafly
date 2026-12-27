import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { ModalShell } from "@/components/ui/modal-shell";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { describeError } from "@/lib/app-error";
import {
  convertLegacyFiles,
  type LegacyGroup,
  type LegacyScan,
  legacyGroups,
  previewLegacyFile,
  scanLegacyFiles,
} from "@/lib/legacy-files";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { type LegacyFileRequest, useLegacyFilesStore } from "@/store/legacy-files";

const SHOWN_FILES = 4;

type Loaded = { state: "loading" } | { state: "failed"; message: string } | { state: "ready"; scan: LegacyScan };

function EncodingGroup({
  projectId,
  group,
  choices,
  encoding,
  onChange,
}: Readonly<{
  projectId: string;
  group: LegacyGroup;
  choices: readonly string[];
  encoding: string;
  onChange: (encoding: string, fits: boolean) => void;
}>) {
  const { t } = useTranslation(["shell"]);
  const [first] = group.files;
  const [sample, setSample] = useState<readonly string[] | null>(first.sample);

  const choose = async (next: string) => {
    onChange(next, false);
    const read = await previewLegacyFile(projectId, first.path, next).catch(() => null);
    setSample(read);
    onChange(next, read !== null);
  };

  const names = group.files.slice(0, SHOWN_FILES).map((file) => file.path).join(", ");
  const more = group.files.length - SHOWN_FILES;
  return (
    <section className="space-y-2 rounded-lg border bg-card p-3" data-testid="legacy-group">
      <div className="flex items-start justify-between gap-4">
        <p className="min-w-0 flex-1 select-text break-words text-xs">
          <span className="font-medium">{names}</span>
          {more > 0 ? <span className="text-muted-foreground"> {t(($) => $.shell.legacyFiles.more, { count: more })}</span> : null}
        </p>
        <Select value={encoding} onValueChange={(next) => void choose(next)}>
          <SelectTrigger aria-label={t(($) => $.shell.legacyFiles.encoding)} className="w-[230px] shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(choices.includes(group.guess) ? choices : [group.guess, ...choices]).map((name) => (
              <SelectItem key={name} value={name}>
                {name in ENCODING_KEYS
                  ? t(($) => $.shell.legacyFiles.names[ENCODING_KEYS[name as keyof typeof ENCODING_KEYS]])
                  : name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {sample === null ? (
        <p role="alert" className="text-xs text-destructive">
          {t(($) => $.shell.legacyFiles.doesNotFit)}
        </p>
      ) : (
        <ul className="max-h-32 space-y-0.5 overflow-y-auto rounded-md bg-muted/40 p-2 font-mono text-xs" data-testid="legacy-sample">
          {[...new Set(sample)].map((line) => (
            <li key={line} dir="auto" className="select-text truncate">
              {line}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const ENCODING_KEYS = {
  "windows-1252": "western",
  "ISO-8859-15": "westernEuro",
  macintosh: "mac",
  "windows-1250": "centralWindows",
  "ISO-8859-2": "central",
  "windows-1251": "cyrillic",
  "KOI8-R": "cyrillicKoi",
  "windows-1253": "greek",
  "windows-1254": "turkish",
  "windows-1255": "hebrew",
  "windows-1256": "arabic",
  Shift_JIS: "japanese",
  "EUC-JP": "japaneseEuc",
  gb18030: "chineseSimplified",
  Big5: "chineseTraditional",
  "EUC-KR": "korean",
  "UTF-16LE": "utf16",
} as const;

function LegacyFilesForm({ request, onClose }: Readonly<{ request: LegacyFileRequest; onClose: () => void }>) {
  const { t } = useTranslation(["common", "shell"]);
  const titleId = useId();
  const descriptionId = useId();
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [chosen, setChosen] = useState<Readonly<Record<string, { encoding: string; fits: boolean }>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { projectId, path } = request;

  useEffect(() => {
    let live = true;
    scanLegacyFiles(projectId, path).then(
      (scan) => {
        if (live) setLoaded({ state: "ready", scan });
      },
      (reason: unknown) => {
        if (live) setLoaded({ state: "failed", message: describeError(reason) });
      },
    );
    return () => {
      live = false;
    };
  }, [path, projectId]);

  const files = loaded.state === "ready" ? loaded.scan.files : [];
  const groups = legacyGroups(files);
  const encodingOf = (group: LegacyGroup) => chosen[group.guess]?.encoding ?? group.guess;
  const ready = files.length > 0 && groups.every((group) => chosen[group.guess]?.fits ?? true);

  const convert = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const done = await convertLegacyFiles(
        projectId,
        groups.flatMap((group) => group.files.map((file) => ({ path: file.path, encoding: encodingOf(group) }))),
      );
      const [failed] = done.failed;
      if (failed) {
        setError(`${failed.path}: ${describeError(failed.message)}`);
        setLoaded({ state: "ready", scan: await scanLegacyFiles(projectId, path) });
        setBusy(false);
        return;
      }
      toast.success(t(($) => $.shell.legacyFiles.converted, { count: done.converted.length }));
      onClose();
      if (useFilesStore.getState().projectId === projectId) await useFilesStore.getState().openFile(path);
    } catch (reason) {
      setError(describeError(reason));
      setBusy(false);
    }
  };

  return (
    <ModalShell
      open
      onClose={onClose}
      closeLabel={t(($) => $.common.actions.cancel)}
      labelledBy={titleId}
      describedBy={descriptionId}
      className="flex max-h-[80vh] w-[40rem] max-w-[92vw] flex-col p-5"
      testId="legacy-files-dialog"
    >
      <h2 id={titleId} className="text-sm font-semibold">
        {t(($) => $.shell.legacyFiles.title, { path })}
      </h2>
      <p id={descriptionId} className="mt-1 text-xs text-muted-foreground">
        {t(($) => $.shell.legacyFiles.description)}
      </p>
      <div className="mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto">
        {loaded.state === "loading" ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner size="sm" aria-hidden />
            {t(($) => $.shell.legacyFiles.reading)}
          </p>
        ) : null}
        {loaded.state === "failed" ? <p role="alert" className="text-xs text-destructive">{loaded.message}</p> : null}
        {loaded.state === "ready" && files.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t(($) => $.shell.legacyFiles.notText)}</p>
        ) : null}
        {loaded.state === "ready"
          ? groups.map((group) => (
              <EncodingGroup
                key={group.guess}
                projectId={projectId}
                group={group}
                choices={loaded.scan.choices}
                encoding={encodingOf(group)}
                onChange={(encoding, fits) => setChosen((current) => ({ ...current, [group.guess]: { encoding, fits } }))}
              />
            ))
          : null}
      </div>
      {error ? <p role="alert" className="mt-3 select-text break-words text-xs text-destructive">{error}</p> : null}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onClose}>
          {t(($) => $.common.actions.cancel)}
        </Button>
        <Button size="sm" disabled={!ready || busy} onClick={() => void convert()} data-testid="legacy-convert">
          {busy ? <Spinner size="sm" aria-hidden /> : null}
          {t(($) => $.shell.legacyFiles.convert)}
        </Button>
      </div>
    </ModalShell>
  );
}

export function LegacyFilesDialog() {
  const request = useLegacyFilesStore((state) => state.request);
  const close = useLegacyFilesStore((state) => state.close);
  if (!request) return null;
  return <LegacyFilesForm key={`${request.projectId}\0${request.path}`} request={request} onClose={close} />;
}
