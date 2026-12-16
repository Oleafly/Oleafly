import { useEffect, useRef, useState } from "react";
import { KeyRound, LogIn, RefreshCw, SquareTerminal } from "lucide-react";
import Claude from "@lobehub/icons/es/Claude/components/Color";
import Gemini from "@lobehub/icons/es/Gemini/components/Color";
import GithubCopilot from "@lobehub/icons/es/GithubCopilot/components/Mono";
import Google from "@lobehub/icons/es/Google/components/Color";
import OpenAI from "@lobehub/icons/es/OpenAI/components/Mono";
import VertexAI from "@lobehub/icons/es/VertexAI/components/Color";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  acpAuthenticate, acpDisconnect, acpReconnect, acpSignInCommand,
  type AcpAgentStatus, type AcpAuthMethod, type AcpSession,
} from "@/lib/acp";
import { describeError } from "@/lib/app-error";
import { cn } from "@/lib/utils";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useTerminalsStore, type TerminalTab } from "@/store/terminals";

const BRANDS = [
  [/\bvertex\b/iu, VertexAI],
  [/\bgoogle\b/iu, Google],
  [/\bgemini\b/iu, Gemini],
  [/\bclaude\b|anthropic/iu, Claude],
  [/chatgpt|openai|codex/iu, OpenAI],
  [/github|copilot/iu, GithubCopilot],
] as const;

function MethodIcon({ name, fallback: Fallback }: Readonly<{ name: string; fallback: typeof LogIn }>) {
  const Brand = BRANDS.find(([pattern]) => pattern.test(name))?.[1];
  return Brand ? <Brand aria-hidden size={14} /> : <Fallback aria-hidden className="size-3.5" />;
}

function isTerminalMethod(method: AcpAuthMethod): boolean {
  return method.kind === "terminal" || !!method.terminalCommand;
}

export async function signInInTerminal(
  projectId: string | null,
  agentId: string,
  sessionId: string | null,
  methodId: string,
  confirmText: string,
): Promise<{ terminalId: string | null }> {
  const [launch, { openTerminalWith }] = await Promise.all([
    acpSignInCommand(projectId, agentId, sessionId, methodId),
    import("@/lib/terminal-launch"),
  ]);
  return openTerminalWith({
    title: launch.title,
    command: launch.program,
    args: launch.args,
    env: launch.env,
    confirmText,
  });
}

export function watchSignIn(terminalId: string, onFinished: () => void): () => void {
  let worked = false;
  const check = (tabs: readonly TerminalTab[]) => {
    const tab = tabs.find((entry) => entry.id === terminalId);
    if (tab?.busy) {
      worked = true;
      return;
    }
    if (tab && !worked) return;
    unsubscribe();
    if (tab) onFinished();
  };
  const unsubscribe = useTerminalsStore.subscribe((state) => check(state.tabs));
  check(useTerminalsStore.getState().tabs);
  return unsubscribe;
}

export function AcpSignIn({
  projectId,
  session,
  agent,
  busy,
  perform,
  bare = false,
}: Readonly<{
  projectId: string;
  session: AcpSession;
  agent: AcpAgentStatus | undefined;
  busy: boolean;
  perform(action: () => Promise<void>): void;
  bare?: boolean;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const keyInput = useRef<HTMLInputElement>(null);
  const [terminalOpened, setTerminalOpened] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const watching = useRef<(() => void) | null>(null);
  const apiMethod = session.authMethods.find(
    (method): method is AcpAuthMethod & { apiKeyProvider: string } => !!method.apiKeyProvider,
  );
  const keyLabel = apiMethod && t(($) => $.ai.acp.signIn.apiKeyLabel, { provider: apiMethod.apiKeyProvider });
  const remote = !!session.remote;
  const agentName = agent?.definition.name ?? session.agentId;
  const reconnect = () => perform(async () => {
    await acpDisconnect(projectId, session.id);
    useAcpSessionsStore.getState().setSnapshot(await acpReconnect(projectId, session.id));
  });
  const reconnectRef = useRef(reconnect);
  reconnectRef.current = reconnect;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const stopWatching = () => {
    watching.current?.();
    watching.current = null;
  };

  useEffect(() => () => watching.current?.(), []);

  const openTerminal = (method: AcpAuthMethod) => {
    setNotice(null);
    const confirmText = t(($) => $.ai.acp.signIn.confirmTerminal, { agent: agentName });
    void signInInTerminal(projectId, session.agentId, session.id, method.id, confirmText)
      .then(({ terminalId }) => {
        setTerminalOpened(true);
        stopWatching();
        if (!terminalId) return;
        watching.current = watchSignIn(terminalId, () => {
          watching.current = null;
          if (!busyRef.current) reconnectRef.current();
        });
      })
      .catch(async (error: unknown) => {
        const { TerminalLaunchError } = await import("@/lib/terminal-launch");
        if (error instanceof TerminalLaunchError) {
          if (error.reason === "no-project") setNotice(t(($) => $.ai.acp.signIn.noProject));
          else if (error.reason === "invalid") setNotice(error.message);
          return;
        }
        setNotice(describeError(error));
      });
  };

  const sendKey = (method: AcpAuthMethod) => {
    const key = keyInput.current?.value.trim();
    if (!key) {
      keyInput.current?.focus();
      return;
    }
    perform(async () => {
      try {
        useAcpSessionsStore.getState().setSnapshot(await acpAuthenticate(projectId, session.id, method.id, key));
      } finally {
        if (keyInput.current) keyInput.current.value = "";
      }
    });
  };

  return (
    <div data-testid="acp-sign-in" className={cn("space-y-2 text-xs", !bare && "border-t border-border p-3")}>
      <p>{agent?.signInHint ?? t(($) => $.ai.acp.signInFallback)}</p>
      {remote && (
        <p data-testid="acp-sign-in-remote" className="text-muted-foreground">
          {t(($) => $.ai.acp.signIn.remote)}
        </p>
      )}
      {session.agentId === "gemini" && (
        <p className="text-muted-foreground">{t(($) => $.ai.acp.signIn.geminiGoogle)}</p>
      )}
      {apiMethod && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            sendKey(apiMethod);
          }}
        >
          <label className="sr-only" htmlFor={`acp-api-key-${session.id}`}>
            {keyLabel}
          </label>
          <Input
            id={`acp-api-key-${session.id}`}
            ref={keyInput}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={t(($) => $.ai.acp.signIn.apiKeyPlaceholder)}
            aria-label={keyLabel}
            className="h-7 min-w-0 flex-1 text-xs"
            disabled={busy}
          />
          <Button type="submit" variant="secondary" size="sm" disabled={busy}>
            <KeyRound aria-hidden className="size-3.5" /> {apiMethod.name}
          </Button>
        </form>
      )}
      <div className="flex flex-wrap gap-2 [&>button]:grow">
        {session.authMethods
          .filter((method) => !method.apiKeyProvider && !(remote && isTerminalMethod(method)))
          .map((method) =>
            isTerminalMethod(method) ? (
              <Button key={method.id} variant="secondary" size="sm" type="button" disabled={busy} onClick={() => openTerminal(method)}>
                <MethodIcon name={method.name} fallback={SquareTerminal} />
                {t(($) => $.ai.acp.signIn.inTerminal, { name: method.terminalCommand?.label ?? method.name })}
              </Button>
            ) : (
              <Button
                key={method.id}
                variant="secondary"
                size="sm"
                type="button"
                disabled={busy}
                onClick={() => perform(async () => {
                  useAcpSessionsStore.getState().setSnapshot(await acpAuthenticate(projectId, session.id, method.id));
                })}
              >
                <MethodIcon name={method.name} fallback={LogIn} />
                {method.name}
              </Button>
            ),
          )}
        <Button
          variant="secondary"
          size="sm"
          type="button"
          disabled={busy}
          onClick={() => {
            stopWatching();
            reconnect();
          }}
        >
          <RefreshCw aria-hidden className="size-3.5" />
          {t(($) => $.ai.acp.reconnectAfterSignIn)}
        </Button>
      </div>
      {terminalOpened && <p className="text-muted-foreground">{t(($) => $.ai.acp.signIn.afterTerminal)}</p>}
      {notice && <p role="alert" className="text-destructive">{notice}</p>}
    </div>
  );
}
