import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { CircleArrowDown, Cpu, HardDrive, Info, Trash2 } from "lucide-react";
import type {
  LanguageRuntime,
  LanguageRuntimeName,
  NotebookTool,
  NotebookToolInstall,
  NotebookToolStatus,
} from "@/lib/notebook-commands";
import { formatDownloadSize } from "@/lib/download-size";
import { formatList } from "@/lib/intl";
import { packageLabel } from "@/lib/runtime-needs";
import { cn, isLinux } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckBadge } from "@/components/ui/check-badge";
import { Progress } from "@/components/ui/progress";
import { SectionHeading } from "@/components/ui/section-heading";
import { Tooltip } from "@/components/ui/tooltip";
import { SELECTED_BORDER } from "@/components/ui/selected-border";
import { SettingsPath } from "@/components/settings/SettingsPath";
import {
  missingRuntimePackages,
  NOTEBOOK_TOOL_LABELS,
  notebookInstallLabel,
  notebookInstallPercent,
  notebookToolBusy,
  RUNTIME_LABELS,
  runtimeTaskLabel,
  useNotebookToolchainStore,
  type RuntimeTaskState,
} from "@/store/notebook-toolchain";

const RUNTIME_ORDER: readonly LanguageRuntimeName[] = ["r", "python", "julia"];

function InfoTip({ label }: Readonly<{ label: string }>) {
  return (
    <Tooltip wide side="right" label={label}>
      <Info className="size-3.5 cursor-help text-muted-foreground/60 hover:text-muted-foreground" />
    </Tooltip>
  );
}

function useInstallName(tool: NotebookTool) {
  const { t } = useTranslation(["settings"]);
  return (install: Pick<NotebookToolInstall, "version">) =>
    install.version
      ? t(($) => $.settings.engine.notebook.active.version, {
          tool: NOTEBOOK_TOOL_LABELS[tool],
          version: install.version,
        })
      : NOTEBOOK_TOOL_LABELS[tool];
}

function RemoveManagedButton({ tool }: Readonly<{ tool: NotebookTool }>) {
  const { t } = useTranslation(["common", "settings"]);
  const installs = useNotebookToolchainStore((s) => s.installs);
  const status = useNotebookToolchainStore((s) => s.status);
  const removing = useNotebookToolchainStore((s) => s.removing);
  const remove = useNotebookToolchainStore((s) => s.remove);
  return (
    <Button
      danger
      type="button"
      size="sm"
      variant="secondary"
      className="ml-auto h-7 shrink-0"
      aria-label={t(($) => $.settings.engine.notebook.removeAria, { tool: NOTEBOOK_TOOL_LABELS[tool] })}
      disabled={removing !== null || notebookToolBusy(tool, installs, status)}
      onClick={() => void remove(tool)}
    >
      <Trash2 className="size-3.5" /> {t(($) => $.common.actions.remove)}
    </Button>
  );
}

function sourceBadge(install: NotebookToolInstall, labels: Readonly<Record<NotebookToolInstall["source"], string>>) {
  return (
    <Badge variant={install.source === "managed" ? "success" : "muted"} size="sm">
      {labels[install.source]}
    </Badge>
  );
}

function ActiveToolCard({ tool, status }: Readonly<{ tool: NotebookTool; status: NotebookToolStatus }>) {
  const { t } = useTranslation(["settings"]);
  const installName = useInstallName(tool);
  const active = status.active;
  const sources = {
    system: t(($) => $.settings.engine.notebook.source.system),
    managed: t(($) => $.settings.engine.notebook.source.managed),
  };
  return (
    <div
      className={cn("rounded-lg border bg-card p-3", active && SELECTED_BORDER)}
      data-testid={`${tool}-engine-active`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {active?.source === "system" ? (
          <HardDrive className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <Cpu className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="text-sm">{active ? installName(active) : NOTEBOOK_TOOL_LABELS[tool]}</span>
        {active && sourceBadge(active, sources)}
        {active && <CheckBadge />}
        {active?.source === "managed" && <RemoveManagedButton tool={tool} />}
      </div>
      <p className="mt-1 text-[0.6875rem] text-muted-foreground">
        {active
          ? t(($) => $.settings.engine[tool].detail)
          : t(($) => $.settings.engine.notebook.active.missing)}
      </p>
      {active && (
        <p className="mt-1 truncate font-mono text-[0.625rem] text-muted-foreground/70">
          <SettingsPath path={active.path} />
        </p>
      )}
      {status.outdatedSystem && (
        <p className="mt-1 text-[0.6875rem] text-muted-foreground" data-testid={`${tool}-engine-outdated`}>
          {t(($) => $.settings.engine.notebook.active.outdated, {
            tool: NOTEBOOK_TOOL_LABELS[tool],
            version: status.outdatedSystem,
            minimum: status.minimumVersion ?? "",
          })}
        </p>
      )}
    </div>
  );
}

function IdleManagedCard({ tool, managed }: Readonly<{ tool: NotebookTool; managed: NotebookToolInstall }>) {
  const { t } = useTranslation(["settings"]);
  const installName = useInstallName(tool);
  return (
    <div className="rounded-lg border bg-card p-3" data-testid={`${tool}-engine-managed`}>
      <div className="flex flex-wrap items-center gap-2">
        <Cpu className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-sm">{installName(managed)}</span>
        <Badge variant="success" size="sm">
          {t(($) => $.settings.engine.notebook.source.managed)}
        </Badge>
        <RemoveManagedButton tool={tool} />
      </div>
      <p className="mt-1 text-[0.6875rem] text-muted-foreground">
        {t(($) => $.settings.engine.notebook.managedIdle)}
      </p>
      <p className="mt-1 truncate font-mono text-[0.625rem] text-muted-foreground/70">
        <SettingsPath path={managed.path} />
      </p>
    </div>
  );
}

function SupersededToolCard({
  tool,
  pinnedVersion,
  versions,
}: Readonly<{ tool: NotebookTool; pinnedVersion: string; versions: readonly string[] }>) {
  const { t } = useTranslation(["settings"]);
  const label = NOTEBOOK_TOOL_LABELS[tool];
  return (
    <div className="rounded-lg border bg-card p-3" data-testid={`${tool}-engine-superseded`}>
      <div className="flex flex-wrap items-center gap-2">
        <Cpu className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-sm">{`${label} ${versions.join(", ")}`}</span>
        <Badge variant="muted" size="sm">
          {t(($) => $.settings.engine.notebook.source.managed)}
        </Badge>
        <RemoveManagedButton tool={tool} />
      </div>
      <p className="mt-1 text-[0.6875rem] text-muted-foreground">
        {t(($) => $.settings.engine.notebook.superseded, { tool: label, version: pinnedVersion })}
      </p>
    </div>
  );
}

function DownloadToolCard({ tool, status }: Readonly<{ tool: NotebookTool; status: NotebookToolStatus }>) {
  const { t } = useTranslation(["settings"]);
  const installs = useNotebookToolchainStore((s) => s.installs);
  const toolchain = useNotebookToolchainStore((s) => s.status);
  const removing = useNotebookToolchainStore((s) => s.removing);
  const install = useNotebookToolchainStore((s) => s.install);
  const installing = installs[tool] ?? null;
  const label = NOTEBOOK_TOOL_LABELS[tool];
  const size = status.downloadBytes ? formatDownloadSize(status.downloadBytes) : "";
  const detail = status.offered
    ? [
        status.active && !status.outdatedSystem ? t(($) => $.settings.engine.notebook.download.optional) : null,
        t(($) => $.settings.engine[tool].downloadDetail),
        t(($) => $.settings.engine.notebook.download.license, { license: status.license }),
      ]
        .filter((part): part is string => Boolean(part))
        .join(" ")
    : t(($) => $.settings.engine.notebook.download.notOffered, { tool: label });
  const action = size
    ? t(($) => $.settings.engine.notebook.download.action, { tool: label, version: status.pinnedVersion, size })
    : t(($) => $.settings.engine.notebook.download.actionNoSize, { tool: label, version: status.pinnedVersion });

  return (
    <div className="rounded-lg border bg-card p-3" data-testid={`${tool}-engine-download`}>
      <div className="flex items-center gap-2">
        <CircleArrowDown className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-sm">{`${label} ${status.pinnedVersion}`}</span>
      </div>
      <p className="mt-1 text-[0.6875rem] leading-relaxed text-muted-foreground">{detail}</p>
      {status.offered && (
        <div className="mt-2">
          {installing ? (
            <div className="flex items-center gap-2" data-testid={`${tool}-engine-progress`}>
              <Progress
                value={notebookInstallPercent(installing) ?? 0}
                className="max-w-48"
                indicatorClassName="bg-primary"
              />
              <span className="shrink-0 text-[0.6875rem] text-muted-foreground">
                {notebookInstallLabel(installing)}
              </span>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={notebookToolBusy(tool, installs, toolchain, removing)}
              onClick={() => void install(tool)}
            >
              <CircleArrowDown className="size-3.5" />
              {action}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function RuntimeTaskProgress({ task, testId }: Readonly<{ task: RuntimeTaskState; testId: string }>) {
  const percent = task.phase === "downloading" ? notebookInstallPercent(task) : null;
  return (
    <div className="mt-2 flex items-center gap-2" data-testid={testId}>
      {percent !== null && <Progress value={percent} className="max-w-48" indicatorClassName="bg-primary" />}
      <span className="shrink-0 text-[0.6875rem] text-muted-foreground">{runtimeTaskLabel(task)}</span>
    </div>
  );
}

function CheckAgainButton({ testId }: Readonly<{ testId: string }>) {
  const { t } = useTranslation(["settings"]);
  const recheck = useNotebookToolchainStore((s) => s.recheck);
  return (
    <Button type="button" size="sm" variant="secondary" className="mt-2 h-7" data-testid={testId} onClick={() => void recheck()}>
      {t(($) => $.settings.engine.notebook.languages.checkAgain)}
    </Button>
  );
}

function MissingRuntimeActions({
  name,
  runtime,
}: Readonly<{ name: "r" | "python"; runtime: LanguageRuntime | undefined }>) {
  const { t } = useTranslation(["settings"]);
  const task = useNotebookToolchainStore((s) => s.runtimeTasks[name]);
  const awaiting = useNotebookToolchainStore((s) => s.awaitingInstaller.includes(name));
  const installRuntime = useNotebookToolchainStore((s) => s.installRuntime);
  const label = RUNTIME_LABELS[name];
  if (task) return <RuntimeTaskProgress task={task} testId={`notebook-language-${name}-progress`} />;
  if (awaiting) {
    return (
      <>
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">
          {t(($) => $.settings.engine.notebook.languages.finishInstaller, { name: label })}
        </p>
        <CheckAgainButton testId={`notebook-language-${name}-recheck`} />
      </>
    );
  }
  const installer = runtime?.installer;
  if (installer) {
    return (
      <>
        <p className="mt-1 text-[0.6875rem] leading-relaxed text-muted-foreground">
          {t(($) => $.settings.engine.notebook.languages.installerNote)}
        </p>
        <Button
          type="button"
          size="sm"
          className="mt-2"
          data-testid={`notebook-language-${name}-install`}
          onClick={() => void installRuntime(name)}
        >
          <CircleArrowDown className="size-3.5" />
          {t(($) => $.settings.engine.notebook.download.action, {
            tool: label,
            version: installer.version,
            size: formatDownloadSize(installer.downloadBytes),
          })}
        </Button>
      </>
    );
  }
  return (
    <>
      <p className="mt-1 text-[0.6875rem] leading-relaxed text-muted-foreground">
        {isLinux
          ? t(($) => $.settings.engine.notebook.languages.packageManager[name])
          : t(($) => $.settings.engine.notebook.languages.installYourself, { name: label })}
      </p>
      <CheckAgainButton testId={`notebook-language-${name}-recheck`} />
    </>
  );
}

function RuntimePackages({
  name,
  runtime,
  installs,
}: Readonly<{ name: "r" | "python"; runtime: LanguageRuntime; installs: boolean }>) {
  const { t } = useTranslation(["settings"]);
  const task = useNotebookToolchainStore((s) => s.runtimeTasks[name === "r" ? "r-packages" : "python-packages"]);
  const installPackages = useNotebookToolchainStore((s) => s.installRuntimePackages);
  const entries = runtime.packages ?? [];
  if (entries.length === 0) return null;
  const missing = missingRuntimePackages(runtime);
  return (
    <div className="mt-2 pl-3" data-testid={`notebook-language-${name}-packages-list`}>
      <ul className="space-y-1">
        {entries.map((entry) => (
          <li key={entry.name} data-testid={`notebook-package-${entry.name}`} className="flex items-center gap-2 text-xs">
            <span>{packageLabel(entry.name)}</span>
            {entry.installed ? (
              <CheckBadge className="size-3.5" />
            ) : (
              <span className="text-muted-foreground">{t(($) => $.settings.engine.notebook.languages.packageMissing)}</span>
            )}
          </li>
        ))}
      </ul>
      {installs && missing.length > 0 && task ? (
        <RuntimeTaskProgress task={task} testId={`notebook-language-${name}-packages-progress`} />
      ) : null}
      {installs && missing.length > 0 && !task ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="mt-2 h-7"
            data-testid={`notebook-language-${name}-packages`}
            onClick={() => void installPackages(name, missing)}
          >
            {t(($) => $.settings.engine.notebook.languages.installPackages, {
              packages: formatList(missing.map(packageLabel)),
            })}
          </Button>
      ) : null}
    </div>
  );
}

function LanguageRow({
  name,
  runtime,
  installs,
}: Readonly<{ name: LanguageRuntimeName; runtime: LanguageRuntime | undefined; installs: boolean }>) {
  const { t } = useTranslation(["settings"]);
  const path = runtime?.path ?? null;
  const installable = name === "julia" ? null : name;
  return (
    <div
      data-testid={`notebook-language-${name}`}
      className="flex items-center gap-3 border-b px-3 py-2.5 last:border-b-0"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm">{RUNTIME_LABELS[name]}</span>
          {path && runtime?.version && (
            <span className="font-mono text-[0.6875rem] text-muted-foreground">{runtime.version}</span>
          )}
        </div>
        {path ? (
          <p className="truncate font-mono text-[0.625rem] text-muted-foreground/70">
            <SettingsPath path={path} />
          </p>
        ) : (
          <p className="text-[0.6875rem] text-muted-foreground">
            {t(($) => $.settings.engine.notebook.languages.notFound)}
          </p>
        )}
        {installable && !path && <MissingRuntimeActions name={installable} runtime={runtime} />}
        {installable && path && runtime && <RuntimePackages name={installable} runtime={runtime} installs={installs} />}
      </div>
      {path && <CheckBadge />}
    </div>
  );
}

function LanguagesCard({
  runtimes,
  ownPython,
}: Readonly<{ runtimes: readonly LanguageRuntime[]; ownPython: LanguageRuntime | undefined }>) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card" data-testid="notebook-languages">
      {RUNTIME_ORDER.map((name) => {
        const own = name === "python" ? ownPython : undefined;
        return (
          <LanguageRow
            key={name}
            name={name}
            runtime={own ?? runtimes.find((runtime) => runtime.name === name)}
            installs={own === undefined}
          />
        );
      })}
    </div>
  );
}

const NO_RUNTIMES: readonly LanguageRuntime[] = [];

export function NotebookEngineTab({ tool }: Readonly<{ tool: NotebookTool }>) {
  const { t } = useTranslation(["common", "settings"]);
  const status = useNotebookToolchainStore((s) => s.status);
  const loadFailed = useNotebookToolchainStore((s) => s.loadFailed);
  const refresh = useNotebookToolchainStore((s) => s.refresh);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const toolStatus = status?.[tool] ?? null;

  const renderTool = () => {
    if (toolStatus) {
      const superseded = toolStatus.supersededVersions ?? [];
      return (
        <>
          <ActiveToolCard tool={tool} status={toolStatus} />
          {toolStatus.managed && toolStatus.active?.source !== "managed" && (
            <IdleManagedCard tool={tool} managed={toolStatus.managed} />
          )}
          {!toolStatus.managed && <DownloadToolCard tool={tool} status={toolStatus} />}
          {!toolStatus.managed && superseded.length > 0 && (
            <SupersededToolCard tool={tool} pinnedVersion={toolStatus.pinnedVersion} versions={superseded} />
          )}
        </>
      );
    }
    if (!loadFailed) {
      return <p className="text-xs text-muted-foreground">{t(($) => $.settings.engine.notebook.loading)}</p>;
    }
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground">{t(($) => $.settings.engine.notebook.error.load)}</p>
        <Button type="button" size="sm" variant="secondary" className="h-7" onClick={() => void refresh()}>
          {t(($) => $.common.actions.retry)}
        </Button>
      </div>
    );
  };

  return (
    <>
      <div className="flex items-center gap-1.5">
        <SectionHeading>{t(($) => $.settings.engine[tool].heading)}</SectionHeading>
        <InfoTip label={t(($) => $.settings.engine[tool].tooltip)} />
      </div>
      {renderTool()}
      {tool === "calepin" && (
        <p className="text-xs text-muted-foreground">{t(($) => $.settings.engine.calepin.typstNote)}</p>
      )}
      <div className="flex items-center gap-1.5">
        <SectionHeading>{t(($) => $.settings.engine.notebook.languages.heading)}</SectionHeading>
        <InfoTip label={t(($) => $.settings.engine.notebook.languages.tooltip)} />
      </div>
      {status && (
        <LanguagesCard
          runtimes={status.runtimes ?? NO_RUNTIMES}
          ownPython={tool === "calepin" ? status.calepinPython : undefined}
        />
      )}
      <p className="text-xs text-muted-foreground">
        {t(($) => $.settings.engine.notebook.languages.note)} {t(($) => $.settings.engine.notebook.codeNote)}
      </p>
    </>
  );
}
