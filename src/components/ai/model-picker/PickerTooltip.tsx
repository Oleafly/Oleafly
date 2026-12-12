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
  return (
    <>
      {usage && (
        <span className="mb-0.5 flex items-center gap-1.5 font-normal">
          <ContextRing snapshot={usage.snapshot} className="size-3.5" />
          {contextLine}
        </span>
      )}
      <span className="block">
        {model.effortLabel
          ? t(($) => $.ai.models.withEffort, { model: model.selectedLabel, effort: model.effortLabel })
          : model.selectedLabel}
      </span>
      {unavailable && <span className="block font-normal">{t(($) => $.ai.models.unavailableNote)}</span>}
    </>
  );
}
