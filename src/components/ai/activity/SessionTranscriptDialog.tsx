import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TurnRecord } from "@oleafly/ai-core";
import { acpEvents, type AcpEvent } from "@/lib/acp";
import { agentThreadRead } from "@/lib/agent-backend";
import { projectAcpEvents } from "@/components/ai/acp/projection";
import { MessageItem } from "@/components/ai/chat-parts";
import type { RenderedMessage } from "@/components/ai/message-list-types";
import { projectTurnRecords } from "@/components/ai/activity/turn-record-projection";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { LoadingState } from "@/components/ui/empty";
import { useNearViewport } from "@/hooks/use-near-viewport";

interface Transcript {
  rows: RenderedMessage[];
  unfinished: readonly AcpEvent[] | null;
}

type TranscriptState =
  | { status: "loading" }
  | { status: "error" }
  | ({ status: "ready"; restFailed: boolean } & Transcript);

export interface AcpTranscript {
  readonly projectId: string;
  readonly sessionId: string;
}

const ACP_PAGES = 20;
const ACP_PAGE_SIZE = 300;

async function readThread(threadId: string): Promise<Transcript> {
  const turns = await agentThreadRead(threadId);
  return { rows: projectTurnRecords(turns as unknown as TurnRecord[]), unfinished: null };
}

async function readAcp({ projectId, sessionId }: AcpTranscript, read: readonly AcpEvent[] = []): Promise<Transcript> {
  const events = [...read];
  let hasMore = true;
  for (let page = 0; hasMore && page < ACP_PAGES; page += 1) {
    const next = await acpEvents(projectId, sessionId, events.at(-1)?.sequence ?? 0, ACP_PAGE_SIZE);
    events.push(...next.events);
    hasMore = next.hasMore && next.events.length > 0;
  }
  return { rows: projectAcpEvents(events, false), unfinished: hasMore ? events : null };
}

function TranscriptRest({ failed, onRead }: Readonly<{ failed: boolean; onRead: () => void }>) {
  const { t } = useTranslation(["common", "ai"]);
  const [end, near] = useNearViewport<HTMLDivElement>();
  const read = useRef(onRead);
  read.current = onRead;
  useEffect(() => {
    if (near) read.current();
  }, [near]);
  return (
    <div ref={end} className="flex items-center gap-2 pt-3">
      {failed ? (
        <>
          <p className="text-sm text-muted-foreground">{t(($) => $.ai.transcript.failed)}</p>
          <Button type="button" variant="outline" size="xs" onClick={onRead}>
            {t(($) => $.common.actions.retry)}
          </Button>
        </>
      ) : (
        <LoadingState label={t(($) => $.ai.transcript.loading)} />
      )}
    </div>
  );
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
    let load: Promise<Transcript>;
    if (acpProject && acpSession) load = readAcp({ projectId: acpProject, sessionId: acpSession });
    else if (threadId) load = readThread(threadId);
    else return;
    let cancelled = false;
    setState({ status: "loading" });
    load
      .then((transcript) => {
        if (!cancelled) setState({ status: "ready", restFailed: false, ...transcript });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [acpProject, acpSession, threadId]);

  const readRest = () => {
    if (state.status !== "ready" || !state.unfinished || !acp) return;
    const from = { ...state, restFailed: false };
    setState(from);
    readAcp(acp, state.unfinished).then(
      (transcript) => setState((current) => (current === from ? { ...from, ...transcript } : current)),
      () => setState((current) => (current === from ? { ...from, restFailed: true } : current)),
    );
  };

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
          {state.status === "ready" && state.rows.length === 0 && !state.unfinished && (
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
          {state.status === "ready" && state.unfinished && (
            <TranscriptRest key={state.unfinished.length} failed={state.restFailed} onRead={readRest} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
