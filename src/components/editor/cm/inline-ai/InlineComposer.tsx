import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bookmark, Settings2, X } from "lucide-react";
import type { ModelPickerModel } from "@/components/ai/assistant-contracts";
import { ChatComposer, type ChatComposerHandle, type SlashItem } from "@/components/ai/composer/ChatComposer";
import { AssistantModelPicker } from "@/components/ai/model-picker/AssistantModelPicker";
import { WorkingLabel } from "@/components/ai/work/TurnWork";
import { MenuRow } from "@/components/ui/menu-row";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import type { ComposerContextItem } from "@/lib/composer-context";
import type { SavedInstruction } from "@/lib/tauri";
import { cn, FROSTED } from "@/lib/utils";
import type { InlineAction } from "./actions";

const NONE: readonly never[] = [];

function ActionList({
  actions,
  engine,
  saved,
  onAction,
  onSaved,
  onManageSaved,
}: Readonly<{
  actions: readonly InlineAction[];
  engine: string | null;
  saved: readonly SavedInstruction[];
  onAction: (action: InlineAction) => void;
  onSaved: (instruction: SavedInstruction) => void;
  onManageSaved: () => void;
}>) {
  const { t } = useTranslation(["editor"]);
  return (
    <div
      data-testid="inline-ai-actions"
      className={cn("mt-1.5 w-72 rounded-xl border p-1 text-popover-foreground shadow-lg", FROSTED)}
    >
      {actions.map((action) => (
        <MenuRow
          key={action.id}
          icon={<action.icon className="size-4 shrink-0" />}
          label={action.label(engine)}
          onClick={() => onAction(action)}
        />
      ))}
      {saved.length > 0 ? (
        <>
          <div className="mx-2 my-1 border-t" />
          <p className="flex h-7 items-center px-2 text-xs font-medium text-muted-foreground">
            {t(($) => $.editor.savedInstructions.label)}
          </p>
          {saved.map((instruction) => (
            <MenuRow
              key={instruction.id}
              icon={<Bookmark className="size-4 shrink-0" />}
              label={<span className="truncate">{instruction.name}</span>}
              onClick={() => onSaved(instruction)}
            />
          ))}
          <MenuRow
            icon={<Settings2 className="size-4 shrink-0" />}
            label={t(($) => $.editor.savedInstructions.manage)}
            onClick={onManageSaved}
            className="text-muted-foreground"
          />
        </>
      ) : null}
    </div>
  );
}

export function InlineComposer({
  chip,
  value,
  onChange,
  onSubmit,
  placeholder,
  busy,
  since,
  working,
  onStop,
  onClose,
  picker,
  effortControl,
  actions,
  engine,
  saved,
  onAction,
  onSaved,
  onManageSaved,
}: Readonly<{
  chip: string | null;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder: string;
  busy: boolean;
  since: number | null;
  working: string;
  onStop: () => void;
  onClose: () => void;
  picker: ModelPickerModel;
  effortControl: ToolbarControl | null;
  actions: readonly InlineAction[] | null;
  engine: string | null;
  saved: readonly SavedInstruction[];
  onAction: (action: InlineAction) => void;
  onSaved: (instruction: SavedInstruction) => void;
  onManageSaved: () => void;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const composerRef = useRef<ChatComposerHandle>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    composerRef.current?.focus();
  }, []);

  const context = useMemo<readonly ComposerContextItem[]>(
    () => (chip ? [{ id: "inline-selection", kind: "selection", refId: "inline-selection", label: chip }] : NONE),
    [chip],
  );
  const slashItems = useMemo<SlashItem[]>(() => {
    const savedGroup = t(($) => $.editor.savedInstructions.label);
    return [
      ...(actions ?? NONE).map((action) => ({
        id: action.id,
        label: action.label(engine),
        icon: action.icon,
        run: () => onAction(action),
      })),
      ...saved.map((instruction) => ({
        id: `saved:${instruction.id}`,
        label: instruction.name,
        description: instruction.text,
        icon: Bookmark,
        group: savedGroup,
        run: () => onSaved(instruction),
      })),
    ];
  }, [actions, engine, onAction, onSaved, saved, t]);
  const pickers = useMemo(() => (effortControl ? [effortControl] : NONE), [effortControl]);

  return (
    <div data-testid="inline-ai-composer" className="whitespace-normal font-sans">
      <ChatComposer
        ref={composerRef}
        size="compact"
        composerId="inline-ai"
        value={value}
        onChange={onChange}
        onSubmit={onSubmit}
        sendBlocked={value.trim() === ""}
        busy={busy}
        onStop={onStop}
        placeholder={placeholder}
        attachments={NONE}
        context={context}
        slashItems={slashItems}
        leading={<AssistantModelPicker model={picker} open={pickerOpen} onOpenChange={setPickerOpen} />}
        pickers={pickers}
        cornerAction={
          <TooltipIconButton
            label={t(($) => $.common.actions.close)}
            keys="Escape"
            size="icon-compact"
            tone="muted"
            onClick={onClose}
          >
            <X />
          </TooltipIconButton>
        }
        labels={{ textarea: placeholder }}
        controlsTestId="inline-ai-controls"
      />
      {busy ? (
        <p data-testid="inline-ai-working" className="flex h-7 min-w-0 items-center gap-1.5 px-2 text-xs text-muted-foreground">
          <span className="ai-shimmer shrink-0 font-medium">
            <WorkingLabel since={since} />
          </span>
          {working ? <span className="truncate">· {working}</span> : null}
        </p>
      ) : null}
      {actions && !busy && value.trim() === "" ? (
        <ActionList
          actions={actions}
          engine={engine}
          saved={saved}
          onAction={onAction}
          onSaved={onSaved}
          onManageSaved={onManageSaved}
        />
      ) : null}
    </div>
  );
}
