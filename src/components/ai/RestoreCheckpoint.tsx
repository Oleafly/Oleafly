import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { describeError } from "@/lib/app-error";
import { toast } from "@/lib/toast";
import type { ChatMessage } from "@/store/chats";
import { confirmAction } from "@/store/confirm-dialog";
import { useFilesStore } from "@/store/files";

export function RestoreCheckpoint({
  projectId,
  message,
  latest,
  onRestored,
}: Readonly<{ projectId: string; message: ChatMessage; latest: boolean; onRestored: (messageId: string) => void }>) {
  const { t } = useTranslation(["ai"]);
  const [restoring, setRestoring] = useState(false);
  const { id, checkpointOid, checkpointRestored } = message;
  if (!id || !checkpointOid) return null;
  const restore = async () => {
    if (!latest && !(await confirmAction({ message: t(($) => $.ai.conversation.restoreConfirm) }))) return;
    setRestoring(true);
    try {
      await useFilesStore.getState().restoreFromGit(projectId, checkpointOid);
      onRestored(id);
    } catch (error) {
      toast.error(t(($) => $.ai.toasts.restoreFailed, { error: describeError(error) }));
    } finally {
      setRestoring(false);
    }
  };
  return (
    <div className="mt-1.5 flex items-center justify-end px-1">
      {checkpointRestored ? (
        <span className="text-xs text-muted-foreground">{t(($) => $.ai.conversation.checkpointRestored)}</span>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={restoring}
          data-testid="ai-restore-checkpoint"
          onClick={() => void restore()}
        >
          <RotateCcw aria-hidden className="size-3" />
          {restoring ? t(($) => $.ai.conversation.restoring) : t(($) => $.ai.conversation.restoreCheckpoint)}
        </Button>
      )}
    </div>
  );
}
