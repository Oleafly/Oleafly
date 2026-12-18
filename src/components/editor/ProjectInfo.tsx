import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Cloud, Info } from "lucide-react";
import type { DictionaryInfo } from "@oleafly/backend-port";
import type { ProofreadingSurface } from "@oleafly/editor";
import { Button } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  collectProjectInfo,
  type ProjectInfoSnapshot,
} from "@/components/editor/project-info-data";
import { currentLocale } from "@/i18n";
import { EMPTY_DOCUMENT_STATS } from "@/lib/document-stats";
import { focusIsFree } from "@/lib/focus-free";
import { formatNumber } from "@/lib/intl";
import { logError } from "@/lib/log";
import {
  dictionaryLabel,
  effectiveDictionaryLocale,
  isEnglishDictionaryLocale,
  loadDictionaryCatalog,
  normalizeDictionaryLocale,
  subscribeDictionaryCatalog,
} from "@/lib/proofreading/dictionary-catalog";
import { notifyError } from "@/lib/toast";
import { decodeAppError } from "@/lib/app-error";
import { revokeFolderTrust, setProjectDictionaryLocaleCmd } from "@/lib/tauri";
import { Switch } from "@/components/ui/switch";
import { applyShellEscape } from "@/lib/latex-compile-actions";
import { isNotebookEngine } from "@/lib/notebook-engines";
import { cn } from "@/lib/utils";
import { useCollabSettingsLocked, useLiveBackend } from "@/lib/collab-live-bridge";
import {
  overleafLiveSetSetting,
  overleafLiveSettings,
  type OverleafLiveSettings,
  type OverleafSettingChoice,
} from "@/lib/overleaf-live";
import { analysisReasonText } from "@/lib/analysis/reason";
import { useFilesStore } from "@/store/files";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { folderIsReadOnly, folderIsRestricted, useFolderAccessStore } from "@/store/folder-access";
import type { SyncService } from "@/lib/tauri";
import {
  countProofreadingFindings,
  useProofreadingStore,
  type ProofreadingPhase,
  type ProofreadingSurfaceState,
} from "@/store/proofreading";
import { useSettingsStore } from "@/store/settings";
import {
  anchorProjectInfo,
  PROJECT_INFO_OPENER,
  takeProjectInfoOpener,
  useProjectInfoPanelStore,
} from "@/store/project-info-panel";
import { basename } from "@/lib/path-utils";
import {
  useLanguageServiceRuntimeUnavailable,
  useLanguageServiceSetupOffer,
} from "./LanguageServiceRuntimeBoundary";

const APP_SETTING = "__app__";
const NO_BIBLIOGRAPHY = "__none__";

export function SectionLabel({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <p className="px-0.5 pb-1 pt-3 text-[0.625rem] font-medium uppercase tracking-[0.08em] text-muted-foreground/70 first:pt-0">
      {children}
    </p>
  );
}

function StatRow({
  label,
  value,
  indent,
}: Readonly<{
  label: string;
  value: number | string;
  indent?: boolean;
}>) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span
        className={cn(
          "truncate text-muted-foreground",
          indent && "pl-3 text-xs text-muted-foreground/80",
        )}
      >
        {label}
      </span>
      <span className="shrink-0 font-mono text-xs tabular-nums text-foreground">
        {typeof value === "number" ? formatNumber(value) : value}
      </span>
    </div>
  );
}

function useDictionaryCatalog(): DictionaryInfo[] {
  const [entries, setEntries] = useState<DictionaryInfo[]>([]);
  useEffect(() => {
    let live = true;
    const unsubscribe = subscribeDictionaryCatalog((next) => {
      if (live) setEntries(next);
    });
    loadDictionaryCatalog()
      .then((next) => {
        if (live) setEntries(next);
      })
      .catch((error) => void logError("list spelling dictionaries", error));
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);
  return entries;
}

function useEffectiveDictionaryLocale(): string {
  const project = useFilesStore((state) => state.projectDictionaryLocale);
  const global = useSettingsStore((state) => state.dictionaryLocale);
  return effectiveDictionaryLocale({ project, global });
}

function ProofreadingNote({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <p className="pt-1 text-[0.625rem] leading-relaxed text-muted-foreground/70">
      {children}
    </p>
  );
}

function ProofreadingUnavailable({
  phase,
  grammarEnglishOnly,
  missingNote,
}: Readonly<{
  phase: ProofreadingPhase;
  grammarEnglishOnly: boolean;
  missingNote: React.ReactNode;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const unavailableReason = () => {
    if (phase === "too_large") return t(($) => $.editor.proofreading.tooLarge);
    if (phase === "unsupported") {
      return grammarEnglishOnly
        ? t(($) => $.editor.projectInfo.grammarEnglishOnly)
        : t(($) => $.editor.proofreading.unsupported);
    }
    if (phase === "error") return t(($) => $.editor.proofreading.error);
    return t(($) => $.editor.proofreading.unavailable);
  };
  return (
    <>
      <StatRow
        label={t(($) => $.editor.projectInfo.proofreading)}
        value={t(($) => $.editor.projectInfo.proofreadingUnavailable)}
      />
      {phase === "unavailable" && missingNote ? (
        missingNote
      ) : (
        <ProofreadingNote>{unavailableReason()}</ProofreadingNote>
      )}
    </>
  );
}

function ProofreadingFindings({
  status,
  spellcheck,
  grammar,
  grammarEnglishOnly,
  dictionaryMissing,
  missingNote,
  grammarNote,
}: Readonly<{
  status: ProofreadingSurfaceState;
  spellcheck: boolean;
  grammar: boolean;
  grammarEnglishOnly: boolean;
  dictionaryMissing: boolean;
  missingNote: React.ReactNode;
  grammarNote: React.ReactNode;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const { spelling, style } = countProofreadingFindings(status.diagnostics);

  const notChecked = t(($) => $.editor.projectInfo.notChecked);
  const spellingSkipped =
    dictionaryMissing ||
    (status.phase === "partial" && !status.activeDictionaryLocale);

  return (
    <>
      <StatRow label={t(($) => $.editor.projectInfo.issues)} value={status.diagnosticCount} />
      {spellcheck ? (
        <StatRow
          indent
          label={t(($) => $.editor.projectInfo.spelling)}
          value={spellingSkipped ? notChecked : spelling}
        />
      ) : null}
      {grammar ? (
        <StatRow
          indent
          label={t(($) => $.editor.projectInfo.grammarAndStyle)}
          value={grammarEnglishOnly ? notChecked : style}
        />
      ) : null}
      {status.truncated ? (
        <ProofreadingNote>
          {t(($) => $.editor.projectInfo.findingsTruncated)}
        </ProofreadingNote>
      ) : null}
      {missingNote}
      {grammarNote}
    </>
  );
}

function ProofreadingSection({ surface }: Readonly<{ surface: ProofreadingSurface }>) {
  const { t } = useTranslation(["common", "editor"]);
  const status = useProofreadingStore((state) => state[surface]);
  const spellcheck = useSettingsStore((state) => state.spellcheck);
  const grammar = useSettingsStore((state) => state.harper);
  const entries = useDictionaryCatalog();
  const locale = useEffectiveDictionaryLocale();
  const missingEntry =
    spellcheck && status.activeDictionaryLocale !== locale
      ? entries.find(
          (entry) => entry.id === locale && entry.state === "available",
        )
      : undefined;
  const grammarEnglishOnly = grammar && !isEnglishDictionaryLocale(locale);
  const missingNote = missingEntry ? (
    <ProofreadingNote>
      {t(($) => $.editor.projectInfo.dictionaryMissing, {
        name: dictionaryLabel(missingEntry, currentLocale()),
      })}
    </ProofreadingNote>
  ) : null;
  const grammarNote = grammarEnglishOnly ? (
    <ProofreadingNote>
      {t(($) => $.editor.projectInfo.grammarEnglishOnly)}
    </ProofreadingNote>
  ) : null;

  if (!spellcheck && !grammar) {
    return (
      <StatRow
        label={t(($) => $.editor.projectInfo.proofreading)}
        value={t(($) => $.editor.projectInfo.proofreadingOff)}
      />
    );
  }
  if (status.phase === "idle" || status.phase === "loading") {
    return (
      <StatRow
        label={t(($) => $.editor.projectInfo.proofreading)}
        value={t(($) => $.editor.projectInfo.proofreadingChecking)}
      />
    );
  }
  if (status.phase !== "ready" && status.phase !== "partial") {
    return (
      <ProofreadingUnavailable
        phase={status.phase}
        grammarEnglishOnly={grammarEnglishOnly}
        missingNote={missingNote}
      />
    );
  }

  return (
    <ProofreadingFindings
      status={status}
      spellcheck={spellcheck}
      grammar={grammar}
      grammarEnglishOnly={grammarEnglishOnly}
      dictionaryMissing={Boolean(missingEntry)}
      missingNote={missingNote}
      grammarNote={grammarNote}
    />
  );
}

function LanguageRuntimeNotice() {
  const { t } = useTranslation(["intelligence"]);
  const unavailable = useLanguageServiceRuntimeUnavailable();
  if (!unavailable) return null;
  return (
    <div data-testid="language-runtime-unavailable" className="space-y-1.5 pt-3">
      <p className="text-[0.625rem] leading-relaxed text-muted-foreground/70">
        {t(($) => $.intelligence.languageService.runtimeUnavailable)}
      </p>
      <Button
        size="sm"
        variant="outline"
        className="h-6 px-2 text-xs"
        onClick={() => window.location.reload()}
      >
        {t(($) => $.intelligence.languageService.reloadApp)}
      </Button>
    </div>
  );
}

function useLanguageServiceRefusal(): string | null {
  return useProjectAnalysisStore((state) => {
    const service = state.snapshot.languageService;
    if (service.readiness !== "unavailable" || service.failure?.name !== "LanguageServiceExternalServerError") return null;
    return analysisReasonText(service.reason ?? service.failure.reason) ?? service.failure.message;
  });
}

function LanguageServiceRefusalNotice() {
  const refusal = useLanguageServiceRefusal();
  if (!refusal) return null;
  return (
    <p data-testid="language-service-unavailable" className="pt-3 text-[0.625rem] leading-relaxed text-muted-foreground/70">
      {refusal}
    </p>
  );
}

function LanguageSetupNotice() {
  const { t } = useTranslation(["intelligence"]);
  const openSetup = useLanguageServiceSetupOffer();
  const setWordCountOpen = useSettingsStore((state) => state.setWordCountOpen);
  if (!openSetup) return null;
  return (
    <div data-testid="language-service-setup" className="space-y-1.5 pt-3">
      <p className="text-[0.625rem] leading-relaxed text-muted-foreground/70">
        {t(($) => $.intelligence.languageService.setupRequired)}
      </p>
      <Button
        size="sm"
        variant="outline"
        className="h-6 px-2 text-xs"
        onClick={() => {
          setWordCountOpen(false);
          openSetup();
        }}
      >
        {t(($) => $.intelligence.languageService.setUp)}
      </Button>
    </div>
  );
}

function ProjectSpellLanguage() {
  const { t } = useTranslation(["common", "editor"]);
  const projectId = useFilesStore((state) => state.projectId);
  const projectLocale = useFilesStore((state) => state.projectDictionaryLocale);
  const sharedInFolder = useFilesStore((state) => state.manifestHome === "folder");
  const readOnlyFolder = useFolderAccessStore((state) => folderIsReadOnly(state, projectId));
  const sharedViewer = useCollabSettingsLocked(projectId);
  const spellcheck = useSettingsStore((state) => state.spellcheck);
  const entries = useDictionaryCatalog();
  const [busy, setBusy] = useState(false);

  const choose = useCallback(
    async (value: string) => {
      if (!projectId) return;
      setBusy(true);
      try {
        const meta = await setProjectDictionaryLocaleCmd(
          projectId,
          value === APP_SETTING ? null : value,
        );
        if (useFilesStore.getState().projectId !== projectId) return;
        useFilesStore.setState({
          projectDictionaryLocale: meta.dictionary_locale ?? null,
        });
      } catch (error) {
        notifyError(
          "set the spelling language",
          error,
          decodeAppError(error) ? undefined : t(($) => $.editor.projectInfo.spellLanguageFailed),
        );
      } finally {
        setBusy(false);
      }
    },
    [projectId, t],
  );

  if (!spellcheck || !projectId) return null;

  const uiLocale = currentLocale();
  const chosen = projectLocale ? normalizeDictionaryLocale(projectLocale) : null;
  const locked = (sharedInFolder && readOnlyFolder) || sharedViewer;
  const usable = entries.filter(
    (entry) => entry.state !== "available" || entry.id === chosen,
  );
  let hint: string;
  if (sharedViewer) hint = t(($) => $.editor.sharedSettingsViewer);
  else if (locked) hint = t(($) => $.editor.projectInfo.spellLanguageReadOnly);
  else if (sharedInFolder) hint = t(($) => $.editor.projectInfo.spellLanguageFolderHint);
  else hint = t(($) => $.editor.projectInfo.spellLanguageHint);

  return (
    <>
      <SectionLabel>{t(($) => $.editor.projectInfo.spellLanguage)}</SectionLabel>
      <Select
        value={chosen ?? APP_SETTING}
        onValueChange={(value) => void choose(value)}
        disabled={busy || locked}
      >
        <SelectTrigger
          data-testid="project-dictionary-locale"
          aria-label={t(($) => $.editor.projectInfo.spellLanguageAriaLabel)}
          className="h-8 w-full text-xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-[280px]">
          <SelectItem value={APP_SETTING} data-dictionary-id={APP_SETTING}>
            {t(($) => $.editor.projectInfo.spellLanguageAppSetting)}
          </SelectItem>
          {usable.map((entry) => {
            const label =
              entry.state === "available"
                ? t(($) => $.editor.projectInfo.spellLanguageNotDownloaded, {
                    name: dictionaryLabel(entry, uiLocale),
                  })
                : dictionaryLabel(entry, uiLocale);
            return (
              <SelectItem
                key={entry.id}
                value={entry.id}
                data-dictionary-id={entry.id}
                data-label={label}
              >
                {label}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
      <p className="pt-1 text-[0.625rem] leading-relaxed text-muted-foreground/70">
        {hint}
      </p>
    </>
  );
}

function OverleafChoice({
  label,
  ariaLabel,
  testId,
  value,
  options,
  disabled,
  onChoose,
}: Readonly<{
  label: string;
  ariaLabel: string;
  testId: string;
  value: string;
  options: readonly { value: string; label: string }[];
  disabled: boolean;
  onChoose: (value: string) => void;
}>) {
  return (
    <>
      <p className="px-0.5 pb-1 pt-2 text-[0.625rem] text-muted-foreground">{label}</p>
      <Select value={value} onValueChange={onChoose} disabled={disabled}>
        <SelectTrigger data-testid={testId} aria-label={ariaLabel} className="h-8 w-full text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-[280px]">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={option.value === NO_BIBLIOGRAPHY}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

function OverleafProjectSettings() {
  const { t } = useTranslation(["editor"]);
  const projectId = useFilesStore((state) => state.projectId);
  const live = useLiveBackend(
    (state) =>
      projectId !== null &&
      state.projectId === projectId &&
      state.backend === "overleaf" &&
      state.overleaf?.paused === false,
  );
  const [settings, setSettings] = useState<OverleafLiveSettings | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSettings(null);
    if (!live || !projectId) return;
    let current = true;
    overleafLiveSettings(projectId).then(
      (next) => {
        if (current) setSettings(next);
      },
      (error: unknown) => void logError("read the overleaf project settings", error),
    );
    return () => {
      current = false;
    };
  }, [live, projectId]);

  const choose = useCallback(
    async (setting: OverleafSettingChoice, value: string) => {
      if (!projectId) return;
      setBusy(true);
      try {
        await overleafLiveSetSetting(projectId, setting, value);
        const next = await overleafLiveSettings(projectId);
        if (useFilesStore.getState().projectId === projectId) setSettings(next);
      } catch (error) {
        notifyError("change an overleaf project setting", error, t(($) => $.editor.projectInfo.overleafFailed));
      } finally {
        setBusy(false);
      }
    },
    [projectId, t],
  );

  if (!live || !settings) return null;
  const locked = busy || !settings.canChange;
  const bibliographies = settings.bibliographies.map((path) => ({ value: path, label: path }));
  if (!settings.bibliography) {
    bibliographies.unshift({ value: NO_BIBLIOGRAPHY, label: t(($) => $.editor.projectInfo.bibliographyNone) });
  }
  return (
    <div data-testid="overleaf-project-settings">
      <SectionLabel>{t(($) => $.editor.projectInfo.onOverleaf)}</SectionLabel>
      {settings.images.length > 0 ? (
        <OverleafChoice
          label={t(($) => $.editor.projectInfo.texLive)}
          ariaLabel={t(($) => $.editor.projectInfo.texLiveAriaLabel)}
          testId="overleaf-tex-live"
          value={settings.image ?? ""}
          options={settings.images.map((image) => ({ value: image.name, label: image.description }))}
          disabled={locked}
          onChoose={(value) => void choose("image", value)}
        />
      ) : null}
      {bibliographies.length > 0 ? (
        <OverleafChoice
          label={t(($) => $.editor.projectInfo.bibliography)}
          ariaLabel={t(($) => $.editor.projectInfo.bibliographyAriaLabel)}
          testId="overleaf-bibliography"
          value={settings.bibliography ?? NO_BIBLIOGRAPHY}
          options={bibliographies}
          disabled={locked}
          onChoose={(value) => void choose("bibliography", value)}
        />
      ) : null}
      <p className="pt-1 text-[0.625rem] leading-relaxed text-muted-foreground/70">
        {settings.canChange
          ? t(($) => $.editor.projectInfo.overleafHint)
          : t(($) => $.editor.projectInfo.overleafReadOnly)}
      </p>
    </div>
  );
}

function FolderSyncNote() {
  const { t } = useTranslation(["shell"]);
  const projectId = useFilesStore((state) => state.projectId);
  const service = useFolderAccessStore((state) =>
    state.projectId === projectId ? (state.status?.synced_with ?? null) : null,
  );
  if (!service) return null;
  const names: Record<Exclude<SyncService, "cloud_storage">, string> = {
    icloud_drive: t(($) => $.shell.openedFolder.sync.services.icloud_drive),
    one_drive: t(($) => $.shell.openedFolder.sync.services.one_drive),
    dropbox: t(($) => $.shell.openedFolder.sync.services.dropbox),
    google_drive: t(($) => $.shell.openedFolder.sync.services.google_drive),
    box: t(($) => $.shell.openedFolder.sync.services.box),
  };
  const line =
    service === "cloud_storage"
      ? t(($) => $.shell.openedFolder.sync.cloudStorage)
      : t(($) => $.shell.openedFolder.sync.syncsWith, { service: names[service] });
  return (
    <p
      data-testid="project-sync-note"
      className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"
    >
      <Cloud aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{line}</span>
    </p>
  );
}

function ProjectCodeSettings() {
  const { t } = useTranslation(["editor"]);
  const projectId = useFilesStore((state) => state.projectId);
  const engine = useFilesStore((state) => state.engine);
  const allowed = useFilesStore((state) => state.engine.allow_shell_escape);
  const restricted = useFolderAccessStore((state) => folderIsRestricted(state, projectId));
  const trustedFolder = useFolderAccessStore(
    (state) => state.projectId === projectId && state.trust?.source === "folder",
  );
  const trusting = useFolderAccessStore((state) => state.trusting !== null);
  const grant = useFolderAccessStore((state) => state.grant);
  const refreshTrust = useFolderAccessStore((state) => state.refreshTrust);
  const [saving, setSaving] = useState(false);
  if (!projectId || !(isNotebookEngine(engine) || engine.id === "latexmk")) return null;
  const toggle = async (next: boolean) => {
    setSaving(true);
    try {
      await applyShellEscape(next, { recompile: next });
    } finally {
      setSaving(false);
    }
  };
  const stopTrusting = async () => {
    try {
      await revokeFolderTrust(projectId);
    } catch (error) {
      notifyError("stop trusting the folder", error);
    }
    await refreshTrust(projectId);
    await useFilesStore.getState().refreshEngine();
  };
  return (
    <div data-testid="project-code-settings">
      <SectionLabel>{t(($) => $.editor.projectInfo.code.title)}</SectionLabel>
      <div className="flex items-center justify-between gap-2 py-1.5">
        <label htmlFor="project-run-code" className="text-xs text-foreground">
          {t(($) => $.editor.projectInfo.code.run)}
        </label>
        <Switch
          id="project-run-code"
          checked={allowed && !restricted}
          disabled={saving || restricted}
          onCheckedChange={(next) => void toggle(next)}
        />
      </div>
      <p className="text-[0.625rem] leading-relaxed text-muted-foreground">
        {restricted ? t(($) => $.editor.projectInfo.code.restrictedHint) : t(($) => $.editor.projectInfo.code.hint)}
      </p>
      {restricted ? (
        <Button size="xs" variant="outline" className="mt-1.5" disabled={trusting} onClick={() => void grant("folder")}>
          {t(($) => $.editor.projectInfo.code.trust)}
        </Button>
      ) : null}
      {trustedFolder ? (
        <Button size="xs" variant="ghost" className="mt-1.5 px-1" onClick={() => void stopTrusting()}>
          {t(($) => $.editor.projectInfo.code.stopTrusting)}
        </Button>
      ) : null}
    </div>
  );
}

export function ProjectInfoContent({
  snapshot,
  surface,
}: Readonly<{
  snapshot: ProjectInfoSnapshot | null;
  surface: ProofreadingSurface;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const activePath = useFilesStore((state) => state.activePath);
  const stats = snapshot?.stats ?? EMPTY_DOCUMENT_STATS;

  let rootSummary: string;
  if (!snapshot) {
    rootSummary = t(($) => $.editor.projectInfo.counting);
  } else if (snapshot.fileCount > 1) {
    rootSummary = t(($) => $.editor.projectInfo.fileSummary, {
      count: snapshot.fileCount,
      root: basename(snapshot.root),
    });
  } else {
    rootSummary = basename(snapshot.root);
  }

  return (
    <>
      <p className="text-sm font-semibold text-foreground">{t(($) => $.editor.projectInfo.heading)}</p>
      <p className="mt-0.5 truncate text-xs text-muted-foreground">{rootSummary}</p>
      <FolderSyncNote />

      {snapshot ? (
        <>
          <SectionLabel>{t(($) => $.editor.projectInfo.document)}</SectionLabel>
          <div className="divide-y divide-border/60">
            <StatRow label={t(($) => $.editor.projectInfo.words)} value={stats.words} />
            <StatRow indent label={t(($) => $.editor.projectInfo.inText)} value={stats.wordsInText} />
            <StatRow indent label={t(($) => $.editor.projectInfo.inHeaders)} value={stats.wordsInHeaders} />
            <StatRow indent label={t(($) => $.editor.projectInfo.outsideText)} value={stats.wordsOutsideText} />
            <StatRow label={t(($) => $.editor.projectInfo.headers)} value={stats.headers} />
            <StatRow label={t(($) => $.editor.projectInfo.figures)} value={stats.figures} />
            <StatRow label={t(($) => $.editor.projectInfo.mathInline)} value={stats.mathInline} />
            <StatRow label={t(($) => $.editor.projectInfo.mathDisplayed)} value={stats.mathDisplayed} />
            <StatRow label={t(($) => $.editor.projectInfo.characters)} value={stats.characters} />
            <StatRow label={t(($) => $.editor.projectInfo.lines)} value={stats.lines} />
            {snapshot.selectionWords !== null ? (
              <StatRow label={t(($) => $.editor.projectInfo.selection)} value={snapshot.selectionWords} />
            ) : null}
          </div>
          {snapshot.unreadable.length > 0 ? (
            <p className="pt-2 text-[0.625rem] leading-relaxed text-amber-600 dark:text-amber-400">
              {t(($) => $.editor.projectInfo.unreadable, {
                count: snapshot.unreadable.length,
              })}
            </p>
          ) : null}

          <SectionLabel>
            {activePath
              ? t(($) => $.editor.projectInfo.proofreadingForFile, { name: basename(activePath) })
              : t(($) => $.editor.projectInfo.proofreading)}
          </SectionLabel>
          <div className="divide-y divide-border/60">
            <ProofreadingSection surface={surface} />
          </div>
          <ProjectSpellLanguage />
          <ProjectCodeSettings />
          <OverleafProjectSettings />
          <LanguageSetupNotice />
          <LanguageServiceRefusalNotice />
          <LanguageRuntimeNotice />
        </>
      ) : (
        <div className="py-6 text-center text-xs text-muted-foreground/70">
          {t(($) => $.editor.projectInfo.countingDocument)}
        </div>
      )}
    </>
  );
}

const NO_SNAPSHOT: ProjectInfoSnapshot = {
  root: "",
  fileCount: 0,
  unreadable: [],
  stats: EMPTY_DOCUMENT_STATS,
  selectionWords: null,
};

export function ProjectInfoPanel({ surface }: Readonly<{ surface: ProofreadingSurface }>) {
  const [snapshot, setSnapshot] = useState<ProjectInfoSnapshot | null>(null);
  useEffect(() => {
    let live = true;
    void collectProjectInfo()
      .then((next) => {
        if (live) setSnapshot(next);
      })
      .catch(() => {
        if (live) setSnapshot(NO_SNAPSHOT);
      });
    return () => {
      live = false;
    };
  }, []);
  return <ProjectInfoContent snapshot={snapshot} surface={surface} />;
}

function returnFocusToOpener(event: Event) {
  const opener = takeProjectInfoOpener();
  if (!opener) return;
  event.preventDefault();
  if (focusIsFree()) opener.focus();
}

function changeToolbarPanel(open: boolean) {
  const panel = useProjectInfoPanelStore.getState();
  if (open) panel.show("toolbar");
  else panel.close("toolbar");
}

export function ProjectInfoButton({ surface }: Readonly<{ surface: ProofreadingSurface }>) {
  const { t } = useTranslation(["common", "editor"]);
  const open = useProjectInfoPanelStore((state) => state.place === "toolbar");
  const shows = useProjectInfoPanelStore((state) => state.shows);
  const setupOffered = useLanguageServiceSetupOffer() !== null;
  const refused = useLanguageServiceRefusal() !== null;
  useEffect(() => () => useProjectInfoPanelStore.getState().close("toolbar"), []);

  return (
    <Popover
      ariaLabel={t(($) => $.editor.projectInfo.trigger)}
      align="right"
      closeOnClick={false}
      className="w-64 p-3"
      open={open}
      onOpenChange={changeToolbarPanel}
      onCloseAutoFocus={returnFocusToOpener}
      ignoreOutside={PROJECT_INFO_OPENER}
      trigger={
        <span ref={anchorProjectInfo} className="relative inline-flex">
          <Info className="size-4" />
          {setupOffered || refused ? (
            <span
              data-testid="project-info-setup-marker"
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-primary"
            />
          ) : null}
        </span>
      }
    >
      <ProjectInfoPanel key={shows} surface={surface} />
    </Popover>
  );
}
