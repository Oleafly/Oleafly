import { useCallback, useEffect, useRef, useState } from "react";
import { CircleArrowDown, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { Button } from "@/components/ui/button";
import { SectionHeading } from "@/components/ui/section-heading";
import { Spinner } from "@/components/ui/spinner";
import { useNearViewport } from "@/hooks/use-near-viewport";
import { useNow } from "@/hooks/use-now";
import { formatRelativeTimeFrom } from "@/lib/intl";
import {
  acpAgentUpdates,
  acpError,
  acpUpdateAgent,
  type AcpAgentStatus,
  type AcpAgentUpdate,
  type AcpDefinition,
} from "@/lib/acp";
import { compareVersions } from "@/lib/release-history";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { CopyDetailsButton } from "../AgentProgramField";
import { useAcpPreferences } from "./agent-preferences";

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const MIN_CHECK_MS = 600;

interface Outcome {
  agentId: string;
  text: string;
  failed: boolean;
}

function bridgeOutdated(agent: AcpAgentStatus): boolean {
  return (
    !agent.bridgeSharedWithCli &&
    agent.installed &&
    !agent.managed &&
    !!agent.installedVersion &&
    compareVersions(agent.installedVersion, agent.definition.version) < 0
  );
}

function installerOf(update: AcpAgentUpdate): string {
  return update.source === "npm" || update.source === "homebrew" ? update.source : `native:${update.agentId}`;
}

export function AcpUpdatesSection({
  catalog,
  busy,
  onInstallBridge,
}: Readonly<{
  catalog: readonly AcpAgentStatus[];
  busy: boolean;
  onInstallBridge: (definition: AcpDefinition, opener: HTMLButtonElement) => void;
}>) {
  const { t } = useTranslation(["settings"]);
  const { prefs, error: prefsError, change } = useAcpPreferences();
  const [watch, near] = useNearViewport<HTMLElement>();
  const [updates, setUpdates] = useState<AcpAgentUpdate[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const now = useNow();
  const [running, setRunning] = useState<{ agentId: string; installer: string }[]>([]);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const live = useRef(true);
  const request = useRef(0);
  const automatic = prefs ? prefs.checkAgentUpdates ?? true : null;

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  const check = useCallback(async (force: boolean) => {
    const id = ++request.current;
    const started = Date.now();
    setChecking(true);
    setCheckError(null);
    let found: AcpAgentUpdate[] | null = null;
    let failure: string | null = null;
    try {
      found = await acpAgentUpdates(force);
    } catch (error) {
      failure = acpError(error);
    }
    const rest = force ? MIN_CHECK_MS - (Date.now() - started) : 0;
    if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
    if (!live.current || id !== request.current) return;
    if (found) {
      setUpdates(found);
      setCheckedAt(Date.now());
    } else setCheckError(failure);
    setChecking(false);
  }, []);

  useEffect(() => {
    if (!near || !automatic) return;
    void check(false);
    const timer = setInterval(() => void check(false), UPDATE_CHECK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [automatic, check, near]);

  const nameOf = (agentId: string) => {
    const agent = catalog.find((item) => item.definition.id === agentId);
    return agent?.cli?.displayName ?? agent?.definition.name ?? agentId;
  };

  const update = async (item: AcpAgentUpdate) => {
    const name = nameOf(item.agentId);
    setRunning((current) => [...current, { agentId: item.agentId, installer: installerOf(item) }]);
    setOutcomes((current) => current.filter((outcome) => outcome.agentId !== item.agentId));
    let outcome: Outcome;
    let changed = false;
    try {
      const result = await acpUpdateAgent(item.agentId);
      changed = result.changed;
      const version = result.after ?? result.before ?? t(($) => $.settings.ai.agents.notReported);
      if (result.error) outcome = { agentId: item.agentId, text: result.error, failed: true };
      else if (result.changed) outcome = { agentId: item.agentId, text: t(($) => $.settings.ai.agents.updates.updated, { agent: name, version }), failed: false };
      else outcome = { agentId: item.agentId, text: t(($) => $.settings.ai.agents.updates.unchanged, { agent: name, version }), failed: false };
    } catch (error) {
      outcome = { agentId: item.agentId, text: acpError(error), failed: true };
    }
    if (!live.current) return;
    setRunning((current) => current.filter((entry) => entry.agentId !== item.agentId));
    setOutcomes((current) => [...current, outcome]);
    if (changed) {
      void check(false);
      void useAcpSessionsStore.getState().refreshCatalog(true);
    }
  };

  const bridges = catalog.filter(bridgeOutdated);
  const count = bridges.length + (updates?.length ?? 0);
  let status: string;
  if (checking) status = t(($) => $.settings.ai.agents.updates.status.checking);
  else if (updates === null && bridges.length === 0) status = t(($) => $.settings.ai.agents.updates.status.notChecked);
  else if (count > 0) status = t(($) => $.settings.ai.agents.updates.status.available, { count });
  else status = t(($) => $.settings.ai.agents.updates.status.upToDate);

  const checkedNote = () => {
    if (checkedAt === null || checking) return undefined;
    if (now - checkedAt < 60_000) return t(($) => $.settings.ai.agents.updates.checkedJustNow);
    return t(($) => $.settings.ai.agents.updates.checked, { time: formatRelativeTimeFrom(checkedAt, now) });
  };

  return (
    <section ref={watch} aria-labelledby="acp-updates-title" data-testid="acp-updates" className="space-y-1.5">
      <SectionHeading as="h4" id="acp-updates-title">
        {t(($) => $.settings.ai.agents.updates.title)}
      </SectionHeading>
      <SettingsToggleRow
        label={t(($) => $.settings.ai.agents.updates.automatic.label)}
        description={t(($) => $.settings.ai.agents.updates.automatic.description)}
        checked={automatic ?? true}
        disabled={!prefs}
        testId="acp-check-updates"
        onChange={(value) => change({ checkAgentUpdates: value })}
      />
      {prefsError && <p role="alert" className="text-xs text-destructive">{prefsError}</p>}
      <SettingsRow
        testId="acp-updates-status"
        label={<span aria-live="polite">{status}</span>}
        description={checkedNote()}
        control={
          <Button type="button" variant="secondary" size="sm" disabled={checking} onClick={() => void check(true)}>
            {checking ? <Spinner size="sm" /> : <RefreshCw aria-hidden />}
            {t(($) => $.settings.ai.agents.updates.checkNow)}
          </Button>
        }
      />
      <div className="space-y-2 rounded-lg border bg-card p-3 empty:hidden">
        {checkError && <p role="alert" className="text-xs text-destructive">{checkError}</p>}
        {bridges.map((agent) => (
          <div key={`bridge-${agent.definition.id}`} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="min-w-0 flex-1">
              {t(($) => $.settings.ai.agents.updates.bridgeOutdated, {
                agent: agent.definition.name,
                installed: agent.installedVersion as string,
                latest: agent.definition.version,
              })}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              data-testid={`acp-bridge-update-${agent.definition.id}`}
              disabled={busy}
              onClick={(event) => onInstallBridge(agent.definition, event.currentTarget)}
            >
              <CircleArrowDown aria-hidden />
              {t(($) => $.settings.ai.agents.updates.update)}
            </Button>
          </div>
        ))}
        {(updates ?? []).map((item) => {
          const at = running.findIndex((entry) => entry.agentId === item.agentId);
          const installer = installerOf(item);
          const waiting = at > 0 && running.slice(0, at).some((entry) => entry.installer === installer);
          return (
            <div key={item.agentId} data-testid={`acp-agent-update-${item.agentId}`} className="space-y-1 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  {t(($) => $.settings.ai.agents.updates.outdated, {
                    agent: nameOf(item.agentId),
                    installed: item.installed ?? t(($) => $.settings.ai.agents.notReported),
                    latest: item.latest ?? "",
                  })}
                </span>
                {item.oneClick ? (
                  <Button type="button" variant="secondary" size="xs" disabled={at >= 0} onClick={() => void update(item)}>
                    {at >= 0 ? <Spinner size="sm" /> : <CircleArrowDown aria-hidden />}
                    {at >= 0 ? t(($) => $.settings.ai.agents.updates.updating) : t(($) => $.settings.ai.agents.updates.update)}
                  </Button>
                ) : (
                  item.command && (
                    <CopyDetailsButton
                      text={item.command}
                      label={t(($) => $.settings.ai.agents.updates.copyCommand)}
                      size="xs"
                    />
                  )
                )}
              </div>
              {item.command && (
                <code className="block break-all font-mono text-[0.6875rem] text-muted-foreground">{item.command}</code>
              )}
              {waiting && <p className="text-muted-foreground">{t(($) => $.settings.ai.agents.updates.waiting)}</p>}
            </div>
          );
        })}
        {outcomes.map((outcome) =>
          outcome.failed ? (
            <p key={outcome.agentId} role="alert" className="whitespace-pre-wrap break-words text-xs text-destructive">
              {outcome.text}
            </p>
          ) : (
            <output key={outcome.agentId} className="block text-xs">
              {outcome.text}
            </output>
          ),
        )}
      </div>
    </section>
  );
}
