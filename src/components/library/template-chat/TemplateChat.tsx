import { createContext, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Settings2 } from "lucide-react";
import {
  AssistantScopeProvider,
  holdAssistantScope,
  type AssistantLayoutParts,
  type AssistantScopeComposer,
  type AssistantScopeLayout,
  type AssistantTurnActions,
} from "@/components/ai/assistant-scope";
import { ChatCore } from "@/components/ai/ChatCore";
import type { ChatComposerHandle } from "@/components/ai/composer/ChatComposer";
import { Button } from "@/components/ui/button";
import { AttachedNoticeStack, NoticeBannerLane } from "@/components/ui/attached-notice";
import { InlineAlert } from "@/components/ui/inline-alert";
import { loadAiToolsets } from "@/contributions/load-ai-toolsets";
import { logError } from "@/lib/log";
import { getOrCreateScratchProject } from "@/lib/tauri";
import { shownChats, useChatsStore, type ChatMessage } from "@/store/chats";
import { useSettingsStore } from "@/store/settings";
import { ComposerPlaceholder } from "./ComposerPlaceholder";
import { TemplateTurnExtras } from "./TemplateTurnExtras";
import { templateContext, type TemplateContextState } from "./template-prompt";
import { createTemplateScope, otherToolNames } from "./template-scope";
import { templateScopeKey } from "./template-session";
import type { TemplateToolHost } from "./template-tools";

export interface TemplateChatStatus {
  readonly started: boolean;
  readonly working: boolean;
  readonly canSend: boolean;
}

export interface TemplateChatProps {
  readonly session: string;
  readonly host: TemplateToolHost;
  readonly snapshot: () => TemplateContextState;
  readonly placeholder: string;
  readonly onStatus: (status: TemplateChatStatus) => void;
}

interface TemplateChatUi {
  readonly onStatus: (status: TemplateChatStatus) => void;
  readonly composer: RefObject<ChatComposerHandle | null>;
}

interface Prepared {
  readonly projectId: string;
  readonly excluded: readonly string[];
}

const TemplateChatContext = createContext<TemplateChatUi | null>(null);

function openAiSettings(): void {
  useSettingsStore.getState().openSettingsAt("ai");
}

function NoProvider() {
  const { t } = useTranslation(["library"]);
  return (
    <InlineAlert
      bordered
      tone="warning"
      size="sm"
      live={false}
      className="p-3"
      actions={
        <Button size="sm" data-testid="template-generate-open-settings" onClick={openAiSettings}>
          <Settings2 />
          {t(($) => $.library.generate.openSettings)}
        </Button>
      }
    >
      {t(($) => $.library.generate.noProvider)}
    </InlineAlert>
  );
}

function TemplateChatPane({ parts }: Readonly<{ parts: AssistantLayoutParts }>) {
  const ui = useContext(TemplateChatContext);
  const { hasMessages, working } = parts;
  const canSend = parts.composer !== null;
  const onStatus = ui?.onStatus;
  const handle = ui?.composer;
  useEffect(() => {
    onStatus?.({ started: hasMessages, working, canSend });
  }, [canSend, hasMessages, onStatus, working]);
  useEffect(() => {
    if (!canSend || hasMessages) return;
    const frame = requestAnimationFrame(() => {
      handle?.current?.focus();
      handle?.current?.setCaret(Number.MAX_SAFE_INTEGER);
    });
    return () => cancelAnimationFrame(frame);
  }, [canSend, handle, hasMessages]);
  const notices = parts.notices ?? [];
  const extras = (
    <>
      {parts.dialogs}
      {parts.header.host}
    </>
  );
  if (parts.setup) return <NoProvider />;
  if (!hasMessages) {
    return (
      <div data-template-chat="new" className="flex flex-col">
        {parts.stack}
        <AttachedNoticeStack items={notices} placement="attached" />
        {parts.composer ?? <ComposerPlaceholder />}
        {extras}
      </div>
    );
  }
  return (
    <div data-template-chat="thread" className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        <div
          ref={parts.scrollRef}
          onScroll={parts.onScroll}
          data-testid="template-generate-thread"
          className="h-full overflow-y-auto overscroll-contain px-4 py-3"
        >
          <NoticeBannerLane items={parts.banners ?? []} className="mt-0 mb-3" />
          {parts.timeline}
          {parts.queue}
          {parts.status}
        </div>
        {parts.scrollToEnd}
      </div>
      <div className="shrink-0 px-4 pb-4">
        {parts.stack}
        <AttachedNoticeStack items={notices} placement="attached" />
        {parts.composer}
      </div>
      {extras}
    </div>
  );
}

const TEMPLATE_LAYOUT: AssistantScopeLayout = {
  render: (parts) => <TemplateChatPane parts={parts} />,
};

function turnExtras(message: ChatMessage, actions: AssistantTurnActions) {
  return <TemplateTurnExtras message={message} send={actions.send} latest={actions.latest} />;
}

function dropChats(scope: string): void {
  const store = useChatsStore.getState();
  for (const chat of shownChats(store, scope).chats) store.remove(chat.id, { scope });
}

export function TemplateChat({ session, host, snapshot, placeholder, onStatus }: TemplateChatProps) {
  const { t } = useTranslation(["library"]);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [failed, setFailed] = useState(false);
  const composerHandle = useRef<ChatComposerHandle>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const key = templateScopeKey(session);

  useEffect(() => {
    let live = true;
    Promise.all([getOrCreateScratchProject(), loadAiToolsets()])
      .then(([projectId, toolsets]) => {
        if (live) setPrepared({ projectId, excluded: otherToolNames(toolsets, projectId) });
      })
      .catch((error: unknown) => {
        void logError("prepare the template chat", error);
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const release = holdAssistantScope(key);
    return () => {
      dropChats(key);
      release();
    };
  }, [key]);

  const composer = useMemo<AssistantScopeComposer>(() => ({ handle: composerHandle, placeholder }), [placeholder]);
  const scope = useMemo(
    () =>
      prepared
        ? createTemplateScope({
            session,
            projectId: prepared.projectId,
            excluded: prepared.excluded,
            host,
            context: () => templateContext(snapshotRef.current()),
            composer,
            layout: TEMPLATE_LAYOUT,
            turnExtras,
          })
        : null,
    [composer, host, prepared, session],
  );
  const ui = useMemo<TemplateChatUi>(() => ({ onStatus, composer: composerHandle }), [onStatus]);

  if (failed) {
    return (
      <InlineAlert bordered size="sm" className="p-3">
        {t(($) => $.library.generate.review.chatFailed)}
      </InlineAlert>
    );
  }
  if (!scope) return <ComposerPlaceholder />;
  return (
    <TemplateChatContext.Provider value={ui}>
      <AssistantScopeProvider value={scope}>
        <ChatCore />
      </AssistantScopeProvider>
    </TemplateChatContext.Provider>
  );
}
