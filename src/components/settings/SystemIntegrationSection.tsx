import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { SettingsRow } from "@/components/settings/SettingsRow";
import { SettingsSwitchIndicator } from "@/components/settings/SettingsToggleRow";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { SectionHeading } from "@/components/ui/section-heading";
import { logError } from "@/lib/log";
import {
  setSystemIntegration,
  systemIntegrationStatus,
  type SystemIntegrationAttention,
  type SystemIntegrationItem,
  type SystemIntegrationItemId,
  type SystemIntegrationState,
  type SystemIntegrationStatus,
} from "@/lib/tauri";
import { Spinner } from "@/components/ui/spinner";
import { DANGER_HOVER } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Change = "install" | "remove";

const COPY = {
  quick_action: "quickAction",
  explorer_menu: "explorerMenu",
  dolphin: "dolphin",
  nemo: "nemo",
  nautilus: "nautilus",
  folder_open_with: "folderOpenWith",
  default_latex: "defaultLatex",
  default_typst: "defaultTypst",
  default_markdown: "defaultMarkdown",
  default_quarto: "defaultQuarto",
} as const satisfies Record<SystemIntegrationItemId, string>;

const DEFAULT_APP_ITEMS: ReadonlySet<SystemIntegrationItemId> = new Set([
  "default_latex",
  "default_typst",
  "default_markdown",
  "default_quarto",
]);

function isDefaultAppItem(item: SystemIntegrationItem): boolean {
  return DEFAULT_APP_ITEMS.has(item.id);
}

const ATTENTION = {
  outdated: "outdated",
  elsewhere: "elsewhere",
  moved: "moved",
  no_default_file_manager: "noDefaultFileManager",
  no_file_type: "noFileType",
} as const satisfies Record<SystemIntegrationAttention, string>;

const STATE = {
  installed: "installed",
  not_installed: "notInstalled",
  needs_attention: "needsAttention",
} as const satisfies Record<SystemIntegrationState, string>;

const STATE_TONE: Record<SystemIntegrationState, BadgeVariant> = {
  installed: "success",
  not_installed: "muted",
  needs_attention: "warning",
};

const SELF_REPAIRING: ReadonlySet<SystemIntegrationAttention> = new Set(["outdated", "moved"]);

function repairsOnItsOwn(item: SystemIntegrationItem): boolean {
  return (
    !item.packaged &&
    item.state === "needs_attention" &&
    item.attention !== null &&
    SELF_REPAIRING.has(item.attention)
  );
}

const ACTION =
  "inline-flex shrink-0 items-center gap-1.5 rounded-md border border-input px-2.5 py-1.5 text-xs transition-colors hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground disabled:opacity-50";

function StateBadge({
  state,
  defaultApp,
}: Readonly<{ state: SystemIntegrationState; defaultApp: boolean }>) {
  const { t } = useTranslation(["settings"]);
  return (
    <Badge variant={STATE_TONE[state]} size="sm">
      {defaultApp
        ? t(($) => $.settings.systemIntegration.defaultAppState[STATE[state]])
        : t(($) => $.settings.systemIntegration.state[STATE[state]])}
    </Badge>
  );
}

function ActionButton({
  busy,
  disabled,
  label,
  danger = false,
  onClick,
}: Readonly<{ busy: boolean; disabled: boolean; label: string; danger?: boolean; onClick: () => void }>) {
  return (
    <button type="button" className={cn(ACTION, danger && DANGER_HOVER)} disabled={disabled} onClick={onClick}>
      {busy ? <Spinner size="sm" /> : null}
      {label}
    </button>
  );
}

function DefaultAppControls({
  item,
  platform,
  busy,
  onChange,
}: Readonly<{
  item: SystemIntegrationItem;
  platform: SystemIntegrationStatus["platform"];
  busy: Change | null;
  onChange: (change: Change) => void;
}>) {
  const { t } = useTranslation(["common", "settings"]);
  const working = busy !== null;
  if (item.state === "not_installed") {
    return (
      <ActionButton
        busy={busy === "install"}
        disabled={working}
        label={t(($) => $.settings.systemIntegration.actions.makeDefault)}
        onClick={() => onChange("install")}
      />
    );
  }
  if (item.state === "installed" && platform === "linux") {
    return (
      <ActionButton
        busy={busy === "remove"}
        disabled={working}
        label={t(($) => $.settings.systemIntegration.actions.stopDefault)}
        onClick={() => onChange("remove")}
      />
    );
  }
  return null;
}

function RowControls({
  item,
  platform,
  busy,
  onChange,
}: Readonly<{
  item: SystemIntegrationItem;
  platform: SystemIntegrationStatus["platform"];
  busy: Change | null;
  onChange: (change: Change) => void;
}>) {
  const { t } = useTranslation(["common", "settings"]);
  if (item.packaged) return null;
  if (isDefaultAppItem(item)) {
    return <DefaultAppControls item={item} platform={platform} busy={busy} onChange={onChange} />;
  }
  const working = busy !== null;
  const repair =
    item.state === "needs_attention" && item.attention !== "no_default_file_manager" ? (
      <ActionButton
        busy={busy === "install"}
        disabled={working}
        label={t(($) => $.settings.systemIntegration.actions.repair)}
        onClick={() => onChange("install")}
      />
    ) : null;
  if (item.id === "explorer_menu") {
    const on = item.state !== "not_installed";
    return (
      <div className="flex shrink-0 items-center gap-2">
        {repair}
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={t(($) => $.settings.systemIntegration.explorerMenu.toggle)}
          disabled={working}
          onClick={() => onChange(on ? "remove" : "install")}
          className="-m-1 rounded-full p-1 transition-colors hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground disabled:opacity-50"
        >
          <SettingsSwitchIndicator checked={on} />
        </button>
      </div>
    );
  }
  const remove = (
    <ActionButton
      busy={busy === "remove"}
      disabled={working}
      label={t(($) => $.common.actions.remove)}
      danger
      onClick={() => onChange("remove")}
    />
  );
  if (item.state === "not_installed") {
    return (
      <ActionButton
        busy={busy === "install"}
        disabled={working}
        label={t(($) => $.settings.systemIntegration.actions.install)}
        onClick={() => onChange("install")}
      />
    );
  }
  return (
    <div className="flex shrink-0 items-center gap-2">
      {repair}
      {remove}
    </div>
  );
}

function showsQuickActionsHint(item: SystemIntegrationItem): boolean {
  return (
    item.id === "quick_action" && item.state === "installed" && item.quick_actions_menu === false
  );
}

function QuickActionsMenuHint({ title }: Readonly<{ title: string | null }>) {
  const { t } = useTranslation(["settings", "native"]);
  return (
    <p data-testid="system-integration-quick-actions-hint" className="text-xs text-muted-foreground">
      {t(($) => $.settings.systemIntegration.quickAction.menuHint, {
        title: title ?? t(($) => $.native.systemIntegration.openInOleafly),
      })}
    </p>
  );
}

function IntegrationRow({
  item,
  platform,
  busy,
  failure,
  awaitingConfirmation,
  onChange,
}: Readonly<{
  item: SystemIntegrationItem;
  platform: SystemIntegrationStatus["platform"];
  busy: Change | null;
  failure: Change | null;
  awaitingConfirmation: boolean;
  onChange: (change: Change) => void;
}>) {
  const { t } = useTranslation(["settings"]);
  const copy = COPY[item.id];
  const attention = item.attention;
  const defaultApp = isDefaultAppItem(item);
  const failedChange = failure === "install" ? t(($) => $.settings.systemIntegration.failed.install) : t(($) => $.settings.systemIntegration.failed.remove);
  const failureText = defaultApp ? t(($) => $.settings.systemIntegration.failed.defaultApp) : failedChange;
  return (
    <SettingsRow
      testId={`system-integration-${item.id}`}
      aria-busy={busy !== null}
      label={t(($) => $.settings.systemIntegration[copy].label)}
      adornment={<StateBadge state={item.state} defaultApp={defaultApp} />}
      description={t(($) => $.settings.systemIntegration[copy].description)}
      details={
        <>
          {item.packaged ? (
            <p className="text-xs text-muted-foreground">
              {t(($) => $.settings.systemIntegration.packaged)}
            </p>
          ) : null}
          {showsQuickActionsHint(item) ? <QuickActionsMenuHint title={item.menu_title} /> : null}
          {attention ? (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              {t(($) => $.settings.systemIntegration.attention[ATTENTION[attention]])}
            </p>
          ) : null}
          {awaitingConfirmation && item.state !== "installed" ? (
            <p className="text-xs text-muted-foreground">
              {platform === "windows"
                ? t(($) => $.settings.systemIntegration.defaultAppConfirm.windows)
                : t(($) => $.settings.systemIntegration.defaultAppConfirm.macos)}
            </p>
          ) : null}
          {failure ? (
            <p role="alert" className="text-xs text-destructive">
              {failureText}
            </p>
          ) : null}
        </>
      }
      control={<RowControls item={item} platform={platform} busy={busy} onChange={onChange} />}
    />
  );
}

function isSystemIntegrationItem(value: unknown, id: SystemIntegrationItemId): value is SystemIntegrationItem {
  return typeof value === "object" && value !== null && "id" in value && value.id === id && "state" in value;
}

function isSystemIntegrationStatus(value: unknown): value is SystemIntegrationStatus {
  return (
    typeof value === "object" &&
    value !== null &&
    "items" in value &&
    Array.isArray(value.items)
  );
}

export function SystemIntegrationSection({
  shellCommandRow = null,
}: Readonly<{ shellCommandRow?: ReactNode }>) {
  const { t } = useTranslation(["settings"]);
  const [status, setStatus] = useState<SystemIntegrationStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<Partial<Record<SystemIntegrationItemId, Change>>>({});
  const [failures, setFailures] = useState<Partial<Record<SystemIntegrationItemId, Change>>>({});
  const [awaiting, setAwaiting] = useState<ReadonlySet<SystemIntegrationItemId>>(new Set());
  const revision = useRef(0);
  const mounted = useRef(false);
  const loaded = useRef(false);

  const load = useCallback(async () => {
    const started = revision.current;
    try {
      const next: unknown = await systemIntegrationStatus();
      if (!isSystemIntegrationStatus(next)) {
        throw new Error("unexpected file manager integration status");
      }
      if (!mounted.current || revision.current !== started) return;
      loaded.current = true;
      setStatus(next);
      setLoadFailed(false);
    } catch (error) {
      void logError("check the file manager integration", error);
      if (mounted.current && !loaded.current) setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const awaitingQuickActions = status?.items.some(showsQuickActionsHint) ?? false;
  const awaitingDefaults = awaiting.size > 0;

  useLayoutEffect(() => {
    if (!awaitingQuickActions && !awaitingDefaults) return;
    const onFocus = () => void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") onFocus();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [awaitingQuickActions, awaitingDefaults, load]);

  const change = useCallback(async (id: SystemIntegrationItemId, next: Change, quiet = false) => {
    revision.current += 1;
    setBusy((current) => ({ ...current, [id]: next }));
    setFailures((current) => ({ ...current, [id]: undefined }));
    try {
      const item: unknown = await setSystemIntegration(id, next === "install");
      if (!isSystemIntegrationItem(item, id)) throw new Error("unexpected file manager integration item");
      if (DEFAULT_APP_ITEMS.has(id) && next === "install" && item.state !== "installed") {
        setAwaiting((current) => new Set(current).add(id));
      }
      setStatus((current) =>
        current
          ? {
              ...current,
              items: current.items.map((existing) => (existing.id === id ? item : existing)),
            }
          : current,
      );
    } catch (error) {
      void logError(`${next} the ${id} file manager integration`, error);
      if (!quiet) setFailures((current) => ({ ...current, [id]: next }));
    } finally {
      revision.current += 1;
      setBusy((current) => ({ ...current, [id]: undefined }));
    }
  }, []);

  const autoRepaired = useRef(new Set<SystemIntegrationItemId>());
  useEffect(() => {
    for (const item of status?.items ?? []) {
      if (!repairsOnItsOwn(item) || autoRepaired.current.has(item.id)) continue;
      autoRepaired.current.add(item.id);
      void change(item.id, "install", true);
    }
  }, [status, change]);

  if (status?.items.length === 0 && !shellCommandRow) return null;

  return (
    <section
      aria-labelledby="settings-system-integration-title"
      data-testid="settings-system-integration"
      className="space-y-2 pt-3"
    >
      <div>
        <SectionHeading id="settings-system-integration-title">
          {t(($) => $.settings.systemIntegration.title)}
        </SectionHeading>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t(($) => $.settings.systemIntegration.description)}
        </p>
      </div>
      {status === null && !loadFailed ? (
        <output
          aria-live="polite"
          className="flex items-center gap-2 rounded-lg border bg-card p-3 text-xs text-muted-foreground"
        >
          <Spinner size="sm" />
          {t(($) => $.settings.systemIntegration.checking)}
        </output>
      ) : null}
      {loadFailed ? (
        <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          {t(($) => $.settings.systemIntegration.loadFailed)}
        </div>
      ) : null}
      {status?.items.map((item) => (
        <IntegrationRow
          key={item.id}
          item={item}
          platform={status.platform}
          busy={busy[item.id] ?? null}
          failure={failures[item.id] ?? null}
          awaitingConfirmation={awaiting.has(item.id)}
          onChange={(next) => void change(item.id, next)}
        />
      ))}
      {shellCommandRow}
    </section>
  );
}
