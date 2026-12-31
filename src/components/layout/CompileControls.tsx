import { useEffect, useEffectEvent, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ChevronDown,
  CircleArrowDown,
  Info,
  Play,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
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
import { Tooltip } from "@/components/ui/tooltip";
import { CompileOfferButton } from "@/components/preview/CompileOfferButton";
import {
  stopTypstLivePreview,
  syncTypstLivePreview,
  useCompileStore,
  type CompileTiming,
  type LivePreviewState,
} from "@/store/compile";
import { engineSwitchToastKey, useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import { effectiveMainDocMissing, insideQuartoProject, useCompileTarget, type CompileTarget } from "@/lib/tex-root";
import { projectEngineLabel } from "@/components/library/project-search";
import { changeMainDocument } from "@/store/main-document";
import { useCompileRootStore } from "@/store/compile-root";
import { folderIsRestricted, useFolderAccessStore } from "@/store/folder-access";
import { useCollabSettingsLocked, useProjectFilling } from "@/lib/collab-live-bridge";
import type { DocumentEngineDescriptor, TexFlavor, TypstToolchainStatus } from "@/lib/tauri";
import type { LatexBuild, TypstOptionsDescriptor } from "@oleafly/backend-port";
import { typstSupports, type TypstOptionsUpdate } from "@/lib/typst-options";
import { applyTypstCompileOptions, chooseTypstVariant } from "@/lib/typst-compile-actions";
import { applyShellEscape, chooseLatexRecipe, offerTexSetupAfterSwitch } from "@/lib/latex-compile-actions";
import { useBuildRecipesStore } from "@/store/build-recipes";
import { openCompilerOptionsSettings } from "@/store/compiler-options";
import { isCalepinEngine, isNotebookEngine, runsDocumentCode } from "@/lib/notebook-engines";
import { openNotebookToolSettings, useNotebookToolchainStore } from "@/store/notebook-toolchain";
import { recompileWithPreview, showPreviewPane, subscribeCompileOptionsRequests } from "@/lib/compile-preview";
import { type LiveObstacle, type LiveOffer, useLiveOffer } from "@/features/live-pages/availability";
import { formatBytes } from "@/lib/format-bytes";
import { COMPILER_NAMES } from "@/lib/tex-compilers";
import { useStopOnErrorStore } from "@/store/stop-on-error";
import { activeTypstVariant, useTypstVariantStore } from "@/store/typst-variant";
import { cn } from "@/lib/utils";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { useShortcutKey } from "@/store/shortcuts";
import { compileSettingsForEngine } from "@/lib/document-engine";
import { E2E_HOOKS } from "@/lib/e2e-flags";
import { useCoauthorsChangedSince } from "@/lib/live-file-mirror";
import { logError } from "@/lib/log";
import { notifyError, toast } from "@/lib/toast";
import { decodeAppError, describeError } from "@/lib/app-error";
import { Spinner } from "@/components/ui/spinner";
import {
  installedTypstVersions,
  useTypstToolchainFor,
  useTypstToolchainStore,
} from "@/store/typst-toolchain";

function texRootTooltip(
  t: TFunction<["shell"]>,
  reason: CompileTarget["reason"],
  path: string,
  file: string,
): string {
  if (reason === "format") {
    return t(($) => $.shell.compile.texRootFormat, { path, format: projectEngineLabel({ engine: "", main_doc: path }) });
  }
  if (reason === "document") return t(($) => $.shell.compile.texRootDocument, { path });
  if (reason === "standalone") return t(($) => $.shell.compile.texRootStandalone, { path });
  if (reason === "include") return t(($) => $.shell.compile.texRootInclude, { path, file });
  return t(($) => $.shell.compile.texRootOverride, { path, file });
}

function compileBlockedReason(t: TFunction<["shell"]>, noMainDocument: boolean, filling: boolean): string | null {
  if (noMainDocument) return t(($) => $.shell.openedFolder.noMain);
  if (filling) return t(($) => $.shell.compile.filling);
  return null;
}

function useCompileTargetNote(t: TFunction<["shell"]>): string | null {
  const [mainDoc, overriddenBy, reason] = useCompileTarget(
    (target) => [target.mainDoc, target.overriddenBy, target.reason] as const,
  );
  return overriddenBy === null ? null : texRootTooltip(t, reason, mainDoc, overriddenBy);
}

function BrokenTexRootWarning() {
  const { t } = useTranslation(["shell"]);
  const [brokenIn, brokenTarget, brokenReason] = useCompileTarget(
    (target) =>
      [
        target.brokenRoot?.declaredIn ?? null,
        target.brokenRoot?.target ?? null,
        target.brokenRoot?.reason ?? null,
      ] as const,
  );
  if (brokenIn === null) return null;
  const details = { file: brokenIn, target: brokenTarget };
  return (
    <Tooltip
      label={
        brokenReason === "not_tex"
          ? t(($) => $.shell.compile.texRootNotTex, details)
          : t(($) => $.shell.compile.texRootBroken, details)
      }
    >
      <span
        data-testid="tex-root-broken"
        className="flex max-w-40 items-center gap-1 truncate text-xs text-amber-600 dark:text-amber-400"
      >
        <AlertTriangle className="size-3.5 shrink-0" />
        <span className="truncate">{t(($) => $.shell.compile.texRootLabel)}</span>
      </span>
    </Tooltip>
  );
}

function TypstLivePreviewSync() {
  useEffect(syncTypstLivePreview, []);
  return null;
}

function TypstLivePreviewKeeper() {
  const projectId = useFilesStore((s) => s.projectId);
  const typst = useFilesStore((s) => s.engine.id === "typst");
  const typstMissing = useFilesStore((s) => s.engine.typst_missing ?? null);
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  useEffect(() => () => stopTypstLivePreview(), []);
  return <TypstLivePreviewSync key={JSON.stringify([projectId, typst, typstMissing, engineLoaded])} />;
}

export function CompileControls({ iconOnly = false }: Readonly<{ iconOnly?: boolean }> = {}) {
  const projectId = useFilesStore((s) => s.projectId);
  const detached = usePreviewDetachedStore((s) => projectId !== null && s.projectId === projectId);
  const engine = useFilesStore((s) => s.engine);
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  const setEngine = useFilesStore((s) => s.setEngine);
  const viewMode = useSettingsStore((s) => s.viewMode);
  const stopCompile = useCompileStore((s) => s.stopCompile);
  const autoCompile = useCompileStore((s) => s.autoCompile);
  const liveChosen = useCompileStore((s) => s.live);
  const setCompileTiming = useCompileStore((s) => s.setCompileTiming);
  const live = useLiveOffer();
  const compileMode = useCompileStore((s) => s.compileMode);
  const setCompileMode = useCompileStore((s) => s.setCompileMode);
  const checkSyntaxBeforeCompile = useCompileStore(
    (s) => s.checkSyntaxBeforeCompile,
  );
  const setCheckSyntaxBeforeCompile = useCompileStore(
    (s) => s.setCheckSyntaxBeforeCompile,
  );
  const stopOnErrorByDefault = useCompileStore((s) => s.stopOnFirstError);
  const stopOnFirstError = useStopOnErrorStore((s) => (projectId ? (s.selections[projectId] ?? null) : null));
  const chooseStopOnError = useStopOnErrorStore((s) => s.select);
  const status = useCompileStore((s) => s.status);
  const compileRevision = useCompileStore(
    (s) => s.lastCompileCheckpoint?.outputRevision ?? 0,
  );
  const { t } = useTranslation(["shell"]);
  const targetNote = useCompileTargetNote(t);
  const noMainDocument = useCompileTarget(effectiveMainDocMissing);
  const followOpenFile = useCompileRootStore((s) => s.followOpenFile);
  const setFollowOpenFile = useCompileRootStore((s) => s.setFollowOpenFile);
  const systemTexLocked = useFolderAccessStore((s) => folderIsRestricted(s, projectId));
  const grantTrust = useFolderAccessStore((s) => s.grant);
  const setTypstVersion = useFilesStore((s) => s.setTypstVersion);
  const sharedSettingsLocked = useCollabSettingsLocked(projectId);
  const filling = useProjectFilling(projectId);
  const lastCompiledAt = useCompileStore((s) => s.lastCompiledAt);
  const coauthorsChanged = useCoauthorsChangedSince(projectId, lastCompiledAt);
  const typstToolchain = useTypstToolchainFor(engine);
  const wholeProject = useFilesStore((s) => s.engine.id === "quarto" && insideQuartoProject(s.tree, s.mainDoc));
  const typstSelections = useTypstVariantStore((s) => s.selections);
  const refreshTypstToolchain = useTypstToolchainStore((s) => s.refresh);
  const livePreview = useCompileStore((s) => s.livePreview);
  const openBuildRecipes = useBuildRecipesStore((s) => s.open);
  const successOffer = useCompileStore((s) => s.status === "success" && s.offer?.kind === "engine-gap");
  const switchEngine: typeof setEngine = async (...selection) => {
    await setEngine(...selection);
    if (selection[0] === "latexmk") await offerTexSetupAfterSwitch();
  };
  return <>
    <BrokenTexRootWarning />
    <TypstLivePreviewKeeper />
    {(viewMode === "editor" || detached || successOffer) && <CompileOfferButton placement="toolbar" />}
    <CompileControlsView
      iconOnly={iconOnly}
      wholeProject={wholeProject}
      targetNote={targetNote}
      blockedReason={compileBlockedReason(t, noMainDocument, filling)}
      systemTexLocked={systemTexLocked}
      sharedSettingsLocked={sharedSettingsLocked}
      coauthorsChanged={coauthorsChanged}
      onTrustForSystemTex={() => void grantTrust("folder")}
      engine={engine}
      engineLoaded={engineLoaded}
      setEngine={switchEngine}
      stopCompile={stopCompile}
      timing={liveChosen ? "live" : autoCompile ? "auto" : "manual"}
      setTiming={(timing) => {
        setCompileTiming(timing);
        if (timing === "live") showPreviewPane();
      }}
      live={live}
      compileMode={compileMode}
      setCompileMode={setCompileMode}
      checkSyntaxBeforeCompile={checkSyntaxBeforeCompile}
      setCheckSyntaxBeforeCompile={setCheckSyntaxBeforeCompile}
      stopOnFirstError={stopOnFirstError}
      stopOnErrorByDefault={stopOnErrorByDefault}
      setStopOnFirstError={(stop) => {
        if (projectId) chooseStopOnError(projectId, stop);
      }}
      followOpenFile={followOpenFile}
      setFollowOpenFile={setFollowOpenFile}
      onChangeMainDocument={
        sharedSettingsLocked
          ? undefined
          : () => void changeMainDocument().catch((error: unknown) => notifyError("list the documents", error))
      }
      status={status}
      compileRevision={compileRevision}
      recompile={recompileWithPreview}
      typstToolchain={typstToolchain}
      setTypstVersion={setTypstVersion}
      livePreview={
        livePreview.projectId === projectId
          ? livePreview
          : { projectId, enabled: false, status: "off", message: null }
      }
      onOptionsOpen={() => {
        if (engine.id === "typst") void refreshTypstToolchain();
      }}
      typstVariant={activeTypstVariant(projectId, engine, typstSelections)}
      setTypstVariant={chooseTypstVariant}
      setTypstOptions={applyTypstCompileOptions}
      setCodeExecution={(allow) => applyShellEscape(allow, { recompile: true })}
      setLatexRecipe={(name) => void chooseLatexRecipe(name)}
      onEditRecipes={projectId ? () => openBuildRecipes(projectId) : undefined}
      onCompilerOptions={openCompilerOptionsSettings}
    />
  </>;
}

type FileState = ReturnType<typeof useFilesStore.getState>;
type CompileState = ReturnType<typeof useCompileStore.getState>;
export type CompileControlsViewProps = Pick<FileState, "engine" | "engineLoaded" | "setEngine"> &
  Pick<CompileState, "status" | "compileMode" | "setCompileMode" |
    "checkSyntaxBeforeCompile" | "setCheckSyntaxBeforeCompile" | "stopCompile"> & {
      stopOnFirstError: boolean | null;
      stopOnErrorByDefault?: boolean;
      setStopOnFirstError: (stop: boolean | null) => void;
      compileRevision: number;
      timing: CompileTiming;
      setTiming: (timing: CompileTiming) => void;
      live?: LiveOffer | null;
      iconOnly?: boolean;
      targetNote?: string | null;
      blockedReason?: string | null;
      systemTexLocked?: boolean;
      sharedSettingsLocked?: boolean;
      coauthorsChanged?: boolean;
      onTrustForSystemTex?: () => void;
      recompile: (options?: { fromScratch?: boolean; wholeProject?: boolean }) => unknown;
      wholeProject?: boolean;
      typstToolchain?: TypstToolchainStatus | null;
      setTypstVersion?: (version: string | null) => Promise<unknown>;
      onOptionsOpen?: () => void;
      typstVariant?: string | null;
      setTypstVariant?: (variant: string | null) => void;
      setTypstOptions?: (update: TypstOptionsUpdate) => Promise<unknown>;
      setCodeExecution?: (allow: boolean) => unknown;
      setLatexRecipe?: (name: string | null) => void;
      onEditRecipes?: () => void;
      onCompilerOptions?: () => void;
      livePreview?: LivePreviewState;
      followOpenFile?: boolean;
      setFollowOpenFile?: (follow: boolean) => void;
      onChangeMainDocument?: () => void;
    };

const TYPST_NO_VARIANT = "\u0000none";
const SYSTEM_FONTS = "system";
const PROJECT_FONTS = "project";
const STANDARD_BUILD = "standard";
const REPRODUCIBLE_BUILD = "reproducible";
const STOPPABLE_WATCH: ReadonlySet<LivePreviewState["status"]> = new Set(["compiling", "restarting"]);

function MenuGroupLabel({ title, help }: Readonly<{ title: string; help?: string }>) {
  if (!help) return <DropdownMenuLabel>{title}</DropdownMenuLabel>;
  return (
    <DropdownMenuLabel className="flex items-center gap-1.5">
      {title}
      <Tooltip wide side="right" label={help}>
        <Info className="size-3 cursor-help text-muted-foreground/60 hover:text-muted-foreground" />
      </Tooltip>
    </DropdownMenuLabel>
  );
}

function SharedViewerNote() {
  const { t } = useTranslation(["shell"]);
  return <p className="px-2 py-1.5 text-xs text-muted-foreground">{t(($) => $.shell.compile.sharedViewer)}</p>;
}

function TrustFolderMenuItem({
  label,
  testId,
  onTrust,
}: Readonly<{ label: string; testId: string; onTrust?: () => void }>) {
  return (
    <DropdownMenuItem
      data-testid={testId}
      className="items-start gap-2 text-xs text-muted-foreground"
      onSelect={() => onTrust?.()}
    >
      <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
      <span className="whitespace-normal">{label}</span>
    </DropdownMenuItem>
  );
}

function reportEngineSwitchFailure(error: unknown, fallback: string): void {
  void logError("switch compile engine", error);
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return;
  toast.errorUnique(engineSwitchToastKey(projectId), decodeAppError(error) ? describeError(error) : fallback);
}

function TypEngineMenuGroup({
  engine,
  setEngine,
  locked,
  trustNeeded,
  onTrust,
}: Readonly<{
  engine: DocumentEngineDescriptor;
  setEngine: (engine: string) => Promise<unknown>;
  locked: boolean;
  trustNeeded: boolean;
  onTrust?: () => void;
}>) {
  const { t } = useTranslation(["shell", "errors"]);
  const current = isCalepinEngine(engine) ? "calepin" : "typst";
  const ensureToolchain = useNotebookToolchainStore((s) => s.ensureLoaded);
  // Only once the status is known, so a slow check never blocks the choice.
  const calepinMissing = useNotebookToolchainStore((s) => s.status !== null && s.status.calepin.active === null);
  useEffect(() => {
    void ensureToolchain();
  }, [ensureToolchain]);
  return (
    <>
      <DropdownMenuSeparator />
      <MenuGroupLabel
        title={t(($) => $.shell.compile.typEngine.title)}
        help={t(($) => $.shell.compile.typEngine.help)}
      />
      <DropdownMenuRadioGroup
        value={current}
        onValueChange={(value) => {
          if (locked || value === current) return;
          if (value !== "typst" && value !== "calepin") return;
          void setEngine(value).catch((error: unknown) =>
            reportEngineSwitchFailure(error, t(($) => $.shell.enginePicker.switchFailed)),
          );
        }}
      >
        <DropdownMenuRadioItem value="typst" data-testid="typ-engine-typst" disabled={locked}>
          <Trans
            ns="shell"
            i18nKey={($) => $.shell.compile.typEngine.typst}
            components={{ note: <span className="ml-1 text-muted-foreground" /> }}
          />
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem
          value="calepin"
          data-testid="typ-engine-calepin"
          disabled={locked || trustNeeded || calepinMissing}
        >
          {calepinMissing ? (
            <Trans
              ns="shell"
              i18nKey={($) => $.shell.compile.typEngine.calepinMissing}
              components={{ note: <span className="ml-1 text-muted-foreground" /> }}
            />
          ) : (
            <Trans
              ns="shell"
              i18nKey={($) => $.shell.compile.typEngine.calepin}
              components={{ note: <span className="ml-1 text-muted-foreground" /> }}
            />
          )}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      {calepinMissing && !locked && (
        <DropdownMenuItem
          data-testid="typ-engine-install-calepin"
          className="gap-2 text-xs text-muted-foreground"
          onSelect={() => openNotebookToolSettings("calepin")}
        >
          <CircleArrowDown className="size-3.5 shrink-0" />
          {t(($) => $.shell.compile.typEngine.installCalepin)}
        </DropdownMenuItem>
      )}
      {trustNeeded && (
        <TrustFolderMenuItem
          label={t(($) => $.errors.trust.notebook)}
          testId="typ-engine-trust"
          onTrust={onTrust}
        />
      )}
    </>
  );
}

function CodeExecutionMenuGroup({
  allowed,
  setCodeExecution,
  trustNeeded,
  onTrust,
}: Readonly<{
  allowed: boolean;
  setCodeExecution?: (allow: boolean) => unknown;
  trustNeeded: boolean;
  onTrust?: () => void;
}>) {
  const { t } = useTranslation(["shell", "errors"]);
  const current = allowed ? "run" : "off";
  return (
    <>
      <DropdownMenuSeparator />
      <MenuGroupLabel
        title={t(($) => $.shell.compile.code.title)}
        help={t(($) => $.shell.compile.code.help)}
      />
      <DropdownMenuRadioGroup
        value={current}
        onValueChange={(value) => {
          if (!setCodeExecution) return;
          if (value === "run" && trustNeeded) return;
          void setCodeExecution(value === "run");
        }}
      >
        <DropdownMenuRadioItem value="off" data-testid="code-execution-off" disabled={!setCodeExecution}>
          {t(($) => $.shell.compile.code.off)}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem
          value="run"
          data-testid="code-execution-run"
          disabled={!setCodeExecution || trustNeeded}
        >
          {t(($) => $.shell.compile.code.run)}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      {trustNeeded && (
        <TrustFolderMenuItem
          label={t(($) => $.errors.trust.notebook)}
          testId="code-execution-trust"
          onTrust={onTrust}
        />
      )}
    </>
  );
}

function UnsupportedNote() {
  const { t } = useTranslation(["shell"]);
  return <span className="ml-1 text-muted-foreground">{t(($) => $.shell.compile.typstFonts.unsupported)}</span>;
}

/** The program that makes the PDF, by its own name. */
function compilerName(engine: DocumentEngineDescriptor, systemTex: string): string {
  if (engine.id === "latex") return COMPILER_NAMES.tectonic;
  if (engine.id === "latexmk") return engine.tex_flavor ? COMPILER_NAMES[engine.tex_flavor] : systemTex;
  if (engine.id === "typst" && engine.typst_resolved) return `${engine.label} ${engine.typst_resolved.version}`;
  return engine.label;
}

function TimingChoice({
  value,
  name,
  engine,
  detail,
  disabled,
}: Readonly<{ value: CompileTiming; name: string; engine: string | null; detail: string; disabled?: boolean }>) {
  return (
    <DropdownMenuRadioItem
      value={value}
      data-testid={`compile-timing-${value}`}
      disabled={disabled}
      aria-label={`${name}${engine ? ` [${engine}]` : ""}. ${detail}`}
    >
      <span className="min-w-0">
        <span className="block">
          {name}
          {engine ? <span className="text-muted-foreground">{` [${engine}]`}</span> : null}
        </span>
        <span className="block text-xs whitespace-normal text-muted-foreground">{detail}</span>
      </span>
    </DropdownMenuRadioItem>
  );
}

function CompileTimingMenuGroup({
  engine,
  timing,
  setTiming,
  live,
  livePreview,
}: Readonly<{
  engine: DocumentEngineDescriptor;
  timing: CompileTiming;
  setTiming: (timing: CompileTiming) => void;
  /** Null hides Live, where it is turned off or can't be shown. */
  live: LiveOffer | null;
  livePreview?: LivePreviewState;
}>) {
  const { t } = useTranslation(["shell"]);
  const typst = engine.id === "typst";
  const compiler = compilerName(engine, t(($) => $.shell.compile.timing.systemTex));
  const note = (() => {
    if (!typst || !livePreview?.enabled) return null;
    if (livePreview.status === "failed") return t(($) => $.shell.compile.autoCompile.typstFailed);
    if (livePreview.status === "restarting") return t(($) => $.shell.compile.autoCompile.typstRestarting);
    if (livePreview.status === "starting") return t(($) => $.shell.compile.autoCompile.typstStarting);
    return null;
  })();
  const liveDetail = (): string => {
    if (live?.obstacle) return t(($) => $.shell.compile.timing.blocked[live.obstacle as LiveObstacle]);
    if (live?.download) return t(($) => $.shell.compile.timing.liveDownload, { size: formatBytes(live.download) });
    return t(($) => $.shell.compile.timing.liveDetail);
  };
  const autoHelp = typst ? t(($) => $.shell.compile.timing.typstHelp) : t(($) => $.shell.compile.timing.help);
  return (
    <>
      <MenuGroupLabel
        title={t(($) => $.shell.compile.timing.title)}
        help={
          live?.name && !live.obstacle
            ? `${autoHelp} ${t(($) => $.shell.compile.timing.liveHelp, { live: live.name, compiler })}`
            : autoHelp
        }
      />
      <DropdownMenuRadioGroup
        value={timing === "live" && (!live || live.obstacle) ? "auto" : timing}
        onValueChange={(value) => setTiming(value as CompileTiming)}
      >
        <TimingChoice
          value="manual"
          name={t(($) => $.shell.compile.timing.manual)}
          engine={compiler}
          detail={t(($) => $.shell.compile.timing.manualDetail)}
        />
        <TimingChoice
          value="auto"
          name={t(($) => $.shell.compile.timing.auto)}
          engine={compiler}
          detail={t(($) => $.shell.compile.timing.autoDetail)}
        />
        {live ? (
          <TimingChoice
            value="live"
            name={t(($) => $.shell.compile.timing.live)}
            engine={live.name}
            detail={liveDetail()}
            disabled={live.obstacle !== null}
          />
        ) : null}
      </DropdownMenuRadioGroup>
      {note && livePreview && (
        <p
          data-testid="typst-live-preview-note"
          title={livePreview.status === "failed" ? (livePreview.message ?? undefined) : undefined}
          className={cn(
            "px-2 pb-1 text-[0.6875rem] whitespace-normal",
            livePreview.status === "failed" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {note}
        </p>
      )}
    </>
  );
}

function TypstFontsMenuGroup({
  options,
  setTypstOptions,
  locked,
}: Readonly<{
  options: TypstOptionsDescriptor;
  setTypstOptions: (update: TypstOptionsUpdate) => Promise<unknown>;
  locked: boolean;
}>) {
  const { t } = useTranslation(["shell"]);
  const canIgnoreSystemFonts = typstSupports(options, "--ignore-system-fonts");
  const current =
    canIgnoreSystemFonts && (options.reproducible || !options.system_fonts) ? PROJECT_FONTS : SYSTEM_FONTS;
  return (
    <>
      <DropdownMenuSeparator />
      <MenuGroupLabel
        title={t(($) => $.shell.compile.typstFonts.title)}
        help={t(($) => $.shell.compile.typstFonts.help)}
      />
      <DropdownMenuRadioGroup
        value={current}
        onValueChange={(value) => {
          if (!locked && value !== current) void setTypstOptions({ systemFonts: value === SYSTEM_FONTS });
        }}
      >
        <DropdownMenuRadioItem
          value={SYSTEM_FONTS}
          data-testid="typst-system-fonts"
          disabled={locked || (canIgnoreSystemFonts && options.reproducible)}
        >
          {t(($) => $.shell.compile.typstFonts.systemFonts)}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value={PROJECT_FONTS} data-testid="typst-project-fonts" disabled={locked || !canIgnoreSystemFonts}>
          {t(($) => $.shell.compile.typstFonts.projectOnly)}
          {!canIgnoreSystemFonts && <UnsupportedNote />}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  );
}

function TypstBuildMenuGroup({
  options,
  setTypstOptions,
  locked,
}: Readonly<{
  options: TypstOptionsDescriptor;
  setTypstOptions: (update: TypstOptionsUpdate) => Promise<unknown>;
  locked: boolean;
}>) {
  const { t } = useTranslation(["shell"]);
  const canFixTimestamp = typstSupports(options, "--creation-timestamp");
  const current = options.reproducible ? REPRODUCIBLE_BUILD : STANDARD_BUILD;
  return (
    <>
      <DropdownMenuSeparator />
      <MenuGroupLabel
        title={t(($) => $.shell.compile.typstBuild.title)}
        help={t(($) => $.shell.compile.typstBuild.help)}
      />
      <DropdownMenuRadioGroup
        value={current}
        onValueChange={(value) => {
          if (!locked && value !== current) void setTypstOptions({ reproducible: value === REPRODUCIBLE_BUILD });
        }}
      >
        <DropdownMenuRadioItem value={STANDARD_BUILD} data-testid="typst-standard-build" disabled={locked}>
          {t(($) => $.shell.compile.typstBuild.standard)}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value={REPRODUCIBLE_BUILD} data-testid="typst-reproducible" disabled={locked || !canFixTimestamp}>
          {t(($) => $.shell.compile.typstBuild.reproducible)}
          {!canFixTimestamp && <UnsupportedNote />}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  );
}

function TypstVariantMenuGroup({
  variants,
  current,
  setTypstVariant,
}: Readonly<{
  variants: readonly string[];
  current: string | null;
  setTypstVariant: (variant: string | null) => void;
}>) {
  const { t } = useTranslation(["shell"]);
  if (variants.length === 0) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <MenuGroupLabel
        title={t(($) => $.shell.compile.typstVariant.title)}
        help={t(($) => $.shell.compile.typstVariant.help)}
      />
      <DropdownMenuRadioGroup
        value={current ?? TYPST_NO_VARIANT}
        onValueChange={(value) => {
          const next = value === TYPST_NO_VARIANT ? null : value;
          if (next !== current) setTypstVariant(next);
        }}
      >
        <DropdownMenuRadioItem value={TYPST_NO_VARIANT} data-testid="typst-variant-none">
          {t(($) => $.shell.compile.typstVariant.none)}
        </DropdownMenuRadioItem>
        {variants.map((name) => (
          <DropdownMenuRadioItem key={name} value={name} data-testid={`typst-variant-${name}`}>
            {name}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}

const ERROR_CHOICES = { default: null, continue: false, stop: true } as const;

type ErrorChoice = keyof typeof ERROR_CHOICES;

function errorChoice(stopOnError: boolean | null): ErrorChoice {
  if (stopOnError === null) return "default";
  return stopOnError ? "stop" : "continue";
}

function ErrorHandlingMenuGroup({
  stopOnError,
  stopByDefault,
  choose,
}: Readonly<{
  stopOnError: boolean | null;
  stopByDefault: boolean;
  choose: (stop: boolean | null) => void;
}>) {
  const { t } = useTranslation(["shell"]);
  return (
    <>
      <DropdownMenuSeparator />
      <MenuGroupLabel title={t(($) => $.shell.compile.errors.title)} help={t(($) => $.shell.compile.errors.help)} />
      <DropdownMenuRadioGroup
        value={errorChoice(stopOnError)}
        onValueChange={(value) => choose(ERROR_CHOICES[value as ErrorChoice])}
      >
        <DropdownMenuRadioItem value="default" data-testid="compile-errors-default">
          {stopByDefault
            ? t(($) => $.shell.compile.errors.defaultStop)
            : t(($) => $.shell.compile.errors.defaultContinue)}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="continue" data-testid="compile-errors-continue">
          {t(($) => $.shell.compile.errors.continue)}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="stop" data-testid="compile-errors-stop">
          {t(($) => $.shell.compile.errors.stop)}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  );
}

const STANDARD_RECIPE = "\u0000standard";

function LatexRecipeMenuGroup({
  build,
  setLatexRecipe,
  onEditRecipes,
  locked,
}: Readonly<{
  build: LatexBuild | null | undefined;
  setLatexRecipe: (name: string | null) => void;
  onEditRecipes?: () => void;
  locked: boolean;
}>) {
  const { t } = useTranslation(["shell"]);
  const recipes = build?.recipes ?? [];
  const current = recipes.some((recipe) => recipe.name === build?.active) ? (build?.active ?? null) : null;
  return (
    <>
      <DropdownMenuSeparator />
      <MenuGroupLabel title={t(($) => $.shell.compile.recipes.title)} help={t(($) => $.shell.compile.recipes.help)} />
      {recipes.length > 0 ? (
        <DropdownMenuRadioGroup
          value={current ?? STANDARD_RECIPE}
          onValueChange={(value) => {
            const next = value === STANDARD_RECIPE ? null : value;
            if (!locked && next !== current) setLatexRecipe(next);
          }}
        >
          <DropdownMenuRadioItem value={STANDARD_RECIPE} data-testid="latex-recipe-standard" disabled={locked}>
            {t(($) => $.shell.compile.recipes.standard)}
          </DropdownMenuRadioItem>
          {recipes.map((recipe) => (
            <DropdownMenuRadioItem
              key={recipe.name}
              value={recipe.name}
              data-testid={`latex-recipe-${recipe.name}`}
              disabled={locked}
            >
              <span className="max-w-56 truncate">{recipe.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      ) : null}
      {onEditRecipes ? (
        <DropdownMenuItem data-testid="latex-recipes-edit" disabled={locked} onSelect={onEditRecipes}>
          {recipes.length > 0
            ? t(($) => $.shell.compile.recipes.edit)
            : t(($) => $.shell.compile.recipes.create)}
        </DropdownMenuItem>
      ) : null}
    </>
  );
}

const TYPST_DEFAULT_CHOICE = "default";

interface TypstVersionChoice {
  readonly version: string;
  readonly note: "builtIn" | "system" | "missing" | null;
}

function typstVersionChoices(
  engine: DocumentEngineDescriptor,
  toolchain: TypstToolchainStatus | null | undefined,
): TypstVersionChoice[] {
  const choices: TypstVersionChoice[] = (toolchain ? installedTypstVersions(toolchain) : []).map((entry) => {
    if (entry.sources.includes("bundled")) return { version: entry.version, note: "builtIn" };
    if (entry.sources.includes("system") && !entry.sources.includes("downloaded")) {
      return { version: entry.version, note: "system" };
    }
    return { version: entry.version, note: null };
  });
  const pinned = engine.typst_version;
  if (pinned && !choices.some((choice) => choice.version === pinned)) {
    choices.unshift({ version: pinned, note: engine.typst_missing === pinned ? "missing" : null });
  }
  return choices;
}

function TypstVersionMenuGroup({
  engine,
  toolchain,
  setTypstVersion,
  locked,
}: Readonly<{
  engine: DocumentEngineDescriptor;
  toolchain: TypstToolchainStatus | null | undefined;
  setTypstVersion: (version: string | null) => Promise<unknown>;
  locked: boolean;
}>) {
  const { t } = useTranslation(["shell"]);
  const current = engine.typst_version ?? TYPST_DEFAULT_CHOICE;
  const noteLabel = (note: TypstVersionChoice["note"]) => {
    if (note === "builtIn") return t(($) => $.shell.compile.typstVersion.builtIn);
    if (note === "system") return t(($) => $.shell.compile.typstVersion.system);
    if (note === "missing") return t(($) => $.shell.compile.typstVersion.missing);
    return null;
  };
  return (
    <>
      <DropdownMenuSeparator />
      <MenuGroupLabel
        title={t(($) => $.shell.compile.typstVersion.title)}
        help={t(($) => $.shell.compile.typstVersion.help)}
      />
      <DropdownMenuRadioGroup
        value={current}
        onValueChange={(value) => {
          if (locked || value === current) return;
          const switched = setTypstVersion(value === TYPST_DEFAULT_CHOICE ? null : value);
          void switched.catch((error: unknown) => {
            void logError("switch Typst version", error);
            const projectId = useFilesStore.getState().projectId;
            if (!projectId) return;
            toast.errorUnique(
              engineSwitchToastKey(projectId),
              decodeAppError(error)
                ? describeError(error)
                : t(($) => $.shell.compile.typstVersion.switchFailed),
            );
          });
        }}
      >
        <DropdownMenuRadioItem value={TYPST_DEFAULT_CHOICE} data-testid="typst-version-default" disabled={locked}>
          {toolchain
            ? t(($) => $.shell.compile.typstVersion.default, { version: toolchain.defaultVersion })
            : t(($) => $.shell.compile.typstVersion.defaultPlain)}
        </DropdownMenuRadioItem>
        {typstVersionChoices(engine, toolchain).map((choice) => {
          const note = noteLabel(choice.note);
          return (
            <DropdownMenuRadioItem
              key={choice.version}
              value={choice.version}
              data-testid={`typst-version-${choice.version}`}
              disabled={locked || choice.note === "missing"}
            >
              {choice.version}
              {note && <span className="ml-1 text-muted-foreground">{note}</span>}
            </DropdownMenuRadioItem>
          );
        })}
      </DropdownMenuRadioGroup>
    </>
  );
}

export function CompileControlsView({
  engine, engineLoaded, setEngine, recompile, stopCompile, timing, setTiming, live = null, compileMode, setCompileMode, checkSyntaxBeforeCompile, setCheckSyntaxBeforeCompile, stopOnFirstError, stopOnErrorByDefault = false, setStopOnFirstError, status, compileRevision, iconOnly = false,
  targetNote = null, blockedReason = null, systemTexLocked = false, sharedSettingsLocked = false, coauthorsChanged = false, onTrustForSystemTex,
  typstToolchain = null, setTypstVersion, onOptionsOpen, wholeProject = false,
  typstVariant = null, setTypstVariant, setTypstOptions, setCodeExecution, livePreview,
  setLatexRecipe, onEditRecipes, onCompilerOptions,
  followOpenFile = true, setFollowOpenFile, onChangeMainDocument,
}: Readonly<CompileControlsViewProps>) {
  const { t } = useTranslation(["shell", "errors"]);
  const blocked = blockedReason !== null;
  const settings = compileSettingsForEngine(engine);
  const compiling = status === "compiling";
  const typst = engine.id === "typst";
  const typSource = typst || isCalepinEngine(engine);
  const notebook = isNotebookEngine(engine);
  const watchStoppable = Boolean(livePreview?.enabled && STOPPABLE_WATCH.has(livePreview.status));
  const hasCompileResult = status === "success" || status === "error";
  const compileLabel = hasCompileResult
    ? t(($) => $.shell.compile.recompile)
    : t(($) => $.shell.compile.compile);
  const runTooltip = t(($) => $.shell.compile.runTooltip, {
    action: compileLabel,
    engine: engine.label,
  });
  const recompileKey = useShortcutKey("recompile");
  const [optionsOpen, setOptionsOpen] = useState(false);
  const changeOptionsOpen = (open: boolean) => {
    setOptionsOpen(open);
    if (open) onOptionsOpen?.();
  };
  const openOptions = useEffectEvent(() => changeOptionsOpen(true));
  useEffect(() => subscribeCompileOptionsRequests(() => openOptions()), []);
  const renderCompileIcon = () => {
    if (compiling) return <Spinner size="sm" />;
    if (hasCompileResult) return <RefreshCw className="size-3.5" />;
    return <Play className="size-3.5" />;
  };

  return (
  <ButtonGroup data-tour="project-compile" className="shrink-0">
    <Tooltip
      keys={blocked ? undefined : recompileKey}
      label={
        blockedReason ??
        (coauthorsChanged || targetNote ? (
          <>
            {coauthorsChanged && <span className="block">{t(($) => $.shell.compile.coauthorsChanged)}</span>}
            {targetNote && <span className="block">{targetNote}</span>}
            <span className="block">{runTooltip}</span>
          </>
        ) : (
          runTooltip
        ))
      }
    >
      <Button
        data-testid="compile-button"
        {...(E2E_HOOKS
          ? {
              "data-e2e-compile-status": status,
              "data-e2e-compile-revision": compileRevision,
            }
          : {})}
        variant="ghost"
        size="sm"
        className={cn(
          "rounded-md bg-primary text-white shadow-sm hover:bg-primary hover:text-white",
          "relative h-7 gap-1.5 px-2.5",
          "rounded-r-none",
          blocked && "cursor-not-allowed opacity-50",
        )}
        disabled={!blocked && (compiling || !engineLoaded)}
        aria-disabled={blocked || undefined}
        aria-keyshortcuts={ariaKeyShortcuts(recompileKey)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (blocked) return;
          void recompile();
        }}
        aria-label={compileLabel}
      >
        {renderCompileIcon()}
        {coauthorsChanged ? (
          <span
            aria-hidden
            data-testid="compile-coauthors-dot"
            className="absolute right-1 top-1 size-1.5 rounded-full bg-primary-foreground"
          />
        ) : null}
        <span data-toolbar-part="compile-label" aria-hidden={iconOnly || undefined}
          className={cn("whitespace-nowrap text-xs font-medium", iconOnly && "invisible absolute")}>{compileLabel}</span>
      </Button>
    </Tooltip>
    <DropdownMenu open={optionsOpen} onOpenChange={changeOptionsOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          data-testid="compile-options-button"
          variant="ghost"
          size="sm"
          className={cn(
            "rounded-md rounded-l-none bg-primary text-white shadow-sm hover:bg-primary hover:text-white data-[state=open]:text-white",
            "h-7 border-l border-white/25 px-1.5",
          )}
          disabled={!engineLoaded}
          aria-label={t(($) => $.shell.compile.options)}
        >
          <ChevronDown className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-68">
        <CompileTimingMenuGroup
          engine={engine}
          timing={timing}
          setTiming={setTiming}
          live={live}
          livePreview={livePreview}
        />

        {setFollowOpenFile && (
          <>
            <DropdownMenuSeparator />
            <MenuGroupLabel
              title={t(($) => $.shell.compile.target.title)}
              help={t(($) => $.shell.compile.target.help)}
            />
            <DropdownMenuRadioGroup
              value={followOpenFile ? "open" : "main"}
              onValueChange={(value) => setFollowOpenFile(value === "open")}
            >
              <DropdownMenuRadioItem value="open" data-testid="compile-target-open">
                {t(($) => $.shell.compile.target.open)}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="main" data-testid="compile-target-main">
                {t(($) => $.shell.compile.target.main)}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            {onChangeMainDocument && (
              <DropdownMenuItem
                disabled={!engineLoaded}
                onSelect={onChangeMainDocument}
                data-testid="compile-change-main"
              >
                {t(($) => $.shell.compile.target.change)}
              </DropdownMenuItem>
            )}
          </>
        )}

        {settings.draftMode && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t(($) => $.shell.compile.mode.title)}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={compileMode}
              onValueChange={(value) =>
                setCompileMode(value === "fast" ? "fast" : "normal")
              }
            >
              <DropdownMenuRadioItem value="normal">
                {t(($) => $.shell.compile.mode.normal)}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="fast">
                <Trans
                  ns="shell"
                  i18nKey={($) => $.shell.compile.mode.fast}
                  components={{ note: <span className="ml-1 text-muted-foreground" /> }}
                />
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </>
        )}

        {settings.syntaxCheck && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t(($) => $.shell.compile.syntax.title)}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={checkSyntaxBeforeCompile ? "check" : "skip"}
              onValueChange={(value) =>
                setCheckSyntaxBeforeCompile(value === "check")
              }
            >
              <DropdownMenuRadioItem value="check">
                {t(($) => $.shell.compile.syntax.check)}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="skip">
                {t(($) => $.shell.compile.syntax.skip)}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </>
        )}

        {engine.source_format === "latex" && (
          <>
            <DropdownMenuSeparator />
            <MenuGroupLabel
              title={t(($) => $.shell.compile.compiler.title)}
              help={t(($) => $.shell.compile.compiler.help)}
            />
            <DropdownMenuRadioGroup
              value={
                engine.id === "latexmk"
                  ? (engine.tex_flavor ?? "auto")
                  : "tectonic"
              }
              onValueChange={(value) => {
                const current =
                  engine.id === "latexmk"
                    ? (engine.tex_flavor ?? "auto")
                    : "tectonic";
                if (sharedSettingsLocked || value === current) return;
                // "xetex" is the stored default for the bundled Tectonic
                // engine. Everything else runs through latexmk on a system
                // TeX: "auto" picks the compiler from the source, an explicit
                // choice pins it (Overleaf's Compiler setting).
                const flavor = value === "auto" ? null : (value as TexFlavor);
                const switched =
                  value === "tectonic"
                    ? setEngine("xetex")
                    : setEngine("latexmk", flavor);
                void switched.catch((error: unknown) => {
                  void logError("switch compile engine", error);
                  const projectId = useFilesStore.getState().projectId;
                  if (!projectId) return;
                  toast.errorUnique(
                    engineSwitchToastKey(projectId),
                    decodeAppError(error)
                      ? describeError(error)
                      : t(($) => $.shell.enginePicker.switchFailed),
                  );
                });
              }}
            >
              <DropdownMenuRadioItem value="tectonic" data-testid="compiler-tectonic" disabled={sharedSettingsLocked}>
                <Trans
                  ns="shell"
                  i18nKey={($) => $.shell.compile.compiler.tectonic}
                  components={{ note: <span className="ml-1 text-muted-foreground" /> }}
                />
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="auto" data-testid="compiler-auto" disabled={systemTexLocked || sharedSettingsLocked}>
                <Trans
                  ns="shell"
                  i18nKey={($) => $.shell.compile.compiler.auto}
                  components={{ note: <span className="ml-1 text-muted-foreground" /> }}
                />
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="pdflatex" data-testid="compiler-pdflatex" disabled={systemTexLocked || sharedSettingsLocked}>
                <Trans
                  ns="shell"
                  i18nKey={($) => $.shell.compile.compiler.pdflatex}
                  components={{ note: <span className="ml-1 text-muted-foreground" /> }}
                />
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="xelatex" data-testid="compiler-xelatex" disabled={systemTexLocked || sharedSettingsLocked}>
                <Trans
                  ns="shell"
                  i18nKey={($) => $.shell.compile.compiler.xelatex}
                  components={{ note: <span className="ml-1 text-muted-foreground" /> }}
                />
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="lualatex" data-testid="compiler-lualatex" disabled={systemTexLocked || sharedSettingsLocked}>
                <Trans
                  ns="shell"
                  i18nKey={($) => $.shell.compile.compiler.lualatex}
                  components={{ note: <span className="ml-1 text-muted-foreground" /> }}
                />
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="uplatex" data-testid="compiler-uplatex" disabled={systemTexLocked || sharedSettingsLocked}>
                <Trans
                  ns="shell"
                  i18nKey={($) => $.shell.compile.compiler.uplatex}
                  components={{ note: <span className="ml-1 text-muted-foreground" /> }}
                />
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="platex" data-testid="compiler-platex" disabled={systemTexLocked || sharedSettingsLocked}>
                <Trans
                  ns="shell"
                  i18nKey={($) => $.shell.compile.compiler.platex}
                  components={{ note: <span className="ml-1 text-muted-foreground" /> }}
                />
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            {sharedSettingsLocked && <SharedViewerNote />}
            {systemTexLocked && (
              <DropdownMenuItem
                data-testid="compiler-trust"
                className="items-start gap-2 text-xs text-muted-foreground"
                onSelect={() => onTrustForSystemTex?.()}
              >
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span className="whitespace-normal">{t(($) => $.errors.trust.system_tex)}</span>
              </DropdownMenuItem>
            )}
            {onCompilerOptions ? (
              <DropdownMenuItem data-testid="compiler-options-open" onSelect={onCompilerOptions}>
                {t(($) => $.shell.compile.compiler.options)}
              </DropdownMenuItem>
            ) : null}
            {setLatexRecipe && (
              <LatexRecipeMenuGroup
                build={engine.latex_build}
                setLatexRecipe={setLatexRecipe}
                onEditRecipes={onEditRecipes}
                locked={sharedSettingsLocked}
              />
            )}
          </>
        )}

        {typSource && (
          <TypEngineMenuGroup
            engine={engine}
            setEngine={(next) => setEngine(next)}
            locked={sharedSettingsLocked}
            trustNeeded={systemTexLocked && !notebook}
            onTrust={onTrustForSystemTex}
          />
        )}

        {runsDocumentCode(engine) && (
          <CodeExecutionMenuGroup
            allowed={engine.allow_shell_escape}
            setCodeExecution={setCodeExecution}
            trustNeeded={systemTexLocked}
            onTrust={onTrustForSystemTex}
          />
        )}

        {typSource && sharedSettingsLocked && !typst && <SharedViewerNote />}

        {typst && setTypstVersion && (
          <TypstVersionMenuGroup
            engine={engine}
            toolchain={typstToolchain}
            setTypstVersion={setTypstVersion}
            locked={sharedSettingsLocked}
          />
        )}

        {typst && engine.typst_options && setTypstOptions && (
          <>
            <TypstFontsMenuGroup
              options={engine.typst_options}
              setTypstOptions={setTypstOptions}
              locked={sharedSettingsLocked}
            />
            <TypstBuildMenuGroup
              options={engine.typst_options}
              setTypstOptions={setTypstOptions}
              locked={sharedSettingsLocked}
            />
          </>
        )}

        {typst && sharedSettingsLocked && <SharedViewerNote />}

        {typst && engine.typst_options && setTypstVariant && (
          <TypstVariantMenuGroup
            variants={engine.typst_options.variants}
            current={typstVariant}
            setTypstVariant={setTypstVariant}
          />
        )}

        {settings.stopOnFirstError && (
          <ErrorHandlingMenuGroup
            stopOnError={stopOnFirstError}
            stopByDefault={stopOnErrorByDefault}
            choose={setStopOnFirstError}
          />
        )}

        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!compiling && !watchStoppable}
          onSelect={() => void stopCompile()}
        >
          {t(($) => $.shell.compile.stop)}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={blocked || compiling || !engineLoaded}
          onSelect={() => {
            void recompile({ fromScratch: true });
          }}
        >
          {t(($) => $.shell.compile.fromScratch)}
        </DropdownMenuItem>
        {wholeProject && (
          <DropdownMenuItem
            data-testid="compile-whole-project"
            disabled={blocked || compiling || !engineLoaded}
            onSelect={() => {
              void recompile({ wholeProject: true });
            }}
          >
            {t(($) => $.shell.compile.wholeProject)}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  </ButtonGroup>
  );
}
