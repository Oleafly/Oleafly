import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { DownloadButton } from "@/components/ui/download-button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { RatingBars } from "@/components/ui/rating-bars";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { DICTATION_MODELS, type DictationModelId, modelMegabytes } from "@/lib/dictation";
import { formatNumber } from "@/lib/intl";
import { cn } from "@/lib/utils";
import { useDictationStore } from "@/store/dictation";

export const DICTATION_MODEL_RATINGS: Record<DictationModelId, { speed: number; accuracy: number }> = {
  base: { speed: 5, accuracy: 3 },
  small: { speed: 4, accuracy: 4 },
  "large-v3-turbo": { speed: 3, accuracy: 5 },
};

export function useDictationModelNames(): Record<DictationModelId, string> {
  const { t } = useTranslation(["common", "settings"]);
  return {
    base: t(($) => $.settings.ai.dictation.model.names.base),
    small: t(($) => $.settings.ai.dictation.model.names.small),
    "large-v3-turbo": t(($) => $.settings.ai.dictation.model.names.best),
  };
}

function ModelAction({ id, removable }: Readonly<{ id: DictationModelId; removable: boolean }>) {
  const { t } = useTranslation(["common", "settings"]);
  const info = useDictationStore((state) => state.models?.find((model) => model.id === id));
  const progress = useDictationStore((state) => state.progress[id]);
  const download = useDictationStore((state) => state.download);
  const cancelDownload = useDictationStore((state) => state.cancelDownload);
  const remove = useDictationStore((state) => state.remove);
  if (progress !== undefined) {
    return (
      <span className="flex items-center justify-end gap-1">
        <span className="text-muted-foreground tabular-nums">
          {formatNumber(progress, { style: "percent", maximumFractionDigits: 0 })}
        </span>
        <TooltipIconButton
          label={t(($) => $.common.actions.cancel)}
          side="top"
          tone="muted"
          onClick={() => cancelDownload(id)}
          data-testid={`dictation-model-cancel-${id}`}
        >
          <X />
        </TooltipIconButton>
      </span>
    );
  }
  if (info?.state === "ready") {
    return (
      <span className="flex items-center justify-end gap-1">
        <Badge variant="success" size="sm">{t(($) => $.settings.ai.dictation.model.ready)}</Badge>
        {removable && (
          <TooltipIconButton
            label={t(($) => $.common.actions.remove)}
            side="top"
            tone="muted"
            danger
            onClick={() => void remove(id)}
            data-testid={`dictation-model-remove-${id}`}
          >
            <Trash2 />
          </TooltipIconButton>
        )}
      </span>
    );
  }
  if (!info) return null;
  return (
    <span className="flex justify-end">
      <DownloadButton
        label={t(($) => $.settings.ai.dictation.model.download)}
        onClick={() => void download(id)}
        data-testid={`dictation-model-download-${id}`}
      />
    </span>
  );
}

export function DictationModelTable({
  removable = true,
  className,
}: Readonly<{ removable?: boolean; className?: string }>) {
  const { t } = useTranslation(["common", "settings"]);
  const models = useDictationStore((state) => state.models);
  const chosen = useDictationStore((state) => state.model);
  const failures = useDictationStore((state) => state.failures);
  const setPreference = useDictationStore((state) => state.setPreference);
  const refreshModels = useDictationStore((state) => state.refreshModels);
  const names = useDictationModelNames();
  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);
  const failed = DICTATION_MODELS.filter((id) => failures[id]);
  return (
    <div className={cn("grid gap-2", className)}>
      <RadioGroup
        value={chosen}
        onValueChange={(value) => setPreference({ model: value as DictationModelId })}
        aria-label={t(($) => $.settings.ai.dictation.model.label)}
      >
      <Table data-testid="dictation-models" containerClassName="rounded-lg border">
        <TableHeader>
          <TableRow>
            <TableHead>{t(($) => $.settings.ai.dictation.model.columns.model)}</TableHead>
            <TableHead>{t(($) => $.settings.ai.dictation.model.columns.speed)}</TableHead>
            <TableHead>{t(($) => $.settings.ai.dictation.model.columns.accuracy)}</TableHead>
            <TableHead className="text-right">{t(($) => $.settings.ai.dictation.model.columns.size)}</TableHead>
            <TableHead>
              <span className="sr-only">{t(($) => $.settings.ai.dictation.model.columns.status)}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {DICTATION_MODELS.map((id) => {
            const info = models?.find((model) => model.id === id);
            const ready = info?.state === "ready";
            const selected = id === chosen;
            const ratings = DICTATION_MODEL_RATINGS[id];
            return (
              <TableRow
                key={id}
                data-testid={`dictation-model-${id}`}
                aria-selected={selected}
                className={cn(ready && "cursor-pointer", selected && "bg-primary/5")}
                onClick={(event) => {
                  if (!ready || (event.target as HTMLElement).closest("button, label")) return;
                  setPreference({ model: id });
                }}
              >
                <TableCell>
                  <span className="flex items-center gap-2">
                    <RadioGroupItem id={`dictation-model-choose-${id}`} value={id} disabled={!ready} />
                    <label
                      htmlFor={`dictation-model-choose-${id}`}
                      className={cn("whitespace-nowrap text-sm font-medium", ready ? "cursor-pointer" : "text-muted-foreground")}
                    >
                      {names[id]}
                    </label>
                  </span>
                </TableCell>
                <TableCell>
                  <RatingBars
                    value={ratings.speed}
                    label={t(($) => $.settings.ai.dictation.model.speedRating, { value: ratings.speed })}
                  />
                </TableCell>
                <TableCell>
                  <RatingBars
                    value={ratings.accuracy}
                    label={t(($) => $.settings.ai.dictation.model.accuracyRating, { value: ratings.accuracy })}
                  />
                </TableCell>
                <TableCell className="whitespace-nowrap text-right text-muted-foreground tabular-nums">
                  {info
                    ? t(($) => $.settings.downloads.size.megabytes, { value: formatNumber(modelMegabytes(info.bytes)) })
                    : ""}
                </TableCell>
                <TableCell>
                  <ModelAction id={id} removable={removable} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      </RadioGroup>
      {failed.map((id) => (
        <InlineAlert key={id}>
          {t(($) => $.settings.ai.dictation.model.downloadFailed, { message: failures[id] ?? "" })}
        </InlineAlert>
      ))}
    </div>
  );
}
