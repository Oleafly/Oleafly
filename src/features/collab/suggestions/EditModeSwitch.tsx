import { useId } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, MessageSquareDiff, PencilLine } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import type { CollabEditMode, CollabEditModeLock } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { liveReviewProjectId, useCollabLiveStore } from "../live/live-store";
import { canSuggestProjectRole, suggestsOnlyProjectRole } from "../roles";
import { type EditModeState, setAssistantSuggests, setEditMode, useEditMode } from "./edit-mode";

const OPTIONS = [
  { mode: "editing", icon: PencilLine },
  { mode: "suggesting", icon: MessageSquareDiff },
] as const satisfies readonly { mode: CollabEditMode; icon: typeof PencilLine }[];

type Translate = ReturnType<typeof useTranslation<["collab"]>>["t"];

function modeLabel(mode: CollabEditMode, t: Translate): string {
  return mode === "editing" ? t(($) => $.collab.suggestions.mode.editing) : t(($) => $.collab.suggestions.mode.suggesting);
}

function modeHint(mode: CollabEditMode, t: Translate): string {
  return mode === "editing"
    ? t(($) => $.collab.suggestions.mode.editingHint)
    : t(($) => $.collab.suggestions.mode.suggestingHint);
}

function lockedHint(locked: CollabEditModeLock | null, mode: CollabEditMode, t: Translate): string {
  switch (locked) {
    case "reviewer":
      return t(($) => $.collab.suggestions.mode.reviewerHint);
    case "everyone":
      return t(($) => $.collab.suggestions.mode.locked.everyone);
    case "plan":
      return t(($) => $.collab.suggestions.mode.locked.plan);
    case "server":
      return t(($) => $.collab.suggestions.mode.locked.server);
    default:
      return modeHint(mode, t);
  }
}

function LockedMode({ mode, hint }: Readonly<{ mode: CollabEditMode; hint: string }>) {
  const { t } = useTranslation(["collab"]);
  const id = useId();
  const Icon = mode === "editing" ? PencilLine : MessageSquareDiff;
  const label = modeLabel(mode, t);
  return (
    <Tooltip
      label={
        <span className="flex flex-col gap-0.5 text-left">
          <span>{label}</span>
          <span className="font-normal text-muted-foreground">{hint}</span>
        </span>
      }
      side="bottom"
      wide
    >
      <output
        aria-labelledby={`${id}mode ${id}hint`}
        className={cn(
          "flex size-7 items-center justify-center rounded-md border border-border text-foreground",
          mode === "suggesting" ? "bg-primary/10" : "bg-muted/40",
        )}
      >
        <Icon aria-hidden className="size-4" />
        <span id={`${id}mode`} className="sr-only">
          {label}
        </span>
      </output>
      <span id={`${id}hint`} hidden>
        {hint}
      </span>
    </Tooltip>
  );
}

function ModeButtons({ mode, busy }: Readonly<{ mode: CollabEditMode; busy: boolean }>) {
  const { t } = useTranslation(["collab"]);
  return (
    <fieldset
      aria-label={t(($) => $.collab.suggestions.mode.label)}
      className="m-0 flex items-center rounded-md border border-border bg-muted/40 p-0.5"
    >
      {OPTIONS.map(({ mode: option, icon: Icon }) => {
        const active = mode === option;
        return (
          <Tooltip key={option} label={modeHint(option, t)} side="bottom" wide>
            <button
              type="button"
              aria-label={modeLabel(option, t)}
              aria-pressed={active}
              disabled={busy}
              onClick={() => void setEditMode(option)}
              className={cn(
                "flex size-7 items-center justify-center rounded transition-colors disabled:pointer-events-none",
                active
                  ? "bg-primary/10 text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground",
              )}
            >
              <Icon className="size-4" aria-hidden />
            </button>
          </Tooltip>
        );
      })}
    </fieldset>
  );
}

type MenuState = Pick<EditModeState, "mode" | "everyone" | "guests" | "assistant" | "busy">;

function OptionsMenu({ edit, others }: Readonly<{ edit: MenuState; others: boolean }>) {
  const { t } = useTranslation(["collab"]);
  const label = t(($) => $.collab.suggestions.mode.options);
  const suggesting = edit.mode === "suggesting";
  const toggle = (scope: "everyone" | "guests") => (checked: boolean) =>
    void setEditMode(checked ? "suggesting" : "editing", scope);
  return (
    <DropdownMenu>
      <Tooltip label={label} side="bottom">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={label}
            className="flex h-7 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground"
          >
            <ChevronDown aria-hidden className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-72">
        {edit.assistant === null ? null : (
          <DropdownMenuCheckboxItem
            checked={edit.assistant || suggesting}
            disabled={edit.busy || suggesting}
            onCheckedChange={(checked) => void setAssistantSuggests(checked)}
          >
            {t(($) => $.collab.suggestions.mode.assistant)}
          </DropdownMenuCheckboxItem>
        )}
        {others && edit.assistant !== null ? <DropdownMenuSeparator /> : null}
        {others ? <DropdownMenuLabel>{t(($) => $.collab.suggestions.mode.others)}</DropdownMenuLabel> : null}
        {!others || edit.everyone === null ? null : (
          <DropdownMenuCheckboxItem
            checked={edit.everyone}
            disabled={edit.busy}
            onCheckedChange={toggle("everyone")}
          >
            {t(($) => $.collab.suggestions.mode.forEveryone)}
          </DropdownMenuCheckboxItem>
        )}
        {!others || edit.guests === null ? null : (
          <DropdownMenuCheckboxItem checked={edit.guests} disabled={edit.busy} onCheckedChange={toggle("guests")}>
            {t(($) => $.collab.suggestions.mode.forGuests)}
          </DropdownMenuCheckboxItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function EditModeSwitch({ projectId }: Readonly<{ projectId: string }>) {
  const { t } = useTranslation(["collab"]);
  const role = useCollabLiveStore((state) => (liveReviewProjectId(state) === projectId ? state.role : null));
  const edit = useEditMode(
    useShallow((state) => ({
      projectId: state.projectId,
      mode: state.mode,
      switchable: state.switchable,
      locked: state.locked,
      everyone: state.everyone,
      guests: state.guests,
      manage: state.manage,
      assistant: state.assistant,
      busy: state.busy,
    })),
  );
  if (!canSuggestProjectRole(role) || edit.projectId !== projectId) return null;
  const reviewer = suggestsOnlyProjectRole(role);
  const mode = reviewer ? "suggesting" : edit.mode;
  if (mode === null) return null;
  const others = edit.manage && (edit.everyone !== null || edit.guests !== null);
  return (
    <div data-toolbar-item="suggesting" className="flex w-max shrink-0 items-center gap-0.5">
      {edit.switchable && !reviewer ? (
        <ModeButtons mode={mode} busy={edit.busy} />
      ) : (
        <LockedMode mode={mode} hint={lockedHint(reviewer ? "reviewer" : edit.locked, mode, t)} />
      )}
      {others || edit.assistant !== null ? <OptionsMenu edit={edit} others={others} /> : null}
    </div>
  );
}
