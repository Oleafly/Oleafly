import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { acpAgentSessions, acpError, acpSessionImport, type AcpAgentSessionInfo, type AcpAgentStatus } from "@/lib/acp";
import { useAcpSessionsStore } from "@/store/acp-sessions";

export function AgentImportPanel({
  projectId,
  agent,
  onError,
  onImported,
}: Readonly<{
  projectId: string;
  agent: AcpAgentStatus;
  onError(message: string | null): void;
  onImported(): void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const [entries, setEntries] = useState<AcpAgentSessionInfo[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const idPrefix = useId();
  const name = agent.definition.name;

  const find = async (next: string | null) => {
    onError(null);
    try {
      const page = await acpAgentSessions(projectId, agent.definition.id, next);
      setEntries((current) => (next && current ? [...current, ...page.sessions] : page.sessions));
      setCursor(page.nextCursor);
    } catch (error) {
      onError(acpError(error));
    }
  };

  const runImport = async () => {
    if (picked.size === 0) return;
    try {
      await acpSessionImport(projectId, agent.definition.id, [...picked]);
      setPicked(new Set());
      setEntries(null);
      await useAcpSessionsStore.getState().loadProject(projectId);
      onImported();
    } catch (error) {
      onError(acpError(error));
    }
  };

  const toggle = (id: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  if (entries === null) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => void find(null)}>
        {t(($) => $.ai.acp.history.importFind, { agent: name })}
      </Button>
    );
  }
  if (entries.length === 0) {
    return <p className="text-xs text-muted-foreground">{t(($) => $.ai.acp.history.importEmpty, { agent: name })}</p>;
  }
  return (
    <div className="space-y-2">
      <ul className="max-h-48 space-y-1 overflow-y-auto">
        {entries.map((entry, index) => (
          <li key={entry.nativeSessionId}>
            <label htmlFor={`${idPrefix}-${index}`} className="flex items-center gap-2 text-xs">
              <Checkbox
                id={`${idPrefix}-${index}`}
                disabled={entry.imported}
                checked={entry.imported || picked.has(entry.nativeSessionId)}
                onCheckedChange={(checked) => toggle(entry.nativeSessionId, checked === true)}
              />
              <span className="min-w-0 flex-1 truncate">{entry.title ?? entry.nativeSessionId}</span>
              {entry.imported ? <span className="text-muted-foreground">{t(($) => $.ai.acp.history.imported)}</span> : null}
            </label>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        {cursor ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => void find(cursor)}>
            {t(($) => $.ai.acp.history.loadMore)}
          </Button>
        ) : null}
        <Button type="button" size="sm" disabled={picked.size === 0} onClick={() => void runImport()}>
          {t(($) => $.ai.acp.history.importSelected)}
        </Button>
      </div>
    </div>
  );
}
