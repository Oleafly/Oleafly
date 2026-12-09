import { useTranslation } from "react-i18next";
import { DropdownMenuCheckboxItem, DropdownMenuLabel, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { ToolbarMenuButton } from "@/components/ui/toolbar-overflow";
import { formatTime } from "@/lib/intl";
import { LATEST, type TurnSelection } from "./changes-session";
import type { ConversationTurn } from "./conversation-turns";

export function useTurnLabel(): (turns: readonly ConversationTurn[], turn: ConversationTurn) => string {
  const { t } = useTranslation(["annotations"]);
  return (turns, turn) =>
    turns[0] === turn
      ? t(($) => $.annotations.diff.latestTurn)
      : t(($) => $.annotations.diff.turnNumber, { number: turn.number });
}

export function TurnPicker({
  turns,
  turn,
  selection,
  onSelect,
}: Readonly<{
  turns: readonly ConversationTurn[];
  turn: ConversationTurn;
  selection: TurnSelection;
  onSelect: (selection: TurnSelection) => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const label = useTurnLabel()(turns, turn);
  return (
    <ToolbarMenuButton
      label={t(($) => $.annotations.diff.turnPicker, { label })}
      icon={<span className="max-w-40 truncate text-xs font-medium text-foreground">{label}</span>}
      className="min-w-0"
      contentClassName="max-h-80 min-w-56"
    >
      <DropdownMenuCheckboxItem checked={selection.mode === "latest"} onSelect={() => onSelect(LATEST)}>
        {t(($) => $.annotations.diff.latestTurn)}
      </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t(($) => $.annotations.diff.turnsHeading)}</DropdownMenuLabel>
      {turns.map((entry) => (
        <DropdownMenuCheckboxItem
          key={entry.snapshotId}
          checked={selection.mode === "pinned" && selection.snapshotId === entry.snapshotId}
          onSelect={() => onSelect({ mode: "pinned", snapshotId: entry.snapshotId })}
        >
          <span className="min-w-0 flex-1 truncate">{t(($) => $.annotations.diff.turnNumber, { number: entry.number })}</span>
          {entry.createdAt === null ? null : (
            <span className="ml-4 shrink-0 text-xs tabular-nums text-muted-foreground">{formatTime(entry.createdAt)}</span>
          )}
        </DropdownMenuCheckboxItem>
      ))}
    </ToolbarMenuButton>
  );
}
