import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import type { ChatTreeMode } from "@/lib/chat-trees";

export function DeleteConversationDialog({
  open,
  agent,
  tree = null,
  onCancel,
  onConfirm,
}: Readonly<{
  open: boolean;
  agent: string | null;
  tree?: ChatTreeMode | null;
  onCancel(): void;
  onConfirm(fromAgent: boolean): void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const [fromAgent, setFromAgent] = useState(false);
  const fromAgentId = useId();
  useEffect(() => {
    if (open) setFromAgent(false);
  }, [open]);
  return (
    <ConfirmationDialog
      open={open}
      destructive
      title={t(($) => $.ai.acp.history.deleteTitle)}
      description={
        tree
          ? `${t(($) => $.ai.acp.history.deleteDescription)} ${
              tree === "worktree" ? t(($) => $.ai.trees.deleteNote.worktree) : t(($) => $.ai.trees.deleteNote.copy)
            }`
          : t(($) => $.ai.acp.history.deleteDescription)
      }
      confirmLabel={t(($) => $.ai.acp.history.delete)}
      onCancel={onCancel}
      onConfirm={() => onConfirm(fromAgent)}
    >
      {agent ? (
        <label htmlFor={fromAgentId} className="mt-2 flex items-center gap-2 text-sm">
          <Checkbox id={fromAgentId} checked={fromAgent} onCheckedChange={(checked) => setFromAgent(checked === true)} />
          {t(($) => $.ai.acp.history.deleteFromAgent, { agent })}
        </label>
      ) : null}
    </ConfirmationDialog>
  );
}
