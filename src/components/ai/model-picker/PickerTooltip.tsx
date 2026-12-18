import { useTranslation } from "react-i18next";
import type { ModelPickerModel } from "@/components/ai/assistant-contracts";
import { ContextRing } from "@/components/ai/usage/ContextRing";

export default function PickerTooltip({
  model,
  unavailable = false,
}: Readonly<{ model: ModelPickerModel; unavailable?: boolean }>) {
  const { t } = useTranslation(["common", "ai"]);
  const usage = model.usage;
  let contextLine: string | null = null;
  if (usage) contextLine = usage.line ?? (usage.snapshot.context ? t(($) => $.ai.usage.contextUnknown) : null);
  const name = model.effortLabel
    ? t(($) => $.ai.models.withEffort, { model: model.selectedLabel, effort: model.effortLabel })
    : model.selectedLabel;
  const note = unavailable ? t(($) => $.ai.models.unavailableNote) : null;
  if (!usage || !contextLine) {
    return (
      <>
        <span className="block">{name}</span>
        {note && <span className="block font-normal">{note}</span>}
      </>
    );
  }
  return (
    <span className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-0.5">
      <ContextRing snapshot={usage.snapshot} className="size-3.5" />
      <span className="font-normal">{contextLine}</span>
      <span className="col-start-2">{name}</span>
      {note && <span className="col-start-2 font-normal">{note}</span>}
    </span>
  );
}
