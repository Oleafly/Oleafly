import { WandSparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  AttachedNoticeStack,
  type AttachedNoticeMenuItem,
} from "@/components/ui/attached-notice";
import { DiffStat } from "@/components/ui/diff-stat";
import { diffWords } from "@/lib/diff-words";
import { cn, FROSTED } from "@/lib/utils";
import { wordChanges } from "./diff-ranges";

export function InlineReviewStrip({
  original,
  proposed,
  version,
  versions,
  onAccept,
  onReject,
  onRetry,
  onShowVersion,
  onContinue,
  onCopy,
  onSave,
}: Readonly<{
  original: string;
  proposed: string;
  version: number;
  versions: number;
  onAccept: () => void;
  onReject: () => void;
  onRetry: () => void;
  onShowVersion: (index: number) => void;
  onContinue: () => void;
  onCopy: () => void;
  onSave?: () => void;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const { added, removed } = wordChanges(original, proposed);
  const menu: AttachedNoticeMenuItem[] = [];
  if (version > 0) {
    menu.push({ id: "previous", label: t(($) => $.editor.inlineAi.previousVersion), onSelect: () => onShowVersion(version - 1) });
  }
  if (version < versions - 1) {
    menu.push({ id: "next", label: t(($) => $.editor.inlineAi.nextVersion), onSelect: () => onShowVersion(version + 1) });
  }
  menu.push(
    { id: "chat", label: t(($) => $.editor.inlineAi.openInChat), onSelect: onContinue, testId: "inline-ai-open-chat" },
    { id: "copy", label: t(($) => $.editor.inlineAi.copyRevised), onSelect: onCopy },
  );
  if (onSave) {
    menu.push({
      id: "save",
      label: t(($) => $.editor.savedInstructions.save),
      onSelect: onSave,
      testId: "inline-ai-save-instruction",
    });
  }
  return (
    <AttachedNoticeStack
      items={[
        {
          id: "inline-ai-review",
          group: "attention",
          tone: "neutral",
          layout: "approval",
          icon: WandSparkles,
          title: t(($) => $.editor.inlineAi.resultLabel),
          count:
            versions > 1
              ? t(($) => $.editor.inlineAi.version, { current: version + 1, total: versions })
              : undefined,
          stat: { added, removed, unit: "words" },
          actions: [
            { id: "retry", label: t(($) => $.editor.inlineAi.retry), variant: "ghost", onSelect: onRetry, testId: "inline-ai-retry" },
            { id: "reject", label: t(($) => $.editor.inlineAi.reject), variant: "secondary", onSelect: onReject, testId: "inline-ai-reject" },
            { id: "accept", label: t(($) => $.editor.inlineAi.accept), variant: "primary", onSelect: onAccept, testId: "inline-ai-accept" },
          ],
          menu: { label: t(($) => $.editor.inlineAi.more), items: menu, testId: "inline-ai-more" },
          testId: "inline-ai-review",
        },
      ]}
    />
  );
}

export function InlineCompare({ original, proposed }: Readonly<{ original: string; proposed: string }>) {
  const { t } = useTranslation(["editor"]);
  const parts = diffWords(original, proposed);
  const { added, removed } = wordChanges(original, proposed);
  const column = (kind: "del" | "add") => {
    let offset = 0;
    return parts.map((part) => {
      const at = offset;
      if (part.kind === "same" || part.kind === kind) offset += part.text.length;
      if (part.kind === "same") return part.text;
      if (part.kind !== kind) return null;
      return (
        <span key={`${kind}-${at}`} className={kind === "del" ? "cm-inline-del" : "cm-inline-add"}>
          {part.text}
        </span>
      );
    });
  };
  return (
    <div
      data-testid="inline-ai-compare"
      className={cn(
        "relative grid grid-cols-2 overflow-hidden rounded-composer border pt-3 text-popover-foreground shadow-xs dark:shadow-none",
        FROSTED,
      )}
    >
      <section className="min-w-0 border-r">
        <h3 className="flex h-8 items-center gap-2 border-b px-3 text-xs font-medium text-muted-foreground">
          {t(($) => $.editor.inlineAi.original)}
          <DiffStat added={null} removed={removed} unit="words" />
        </h3>
        <p className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-sm leading-relaxed">
          {column("del")}
        </p>
      </section>
      <section className="min-w-0">
        <h3 className="flex h-8 items-center gap-2 border-b px-3 text-xs font-medium text-muted-foreground">
          {t(($) => $.editor.inlineAi.revised)}
          <DiffStat added={added} removed={null} unit="words" />
        </h3>
        <p className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-sm leading-relaxed">
          {column("add")}
        </p>
      </section>
    </div>
  );
}
