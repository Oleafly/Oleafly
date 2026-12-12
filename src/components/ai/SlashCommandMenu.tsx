import {
  forwardRef,
  Fragment,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { slashMenuId, slashOptionId, type ComposerCommand, type SlashMenuMode } from "./composer-command-registry";
import { rankMenuItems } from "./composer/menu-rank";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { Listbox, ListboxHeading, ListboxOption, LISTBOX_CLASS } from "@/components/ui/listbox";
import { cn } from "@/lib/utils";

interface SlashCommandKeyEvent {
  key: string;
  shiftKey?: boolean;
  nativeEvent?: { isComposing?: boolean };
  preventDefault: () => void;
}

export interface SlashCommandMenuHandle {
  handleKeyDown: (event: SlashCommandKeyEvent) => boolean;
}

interface SlashCommandMenuProps {
  commands: ComposerCommand[];
  query: string;
  mode?: SlashMenuMode;
  onSelect: (command: ComposerCommand) => void;
  onClose: () => void;
  onActiveCommandChange?: (commandId: string | null) => void;
  onListedChange?: (listed: boolean) => void;
}

const MENU_PLACE = "absolute bottom-full left-0 z-50 mb-2 w-full";

export function filterSlashCommands(
  commands: readonly ComposerCommand[],
  query: string,
): ComposerCommand[] {
  const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...commands];
  return commands.filter((command) => {
    const searchable =
      `${command.label} ${command.description} ${command.keywords ?? ""}`.toLocaleLowerCase();
    return terms.every((term) => searchable.includes(term));
  });
}

export const SlashCommandMenu = forwardRef<SlashCommandMenuHandle, SlashCommandMenuProps>(
  ({ commands, query, mode = "commands", onSelect, onClose, onActiveCommandChange, onListedChange }, ref) => {
    const { t } = useTranslation(["common", "ai"]);
    const skills = mode === "skills";
    const filteredCommands = useMemo(
      () => (skills ? rankMenuItems(commands, query) : filterSlashCommands(commands, query)),
      [commands, query, skills],
    );
    const listRef = useScrollTopOnChange(query);
    const [activeCommandId, setActiveCommandId] = useState<string | null>(null);
    const selectedIndex = activeCommandId
      ? filteredCommands.findIndex((command) => command.id === activeCommandId)
      : 0;
    const activeIndex = Math.max(selectedIndex, 0);
    const activeCommand = filteredCommands[activeIndex] ?? null;

    useEffect(() => {
      onActiveCommandChange?.(activeCommand?.id ?? null);
    }, [activeCommand?.id, onActiveCommandChange]);

    const listed = filteredCommands.length > 0;
    useLayoutEffect(() => {
      onListedChange?.(listed);
      return () => onListedChange?.(false);
    }, [listed, onListedChange]);

    const select = useCallback(
      (command: ComposerCommand) => {
        command.action();
        onSelect(command);
      },
      [onSelect],
    );

    useImperativeHandle(
      ref,
      () => ({
        handleKeyDown: (event) => {
          if (skills && filteredCommands.length === 0 && event.key === "Escape") {
            event.preventDefault();
            onClose();
            return true;
          }
          if (filteredCommands.length === 0) return false;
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
            if (filteredCommands.length > 0) {
              const direction = event.key === "ArrowDown" ? 1 : -1;
              const nextIndex =
                (activeIndex + direction + filteredCommands.length) % filteredCommands.length;
              setActiveCommandId(filteredCommands[nextIndex]?.id ?? null);
            }
            return true;
          }
          if (event.key === "Enter") {
            if (!activeCommand) return false;
            event.preventDefault();
            select(activeCommand);
            return true;
          }
          return false;
        },
      }),
      [activeCommand, activeIndex, filteredCommands, onClose, select, skills],
    );

    if (filteredCommands.length === 0) {
      if (!skills) return null;
      return (
        <p role="status" className={cn(LISTBOX_CLASS, MENU_PLACE, "px-5 pb-7 pt-3.5 text-xs text-muted-foreground")}>
          {t(($) => $.ai.composer.noSkills)}
        </p>
      );
    }

    return (
      <Listbox
        ref={listRef}
        id={slashMenuId(mode)}
        aria-label={
          skills ? t(($) => $.ai.commands.groups.skills) : t(($) => $.ai.composer.slashMenuAriaLabel)
        }
        className={cn(MENU_PLACE, "max-h-72")}
      >
        {filteredCommands.map((command, index) => {
          const group = skills ? "" : (command.group ?? "");
          const heading = group && group !== (filteredCommands[index - 1]?.group ?? "") ? group : null;
          return (
            <Fragment key={command.id}>
              {heading && <ListboxHeading separated>{heading}</ListboxHeading>}
              <ListboxOption
                id={slashOptionId(mode, command.id)}
                selected={index === activeIndex}
                onHighlight={() => setActiveCommandId(command.id)}
                onChoose={() => select(command)}
                className="items-start gap-2.5 py-2"
              >
                <command.icon className="mt-0.5 size-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium leading-snug">{command.label}</span>
                  <span className="line-clamp-2 block text-[0.6875rem] leading-snug text-muted-foreground">
                    {command.description}
                  </span>
                </span>
              </ListboxOption>
            </Fragment>
          );
        })}
      </Listbox>
    );
  },
);

SlashCommandMenu.displayName = "SlashCommandMenu";
