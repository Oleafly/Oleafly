import { MessageCircleMore } from "lucide-react";
import { AgentLogo } from "@/components/ai/acp/AgentLogo";
import { ProviderLogo } from "@/components/ai/ProviderLogo";
import { cn } from "@/lib/utils";
import type { HistoryEntry } from "./conversation-history";

const ROW_LOGO = "mt-0.5 flex size-4 shrink-0 items-center justify-center [&>*]:max-h-4 [&>*]:max-w-4";

export function HistoryIcon({
  entry,
  current = false,
  className,
}: Readonly<{ entry: HistoryEntry; current?: boolean; className?: string }>) {
  if (entry.kind === "acp") {
    return (
      <span aria-hidden className={cn(ROW_LOGO, className)}>
        <AgentLogo agentId={entry.session.agentId} size={16} />
      </span>
    );
  }
  if (entry.chat.model) {
    return (
      <span aria-hidden className={cn(ROW_LOGO, className)}>
        <ProviderLogo providerId={entry.chat.model.providerId} size={16} />
      </span>
    );
  }
  return (
    <MessageCircleMore
      aria-hidden
      className={cn("mt-0.5 size-4 shrink-0", current ? "text-primary" : "text-muted-foreground", className)}
    />
  );
}

