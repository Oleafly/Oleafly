import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TurnRecord } from "@oleafly/ai-core";
import { acpEvents, type AcpEvent } from "@/lib/acp";
import { agentThreadRead } from "@/lib/agent-backend";
import { projectAcpEvents } from "@/components/ai/acp/projection";
import { MessageItem } from "@/components/ai/chat-parts";
import type { RenderedMessage } from "@/components/ai/message-list-types";
import { projectTurnRecords } from "@/components/ai/activity/turn-record-projection";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { LoadingState } from "@/components/ui/empty";

type TranscriptState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; rows: RenderedMessage[] };

export interface AcpTranscript {
  readonly projectId: string;
  readonly sessionId: string;
}

const ACP_PAGES = 20;
const ACP_PAGE_SIZE = 300;

async function threadRows(threadId: string): Promise<RenderedMessage[]> {
  const turns = await agentThreadRead(threadId);
  return projectTurnRecords(turns as unknown as TurnRecord[]);
}

async function acpRows({ projectId, sessionId }: AcpTranscript): Promise<RenderedMessage[]> {
  const events: AcpEvent[] = [];
  let after = 0;
  for (let page = 0; page < ACP_PAGES; page += 1) {
    const next = await acpEvents(projectId, sessionId, after, ACP_PAGE_SIZE);
    events.push(...next.events);
    const last = next.events.at(-1);
    if (!next.hasMore || !last) break;
    after = last.sequence;
  }
  return projectAcpEvents(events, false);
}

export function SessionTranscriptDialog({
  threadId = null,
  acp = null,
  onClose,
}: Readonly<{
  threadId?: string | null;
  acp?: AcpTranscript | null;
  onClose: () => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const [state, setState] = useState<TranscriptState>({ status: "loading" });
  const acpProject = acp?.projectId ?? null;
  const acpSession = acp?.sessionId ?? null;
  const scope = acpSession ?? threadId;

  useEffect(() => {
    let load: Promise<RenderedMessage[]>;
    if (acpProject && acpSession) load = acpRows({ projectId: acpProject, sessionId: acpSession });
    else if (threadId) load = threadRows(threadId);
    else return;
    let cancelled = false;
    setState({ status: "loading" });
    load
      .then((rows) => {
        if (!cancelled) setState({ status: "ready", rows });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [acpProject, acpSession, threadId]);

  return (
    <Dialog open={scope !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        data-testid="session-transcript-dialog"
        className="flex h-[min(85vh,800px)] max-w-3xl flex-col gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="shrink-0 border-b px-5 py-3 pr-12">
          <DialogTitle>{t(($) => $.ai.transcript.dialogTitle)}</DialogTitle>
          <DialogDescription>{t(($) => $.ai.transcript.dialogDescription)}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {state.status === "loading" && (
            <LoadingState label={t(($) => $.ai.transcript.loading)} />
          )}
          {state.status === "error" && (
            <p className="text-sm text-muted-foreground">{t(($) => $.ai.transcript.failed)}</p>
          )}
          {state.status === "ready" && state.rows.length === 0 && (
            <p className="text-sm text-muted-foreground">{t(($) => $.ai.transcript.empty)}</p>
          )}
          {state.status === "ready" && state.rows.length > 0 && (
            <div className="flex flex-col gap-3">
              {state.rows.map((row) => (
                <MessageItem
                  key={row.key}
                  msg={row.msg}
                  live={row.live}
                  turn={row.turn}
                  latest={row.isLatestAssistant}
                  expansionScope={`${scope}:transcript:${row.key}`}
                />
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
