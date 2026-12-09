import { Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import { COPY_BUTTON_CLASS } from "@/components/ui/copyable-block";
import type { CodeBlockInfo } from "@/components/ui/markdown";
import { Tooltip } from "@/components/ui/tooltip";
import { reportLaunchFailure, runInTerminal, shellBlockCommand } from "@/lib/terminal-launch";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";

export function TerminalRunAction({ language, source }: Readonly<CodeBlockInfo>) {
  const { t } = useTranslation(["ai"]);
  const project = useFilesStore((state) => state.projectId !== null);
  const command = project ? shellBlockCommand(language, source) : null;
  if (!command) return null;
  const label = t(($) => $.ai.chat.codeBlock.runInTerminal);
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        data-testid="code-block-run-in-terminal"
        onClick={() => void runInTerminal(command).catch(reportLaunchFailure)}
        className={cn(COPY_BUTTON_CLASS, "after:hidden")}
      >
        <Play aria-hidden className="size-3.5" />
      </button>
    </Tooltip>
  );
}
