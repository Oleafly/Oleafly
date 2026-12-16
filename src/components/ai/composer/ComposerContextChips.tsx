import { memo, useMemo, useSyncExternalStore } from "react";
import { Quote, TextQuote } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Tooltip } from "@/components/ui/tooltip";
import {
  type ComposerContextIcon,
  type ComposerContextItem,
  composerContextInfo,
  subscribeComposerContextKinds,
} from "@/lib/composer-context";
import { cn } from "@/lib/utils";
import { ComposerChip } from "./ComposerChip";
import { FewChips } from "./FewChips";

const PREVIEW_LINES = 8;
const PREVIEW_LINE_CHARS = 160;
const PREVIEW_CHARS = 1_000;
const KIND_ICONS: Readonly<Record<string, ComposerContextIcon>> = { selection: TextQuote };
const KIND_COLORS: Readonly<Record<string, string>> = { selection: "text-[#06b6d4]" };

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function contextPreview(text: string): string {
  const lines = text.split("\n").slice(0, PREVIEW_LINES);
  return clip(lines.map((line) => clip(line, PREVIEW_LINE_CHARS)).join("\n"), PREVIEW_CHARS);
}

function ContextChip({ item, onRemove }: Readonly<{ item: ComposerContextItem; onRemove?: (id: string) => void }>) {
  const { t } = useTranslation(["common", "ai"]);
  const info = () => composerContextInfo(item.kind);
  const { icon: Icon = KIND_ICONS[item.kind] ?? Quote, preview } = useSyncExternalStore(
    subscribeComposerContextKinds,
    info,
    info,
  );
  const shown = useMemo(() => {
    const text = preview?.(item.refId);
    return text ? contextPreview(text) : null;
  }, [preview, item.refId]);
  return (
    <Tooltip
      label={<span className="block whitespace-pre-wrap font-mono">{shown}</span>}
      side="top"
      wide
      suppressed={!shown}
    >
      <ComposerChip
        icon={<Icon className={cn("size-3 shrink-0", KIND_COLORS[item.kind])} />}
        label={item.label}
        removeLabel={t(($) => $.ai.composer.removeContext, { label: item.label })}
        onRemove={onRemove ? () => onRemove(item.id) : undefined}
        testId="composer-context-chip"
        kind={item.kind}
      />
    </Tooltip>
  );
}

export const ComposerContextChips = memo(function ComposerContextChips({
  items,
  onRemove,
}: Readonly<{
  items: readonly ComposerContextItem[];
  onRemove?: (id: string) => void;
}>) {
  if (items.length === 0) return null;
  return (
    <div className="contents">
      <FewChips items={items} onClear={onRemove ? () => items.forEach((item) => { onRemove(item.id); }) : undefined}>
        {(item) => <ContextChip key={item.id} item={item} onRemove={onRemove} />}
      </FewChips>
    </div>
  );
});
