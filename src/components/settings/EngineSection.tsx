import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CircleArrowDown, Cpu, FolderOpen, HardDrive, Info, Trash2 } from "lucide-react";
import { installPhaseLabel, useEngineStore } from "@/store/engine";
import {
  sectionDiffersFromDefaults,
  useSettingsStore,
  type DefaultLatexEngine,
} from "@/store/settings";
import { LatexCompileSettings, resetLatexCompiling, useLatexCompileChanged } from "./LatexCompileSettings";
import { TexPackagesSection } from "./TexPackagesSection";
import {
  hasPandoc,
  removeUnusedTinymistDownloads,
  setCustomTexFolder,
  setTexDistribution,
  type TexDistribution,
  type TypstSource,
  type TypstToolchainStatus,
  type TypstVersionEntry,
} from "@/lib/tauri";
import { notifyError, toast } from "@/lib/toast";
import { pickOpenPath } from "@/lib/native-file-dialog";
import { describeError } from "@/lib/app-error";
import { useDisplayPath } from "@/lib/display-path";
import { SettingsPath } from "@/components/settings/SettingsPath";
import { ensurePandoc } from "@/features/pandoc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Tooltip } from "@/components/ui/tooltip";
import { ResetToDefaults } from "@/components/settings/ResetToDefaults";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { i18n } from "@/i18n";
import { formatDate, formatList, formatNumber } from "@/lib/intl";
import { SELECTED_BORDER } from "@/components/ui/selected-border";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";
import { SectionHeading } from "@/components/ui/section-heading";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { formatDownloadSize } from "@/lib/download-size";
import {
  TYPST_SETTINGS_TARGET,
  typstInstallBusy,
  typstInstallLabel,
  typstInstallPercent,
  useTypstToolchainStore,
} from "@/store/typst-toolchain";
import { COMPILER_OPTIONS_SETTINGS_TARGET } from "@/store/compiler-options";
import { useFilesStore } from "@/store/files";
import { openTypstUpgrade } from "@/components/typst-upgrade/open";
import { newerInstalledTypstVersions, projectTypstVersion } from "@/components/typst-upgrade/versions";
import { CheckBadge } from "@/components/ui/check-badge";
import { NotebookEngineTab } from "@/components/settings/NotebookEngineTab";
import { useSettingsTab } from "@/components/settings/use-settings-tab";
import { NOTEBOOK_TOOL_LABELS, notebookToolForSettingsTarget } from "@/store/notebook-toolchain";

const ENGINE_CHOICES: DefaultLatexEngine[] = ["tectonic", "latexmk"];

function distroTooltip(distro: TexDistribution, binDir: string): string {
  const tools = [distro.latexmk && "latexmk", distro.tlmgr && "tlmgr"].filter(
    (tool): tool is string => typeof tool === "string",
  );
  return tools.length > 0
    ? i18n.t(($) => $.settings.engine.distributions.rowTooltip, {
        tools: formatList(tools),
        binDir,
      })
    : i18n.t(($) => $.settings.engine.distributions.rowTooltipNoTools, { binDir });
}

function MarkdownEngineTab() {
  const { t } = useTranslation(["common", "settings"]);
  const [pandoc, setPandoc] = useState<"checking" | "ready" | "missing" | "installing">("checking");
  const refresh = useCallback(async () => {
    try {
      setPandoc((await hasPandoc()) ? "ready" : "missing");
    } catch {
      setPandoc("missing");
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const install = async () => {
    setPandoc("installing");
    const ok = await ensurePandoc({ notify: true });
    setPandoc(ok ? "ready" : "missing");
  };
  return (
    <>
      <div className="flex items-center gap-1.5">
        <SectionHeading>
          {t(($) => $.settings.engine.markdown.heading)}
        </SectionHeading>
        <Tooltip
          wide
          side="right"
          label={t(($) => $.settings.engine.markdown.tooltip)}
        >
          <Info className="size-3.5 cursor-help text-muted-foreground/60 hover:text-muted-foreground" />
        </Tooltip>
      </div>
      <div
        className={cn(
          "rounded-lg border bg-card p-3",
          pandoc === "ready" && SELECTED_BORDER,
        )}
        data-testid="markdown-engine-pandoc"
      >
        <div className="flex items-center gap-2">
          <Cpu className="size-4 text-muted-foreground" />
          <span className="text-sm">{"pandoc"}</span>
          {pandoc === "ready" && <CheckBadge />}
          {pandoc === "missing" && (
            <Button type="button" size="sm" variant="secondary" className="ml-auto h-7" onClick={() => void install()}>
              {t(($) => $.settings.engine.markdown.repair)}
            </Button>
          )}
          {pandoc === "installing" && (
            <span className="ml-auto text-xs text-muted-foreground">
              {t(($) => $.settings.engine.markdown.downloading)}
            </span>
          )}
        </div>
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">
          {pandoc === "checking" && t(($) => $.settings.engine.markdown.status.checking)}
          {pandoc === "ready" && t(($) => $.settings.engine.markdown.status.ready)}
          {pandoc === "missing" && t(($) => $.settings.engine.markdown.status.missing)}
          {pandoc === "installing" && t(($) => $.settings.engine.markdown.status.installing)}
        </p>
      </div>
      <div className={cn("rounded-lg border bg-card p-3", SELECTED_BORDER)}>
        <div className="flex items-center gap-2">
          <Cpu className="size-4 text-muted-foreground" />
          <span className="text-sm">{t(($) => $.settings.engine.choices.tectonic.name)}</span>
          <CheckBadge />
        </div>
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">
          {t(($) => $.settings.engine.markdown.tectonicDetail)}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(($) => $.settings.engine.markdown.note)}
      </p>
    </>
  );
}

const ENGINE_TABS = ["latex", "typst", "markdown", "quarto", "calepin"] as const;

type EngineTab = (typeof ENGINE_TABS)[number];

function engineTabForTarget(target: string | null): EngineTab | null {
  if (target === TYPST_SETTINGS_TARGET) return "typst";
  if (target === COMPILER_OPTIONS_SETTINGS_TARGET) return "latex";
  return notebookToolForSettingsTarget(target);
}

function releaseDate(releasedAt: string | null): string | null {
  if (!releasedAt) return null;
  const time = Date.parse(releasedAt);
  return Number.isFinite(time) ? formatDate(time, { dateStyle: "medium", timeZone: "UTC" }) : null;
}

function typstSourceLabel(source: TypstSource): string {
  if (source === "bundled") return i18n.t(($) => $.settings.engine.typst.versions.source.bundled);
  if (source === "system") return i18n.t(($) => $.settings.engine.typst.versions.source.system);
  return i18n.t(($) => $.settings.engine.typst.versions.source.downloaded);
}

function TypstVersionRow({
  entry,
  status,
}: Readonly<{ entry: TypstVersionEntry; status: TypstToolchainStatus }>) {
  const { t } = useTranslation(["common", "settings"]);
  const install = useTypstToolchainStore((s) => s.install);
  const busy = useTypstToolchainStore((s) => s.busy);
  const installVersion = useTypstToolchainStore((s) => s.installVersion);
  const removeVersion = useTypstToolchainStore((s) => s.removeVersion);
  const installed = entry.sources.length > 0;
  const isDefault = entry.version === status.defaultVersion;
  const held = busy || typstInstallBusy(install, status);
  const installing = install?.version === entry.version ? install : null;
  const details = [
    releaseDate(entry.releasedAt) &&
      t(($) => $.settings.engine.typst.versions.released, { date: releaseDate(entry.releasedAt) }),
    entry.downloadBytes ? formatDownloadSize(entry.downloadBytes) : null,
    installed && entry.tinymistVersion
      ? t(($) => $.settings.engine.typst.versions.tinymist, { version: entry.tinymistVersion })
      : null,
  ].filter((part): part is string => Boolean(part));

  const renderAction = () => {
    if (installing) return null;
    if (entry.sources.includes("downloaded")) {
      const removeLabel = t(($) => $.settings.engine.typst.versions.removeAria, { version: entry.version });
      const removeButton = (
        <Button variant="secondary" size="sm" danger={!isDefault} className={isDefault ? "cursor-not-allowed opacity-50 hover:bg-secondary" : undefined}
          type="button"
          aria-label={removeLabel}
          aria-disabled={isDefault || undefined}
          disabled={!isDefault && held}
          onClick={() => {
            if (!isDefault) void removeVersion(entry.version);
          }}
        >
          <Trash2 className="size-3.5" /> {t(($) => $.common.actions.remove)}
        </Button>
      );
      return isDefault ? (
        <Tooltip wide side="left" label={t(($) => $.settings.engine.typst.versions.removeDefault)}>
          {removeButton}
        </Tooltip>
      ) : (
        removeButton
      );
    }
    if (installed || !entry.inCatalog) return null;
    return (
      <Button variant="secondary" size="sm"
        type="button"
        aria-label={t(($) => $.settings.engine.typst.versions.installAria, { version: entry.version })}
        disabled={held}
        onClick={() => void installVersion(entry.version)}
      >
        <CircleArrowDown className="size-3.5" /> {t(($) => $.settings.engine.typst.versions.install)}
      </Button>
    );
  };

  return (
    <div
      data-testid={`typst-version-row-${entry.version}`}
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-2.5 last:border-b-0"
    >
      <span className="flex w-4 shrink-0 justify-center">
        {installed && (
          <RadioGroupItem
            value={entry.version}
            aria-label={t(($) => $.settings.engine.typst.versions.setDefault, { version: entry.version })}
          />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-sm">{entry.version}</span>
          {isDefault && (
            <Badge variant="primaryGhost" size="sm">
              {t(($) => $.settings.engine.typst.versions.default)}
            </Badge>
          )}
          {entry.sources.map((source) => (
            <Badge key={source} variant={source === "downloaded" ? "success" : "muted"} size="sm">
              {typstSourceLabel(source)}
            </Badge>
          ))}
        </div>
        {details.length > 0 && (
          <p className="truncate text-[0.6875rem] text-muted-foreground">{details.join(" · ")}</p>
        )}
        {installing && (
          <div className="mt-1.5 flex items-center gap-2">
            <Progress
              value={typstInstallPercent(installing) ?? 0}
              className="max-w-48"
              indicatorClassName="bg-primary"
            />
            <span className="shrink-0 text-[0.6875rem] text-muted-foreground">{typstInstallLabel(installing)}</span>
          </div>
        )}
      </div>
      {renderAction()}
    </div>
  );
}

function TypstVersionList() {
  const { t } = useTranslation(["common", "settings"]);
  const status = useTypstToolchainStore((s) => s.status);
  const loadFailed = useTypstToolchainStore((s) => s.loadFailed);
  const busy = useTypstToolchainStore((s) => s.busy);
  const refresh = useTypstToolchainStore((s) => s.refresh);
  const setDefaultVersion = useTypstToolchainStore((s) => s.setDefaultVersion);

  if (!status) {
    if (!loadFailed) {
      return (
        <p className="text-xs text-muted-foreground">
          {t(($) => $.settings.engine.typst.versions.loading)}
        </p>
      );
    }
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground">{t(($) => $.settings.engine.typst.error.load)}</p>
        <Button variant="secondary" size="sm" type="button" onClick={() => void refresh()}>
          {t(($) => $.common.actions.retry)}
        </Button>
      </div>
    );
  }

  return (
    <RadioGroup
      value={status.defaultChoice ?? status.bundledVersion}
      onValueChange={(value) => {
        void setDefaultVersion(value === status.bundledVersion ? null : value);
      }}
      disabled={busy}
      aria-label={t(($) => $.settings.engine.typst.versions.heading)}
      className="gap-0 overflow-hidden rounded-lg border bg-card"
    >
      {status.versions.map((entry) => (
        <TypstVersionRow key={entry.version} entry={entry} status={status} />
      ))}
    </RadioGroup>
  );
}

const TINYMIST_CLEANUP_TOAST = "typst-tinymist-cleanup";
const NO_DOWNLOADS: readonly string[] = [];

function TinymistCleanup() {
  const { t } = useTranslation(["settings"]);
  const unused = useTypstToolchainStore((s) => s.status?.unusedTinymist ?? NO_DOWNLOADS);
  const [removing, setRemoving] = useState(false);
  if (unused.length === 0) return null;

  const remove = async () => {
    setRemoving(true);
    try {
      const status = await removeUnusedTinymistDownloads();
      useTypstToolchainStore.setState({ status, loading: false, loadFailed: false });
      toast.successUnique(
        TINYMIST_CLEANUP_TOAST,
        t(($) => $.settings.engine.typst.languageServer.removed, { count: unused.length }),
      );
    } catch (error) {
      toast.errorUnique(
        TINYMIST_CLEANUP_TOAST,
        t(($) => $.settings.engine.packages.error.withDetail, {
          message: t(($) => $.settings.engine.typst.error.removeTinymist),
          detail: describeError(error),
        }),
      );
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div
      data-testid="typst-tinymist-cleanup"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border bg-card px-3 py-2.5"
    >
      <p className="min-w-0 flex-1 text-[0.6875rem] text-muted-foreground">
        {t(($) => $.settings.engine.typst.languageServer.unused, { count: unused.length })}
      </p>
      <Button variant="secondary" size="sm" danger type="button" disabled={removing} onClick={() => void remove()}>
        <Trash2 className="size-3.5" /> {t(($) => $.settings.engine.typst.languageServer.remove)}
      </Button>
    </div>
  );
}

function TypstUpgradeEntry() {
  const { t } = useTranslation(["settings"]);
  const projectId = useFilesStore((s) => s.projectId);
  const engine = useFilesStore((s) => s.engine);
  const status = useTypstToolchainStore((s) => s.status);
  if (!projectId || engine.id !== "typst") return null;
  const newer = newerInstalledTypstVersions(status, projectTypstVersion(engine, status))[0];
  if (!newer) return null;
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card p-3" data-testid="typst-upgrade-entry">
      <div className="min-w-0 flex-1">
        <p className="text-sm">{t(($) => $.settings.engine.typst.upgrade.heading)}</p>
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">{t(($) => $.settings.engine.typst.upgrade.detail)}</p>
      </div>
      <Button type="button" size="sm" variant="secondary" className="shrink-0" onClick={() => openTypstUpgrade(newer)}>
        {t(($) => $.settings.engine.typst.upgrade.check, { version: newer })}
      </Button>
    </div>
  );
}

function TypstEngineTab() {
  const { t } = useTranslation(["common", "settings"]);
  const status = useTypstToolchainStore((s) => s.status);
  const refresh = useTypstToolchainStore((s) => s.refresh);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const bundledIsDefault = status !== null && status.defaultVersion === status.bundledVersion;

  return (
    <>
      <div className="flex items-center gap-1.5">
        <SectionHeading>
          {t(($) => $.settings.engine.typst.heading)}
        </SectionHeading>
        <Tooltip wide side="right" label={t(($) => $.settings.engine.typst.tooltip)}>
          <Info className="size-3.5 cursor-help text-muted-foreground/60 hover:text-muted-foreground" />
        </Tooltip>
      </div>
      <div
        className={cn("rounded-lg border bg-card p-3", bundledIsDefault && SELECTED_BORDER)}
        data-testid="typst-engine-bundled"
      >
        <div className="flex items-center gap-2">
          <Cpu className="size-4 shrink-0 text-muted-foreground" />
          <span className="text-sm">{t(($) => $.settings.engine.typst.name)}</span>
          {bundledIsDefault && <CheckBadge />}
        </div>
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">
          {t(($) => $.settings.engine.typst.detail)}
        </p>
        {status && (
          <p className="mt-1 font-mono text-[0.625rem] text-muted-foreground/70">{`Typst ${status.bundledVersion}`}</p>
        )}
      </div>
      {status?.system && (
        <div className="rounded-lg border bg-card p-3" data-testid="typst-engine-system">
          <div className="flex items-center gap-2">
            <HardDrive className="size-4 shrink-0 text-muted-foreground" />
            <span className="text-sm">{t(($) => $.settings.engine.typst.system.name)}</span>
          </div>
          <p className="mt-1 text-[0.6875rem] text-muted-foreground">
            {t(($) => $.settings.engine.typst.system.detail, { version: status.system.version })}
          </p>
          <p className="mt-1 font-mono text-[0.625rem] text-muted-foreground/70">{`Typst ${status.system.version}`}</p>
          <p className="mt-1 truncate font-mono text-[0.625rem] text-muted-foreground/70">
            <SettingsPath path={status.system.path} />
          </p>
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <SectionHeading>
          {t(($) => $.settings.engine.typst.versions.heading)}
        </SectionHeading>
        <Tooltip wide side="right" label={t(($) => $.settings.engine.typst.versions.tooltip)}>
          <Info className="size-3.5 cursor-help text-muted-foreground/60 hover:text-muted-foreground" />
        </Tooltip>
      </div>
      <TypstVersionList />
      <TypstUpgradeEntry />
      <TinymistCleanup />
      <p className="text-xs text-muted-foreground">
        {t(($) => $.settings.engine.typst.note)}
      </p>
    </>
  );
}

const NO_DISTRIBUTIONS: TexDistribution[] = [];

export function EngineSection() {
  const { t } = useTranslation(["common", "settings"]);
  const displayPath = useDisplayPath();
  const { info, installing, progress, refresh, refreshPackages, install, cancelInstall, remove } =
    useEngineStore();
  const cancellingInstall = useEngineStore((s) => s.cancellingInstall);
  const defaultLatexEngine = useSettingsStore((s) => s.defaultLatexEngine);
  const setDefaultLatexEngine = useSettingsStore((s) => s.setDefaultLatexEngine);
  const engineChanged = useSettingsStore((s) => sectionDiffersFromDefaults("engine", s));
  const compilingChanged = useLatexCompileChanged();
  const installPhase = useEngineStore((s) => s.installPhase);
  const partialDownloadBytes = useEngineStore((s) => s.partialDownloadBytes);
  const distros = useEngineStore((s) => s.distributions) ?? NO_DISTRIBUTIONS;
  const loadDistributions = useEngineStore((s) => s.loadDistributions);
  const ensureLoaded = useEngineStore((s) => s.ensureLoaded);
  const scrollTarget = useSettingsStore((s) => s.settingsScrollTarget);
  const setScrollTarget = useSettingsStore((s) => s.setSettingsScrollTarget);
  const [tab, setTab] = useSettingsTab("engine", () => engineTabForTarget(scrollTarget) ?? "latex", ENGINE_TABS);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [optionsRevealed, setOptionsRevealed] = useState(0);
  useEffect(() => {
    const target = engineTabForTarget(scrollTarget);
    if (!target) return;
    setTab(target);
    setScrollTarget(null);
    if (scrollTarget === COMPILER_OPTIONS_SETTINGS_TARGET) setOptionsRevealed((count) => count + 1);
  }, [scrollTarget, setScrollTarget, setTab]);

  useEffect(() => {
    void ensureLoaded().then(() => {
      if (!useEngineStore.getState().packagesLoaded) void refreshPackages();
    });
  }, [ensureLoaded, refreshPackages]);

  const seenInfo = useRef(info);
  useEffect(() => {
    if (installing) return;
    const changed = seenInfo.current !== info;
    seenInfo.current = info;
    void loadDistributions(changed);
  }, [installing, info, loadDistributions]);

  const kind = info?.kind ?? "none";
  const canCancelInstall = installing && installPhase !== "packages";

  const applyTexChoice = async (save: () => Promise<unknown>, context: string) => {
    try {
      await save();
      await refresh();
      await refreshPackages();
      await loadDistributions(true);
    } catch (error) {
      notifyError(context, error);
    }
  };

  const chooseDistribution = (binDir: string | null) =>
    applyTexChoice(() => setTexDistribution(binDir), "choose tex distribution");

  const chooseTexFolder = async () => {
    const folder = await pickOpenPath({
      directory: true,
      multiple: false,
      title: t(($) => $.settings.engine.distributions.chooseFolderTitle),
    });
    if (!folder || Array.isArray(folder)) return;
    await applyTexChoice(() => setCustomTexFolder(folder), "choose tex folder");
  };

  const cancelInstallButton = () => (
    <Button variant="secondary" size="xs"
      type="button"
      onClick={() => void cancelInstall()}
      disabled={cancellingInstall}
    >
      {t(($) => $.common.actions.cancel)}
    </Button>
  );

  const tinytexActionLabel = () => {
    if (installing) return installPhaseLabel(installPhase, progress);
    if (partialDownloadBytes > 0) {
      return t(($) => $.settings.engine.tinytex.resume, {
        size: formatNumber(Math.round(partialDownloadBytes / 1_000_000)),
      });
    }
    return t(($) => $.settings.engine.tinytex.download);
  };

  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="flex flex-col gap-5"
    >
      <TabsList scrollable aria-label={t(($) => $.settings.engine.sectionName)} className="self-start">
        <TabsTrigger value="latex" data-testid="engines-tab-latex">LaTeX</TabsTrigger>
        <TabsTrigger value="typst" data-testid="engines-tab-typst">Typst</TabsTrigger>
        <TabsTrigger value="markdown" data-testid="engines-tab-markdown">Markdown</TabsTrigger>
        <TabsTrigger value="quarto" data-testid="engines-tab-quarto">{NOTEBOOK_TOOL_LABELS.quarto}</TabsTrigger>
        <TabsTrigger value="calepin" data-testid="engines-tab-calepin">{NOTEBOOK_TOOL_LABELS.calepin}</TabsTrigger>
      </TabsList>

      <TabsContent value="markdown" className="flex flex-col gap-5">
        <MarkdownEngineTab />
      </TabsContent>

      <TabsContent value="quarto" className="flex flex-col gap-5">
        <NotebookEngineTab tool="quarto" />
      </TabsContent>

      <TabsContent value="calepin" className="flex flex-col gap-5">
        <NotebookEngineTab tool="calepin" />
      </TabsContent>

      <TabsContent value="typst" className="flex flex-col gap-5">
        <TypstEngineTab />
      </TabsContent>

      <TabsContent value="latex" className="flex flex-col gap-5">
      <div className="flex items-center gap-1.5">
        <SectionHeading>
          {t(($) => $.settings.engine.defaultEngine.heading)}
        </SectionHeading>
        <Tooltip
          wide
          side="right"
          label={t(($) => $.settings.engine.defaultEngine.tooltip)}
        >
          <Info className="size-3.5 cursor-help text-muted-foreground/60 hover:text-muted-foreground" />
        </Tooltip>
      </div>

      <div className="flex flex-col gap-2">
        {ENGINE_CHOICES.map((choiceId) => {
          const selected = defaultLatexEngine === choiceId;
          const missing = choiceId === "latexmk" && !info?.latexmk && !info?.phitex;
          const needsPerl =
            choiceId === "latexmk" && info?.latexmk_blocker?.code === "tex.latexmk_needs_perl";
          return (
            <button
              key={choiceId}
              type="button"
              onClick={() => setDefaultLatexEngine(choiceId)}
              className={cn(
                "rounded-lg border p-3 text-left transition-colors hover:bg-accent/50",
                selected && SELECTED_BORDER,
              )}
            >
              <div className="flex items-center gap-2">
                <Cpu className="size-4 text-muted-foreground" />
                <span className="text-sm">{t(($) => $.settings.engine.choices[choiceId].name)}</span>
                {selected && <CheckBadge />}
                {(missing || needsPerl) && (
                  <Badge variant="warning" size="sm" className="ml-auto gap-1">
                    <AlertTriangle className="size-2.5" />{" "}
                    {needsPerl
                      ? t(($) => $.settings.engine.latexmkNeedsPerl)
                      : t(($) => $.settings.engine.latexmkMissing)}
                  </Badge>
                )}
              </div>
              <p className="mt-1 text-[0.6875rem] text-muted-foreground">
                {t(($) => $.settings.engine.choices[choiceId].detail)}
              </p>
              {choiceId === "latexmk" && info?.latexmk && (
                <p className="mt-1 truncate font-mono text-[0.625rem] text-muted-foreground/70"><SettingsPath focusable={false} path={info.latexmk} /></p>
              )}
            </button>
          );
        })}
      </div>

      <LatexCompileSettings revealOptions={optionsRevealed} />

      <div className="flex items-center gap-1.5">
        <SectionHeading>
          {t(($) => $.settings.engine.distributions.heading)}
        </SectionHeading>
        <Tooltip
          wide
          side="right"
          label={t(($) => $.settings.engine.distributions.tooltip)}
        >
          <Info className="size-3.5 cursor-help text-muted-foreground/60 hover:text-muted-foreground" />
        </Tooltip>
      </div>

      <div className="flex flex-col gap-2">
        {distros.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {t(($) => $.settings.engine.distributions.empty)}
          </p>
        )}
        {distros.map((distro) => (
          <div key={distro.bin_dir} className={cn("rounded-lg border bg-card p-3", distro.active && SELECTED_BORDER)}>
            <div className="flex items-center gap-2">
              <HardDrive className="size-4 shrink-0 text-muted-foreground" />
              <span className="text-sm">{distro.label}</span>
              {distro.active && (
                <Tooltip side="right" label={t(($) => $.settings.engine.distributions.inUseTooltip)}>
                  <span className="inline-flex">
                    <CheckBadge />
                    <span className="sr-only">{t(($) => $.settings.engine.distributions.inUse)}</span>
                  </span>
                </Tooltip>
              )}
              <Tooltip wide side="right" label={distroTooltip(distro, displayPath(distro.bin_dir))}>
                <Info className="size-3.5 shrink-0 cursor-help text-muted-foreground/60 hover:text-muted-foreground" />
              </Tooltip>
              {distro.latexmk && (
                <Badge variant={distro.needs_perl ? "warning" : "success"} size="sm">
                  {distro.needs_perl ? t(($) => $.settings.engine.latexmkNeedsPerl) : "latexmk"}
                </Badge>
              )}
              {distro.tlmgr && (
                <Badge variant="muted" size="sm">
                  {"tlmgr"}
                </Badge>
              )}
              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                {distro.preferred && (
                  <Tooltip side="left" label={t(($) => $.settings.engine.distributions.automaticTooltip)}>
                    <Button variant="secondary" size="xs"
                      type="button"
                      onClick={() => void chooseDistribution(null)}
                    >
                      {t(($) => $.settings.engine.distributions.automatic)}
                    </Button>
                  </Tooltip>
                )}
                {!distro.active && distro.latexmk && !distro.needs_perl && (
                  <Button variant="secondary" size="xs"
                    type="button"
                    onClick={() => void chooseDistribution(distro.bin_dir)}
                  >
                    {t(($) => $.settings.engine.distributions.use)}
                  </Button>
                )}
                {distro.kind === "oleafly-tinytex" && info?.tinytex_outdated && (
                  <Button variant="secondary" size="xs"
                    type="button"
                    onClick={() => void install()}
                    disabled={installing}
                  >
                    <CircleArrowDown className="size-3" /> {t(($) => $.settings.engine.tinytex.update)}
                  </Button>
                )}
                {distro.kind === "oleafly-tinytex" && canCancelInstall && cancelInstallButton()}
                {distro.kind === "oleafly-tinytex" && (
                  <Button variant="secondary" size="xs" danger
                    type="button"
                    onClick={() => setConfirmingRemove(true)}
                  >
                    <Trash2 className="size-3" /> {t(($) => $.common.actions.remove)}
                  </Button>
                )}
              </div>
            </div>
            <p className="mt-1 truncate font-mono text-[0.625rem] text-muted-foreground/70"><SettingsPath path={distro.bin_dir} /></p>
          </div>
        ))}
        {!distros.some((d) => d.kind === "oleafly-tinytex") && (
          <div className="rounded-lg border bg-card p-3">
            <div className="flex items-center gap-2">
              <HardDrive className="size-4 shrink-0 text-muted-foreground" />
              <span className="text-sm">{"TinyTeX"}</span>
            </div>
            <p className="mt-1 text-[0.6875rem] leading-relaxed text-muted-foreground">
              {t(($) => $.settings.engine.tinytex.detail)}
            </p>
            {distros.some((distro) => distro.active && distro.complete) && (
              <p className="mt-1 text-[0.6875rem] leading-relaxed text-muted-foreground">
                {t(($) => $.settings.engine.distributions.tinytexChooseHint)}
              </p>
            )}
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => void install()}
                disabled={installing}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-xs text-white hover:opacity-90 disabled:opacity-60"
              >
                {installing ? <Spinner size="sm" /> : <CircleArrowDown className="size-3.5" />}
                {tinytexActionLabel()}
              </button>
              {canCancelInstall && cancelInstallButton()}
            </div>
          </div>
        )}
        <div className="flex items-start gap-3 px-3">
          <p className="min-w-0 flex-1 text-[0.6875rem] leading-relaxed text-muted-foreground">
            {t(($) => $.settings.engine.distributions.chooseFolderHint)}
          </p>
          <Button variant="secondary" size="xs" type="button" className="shrink-0" onClick={() => void chooseTexFolder()}>
            <FolderOpen className="size-3" /> {t(($) => $.settings.engine.distributions.chooseFolder)}
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <SectionHeading>
          {t(($) => $.settings.engine.tagging.heading)}
        </SectionHeading>
        <Tooltip
          wide
          side="right"
          label={t(($) => $.settings.engine.tagging.tooltip)}
        >
          <Info className="size-3.5 cursor-help text-muted-foreground/60 hover:text-muted-foreground" />
        </Tooltip>
      </div>

      <div className="rounded-lg border bg-card p-3">
        <div className="flex items-center gap-2">
          <Cpu className="size-4 shrink-0 text-muted-foreground" />
          <span className="text-sm">{t(($) => $.settings.engine.tagging.status[kind])}</span>
        </div>
        {info?.version && (
          <p className="mt-1 truncate pl-6 font-mono text-[0.6875rem] text-muted-foreground">
            {info.version}
          </p>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {t(($) => $.settings.engine.tagging.hint[kind])}
          </span>
        </div>
      </div>

      <TexPackagesSection />
      </TabsContent>
      <ResetToDefaults
        sectionName={t(($) => $.settings.engine.sectionName)}
        onReset={() => {
          useSettingsStore.getState().resetEnginePreferences();
          resetLatexCompiling();
        }}
        changed={engineChanged || compilingChanged}
      />
      <ConfirmationDialog
        open={confirmingRemove}
        title={t(($) => $.settings.engine.tinytex.removeTitle)}
        description={t(($) => $.settings.engine.tinytex.removeDescription)}
        confirmLabel={t(($) => $.common.actions.remove)}
        destructive
        onConfirm={() => {
          setConfirmingRemove(false);
          void remove();
        }}
        onCancel={() => setConfirmingRemove(false)}
      />
    </Tabs>
  );
}
