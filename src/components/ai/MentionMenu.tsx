import {
  forwardRef,
  type ReactNode,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from "react";
import { Bot, File, Folder } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { mentionInsertText } from "@/lib/composer-tokens";
import { basename } from "@/lib/path-utils";
import { Listbox, ListboxHeading, ListboxOption } from "@/components/ui/listbox";
import type { MentionAgent, MentionEntry, MentionSelection } from "./mention-entries";

type MentionItem =
  | { kind: "file"; key: string; entry: MentionEntry }
  | { kind: "agent"; key: string; target: MentionAgent };

function agentMentionKey(target: MentionAgent): string {
  return `agent:${target.id}`;
}

interface MentionKeyEvent {
  key: string;
  shiftKey?: boolean;
  nativeEvent?: { isComposing?: boolean };
  preventDefault: () => void;
}

export interface MentionMenuHandle {
  handleKeyDown: (event: MentionKeyEvent) => boolean;
}

interface MentionMenuProps {
  entries: readonly MentionEntry[];
  agents?: readonly MentionAgent[];
  onSelect: (selection: MentionSelection) => void;
  onClose: () => void;
  onActiveEntryChange?: (key: string | null) => void;
}

export const MentionMenu = forwardRef<MentionMenuHandle, MentionMenuProps>(
  ({ entries, agents = [], onSelect, onClose, onActiveEntryChange }, ref) => {
    const { t } = useTranslation(["common", "ai"]);
    const items = useMemo<MentionItem[]>(
      () => [
        ...agents.map((target) => ({ kind: "agent" as const, key: agentMentionKey(target), target })),
        ...entries.map((entry) => ({ kind: "file" as const, key: entry.path, entry })),
      ],
      [agents, entries],
    );
    const listRef = useScrollTopOnChange(items.map((item) => item.key).join("\n"));
    const [activeKey, setActiveKey] = useState<string | null>(null);
    const selectedIndex = activeKey ? items.findIndex((item) => item.key === activeKey) : 0;
    const activeIndex = Math.max(selectedIndex, 0);
    const activeItem = items[activeIndex] ?? null;
    const activeItemKey = activeItem?.key ?? null;

    useEffect(() => {
      onActiveEntryChange?.(activeItemKey);
    }, [activeItemKey, onActiveEntryChange]);

    const select = useCallback(
      (item: MentionItem) => {
        if (item.kind === "agent") {
          onSelect({ kind: "agent", target: item.target, text: `@${item.target.id} ` });
          return;
        }
        onSelect({
          kind: "file",
          ...item.entry,
          text: mentionInsertText(item.entry.path, item.entry.isDir),
        });
      },
      [onSelect],
    );

    useImperativeHandle(
      ref,
      () => ({
        handleKeyDown: (event) => {
          if (items.length === 0) return false;
          if (
            event.nativeEvent?.isComposing ||
            (event.key === "Enter" && event.shiftKey)
          ) {
            return false;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
            return true;
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const direction = event.key === "ArrowDown" ? 1 : -1;
            const nextIndex = (activeIndex + direction + items.length) % items.length;
            setActiveKey(items[nextIndex]?.key ?? null);
            return true;
          }
          if (event.key === "Enter" || event.key === "Tab") {
            if (!activeItem) return false;
            event.preventDefault();
            select(activeItem);
            return true;
          }
          return false;
        },
      }),
      [activeItem, activeIndex, items, onClose, select],
    );

    if (items.length === 0) return null;

    const showHeadings = agents.length > 0 && entries.length > 0;

    return (
      <Listbox
        ref={listRef}
        id="ai-mention-menu"
        aria-label={
          agents.length > 0
            ? t(($) => $.ai.composer.mentionMenuAgentsAndFiles)
            : t(($) => $.ai.composer.mentionMenuFiles)
        }
        className="absolute bottom-full left-0 z-50 mb-2 max-h-72 w-full"
      >
        {items.map((item, index) => {
          const selected = index === activeIndex;
          const option = (id: string, children: ReactNode) => (
            <ListboxOption
              id={id}
              selected={selected}
              onHighlight={() => setActiveKey(item.key)}
              onChoose={() => select(item)}
            >
              {children}
            </ListboxOption>
          );
          if (item.kind === "agent") {
            const { target } = item;
            return (
              <div key={item.key}>
                {showHeadings && index === 0 && (
                  <ListboxHeading className="pt-0.5">{t(($) => $.ai.composer.mentionHeadingAgents)}</ListboxHeading>
                )}
                {option(
                  `ai-mention-${item.key}`,
                  <>
                    <Bot className="size-4 shrink-0 text-primary" />
                    <span className="min-w-0 flex-1 truncate text-xs leading-snug">
                      <span className="font-medium">{target.label}</span>
                      <span className="text-muted-foreground"> · {target.detail}</span>
                    </span>
                  </>,
                )}
              </div>
            );
          }
          const { entry } = item;
          const name = basename(entry.path);
          const directory = entry.path.slice(0, entry.path.length - name.length);
          const Icon = entry.isDir ? Folder : File;
          return (
            <div key={item.key}>
              {showHeadings && index === agents.length && (
                <ListboxHeading>{t(($) => $.ai.composer.mentionHeadingFiles)}</ListboxHeading>
              )}
              {option(
                `ai-mention-${entry.path}`,
                <>
                  <Icon className="size-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1 truncate text-xs leading-snug">
                    {directory && <span className="text-muted-foreground">{directory}</span>}
                    <span className="font-medium">{name}</span>
                    {entry.isDir && <span className="text-muted-foreground">/</span>}
                  </span>
                </>,
              )}
            </div>
          );
        })}
      </Listbox>
    );
  },
);

MentionMenu.displayName = "MentionMenu";
