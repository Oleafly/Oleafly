import { PictureInPicture2 } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { HeaderAction } from "@/components/ai/assistant-contracts";
import { useSettingsStore } from "@/store/settings";

function floatAssistant(): void {
  useSettingsStore.getState().setChatFloating(true);
}

export function useFloatAction(disabled = false): HeaderAction | null {
  const { t } = useTranslation(["ai"]);
  const floating = useSettingsStore((state) => state.chatFloating);
  const label = t(($) => $.ai.shell.float);
  return useMemo(
    () =>
      floating
        ? null
        : {
            id: "float",
            label,
            icon: PictureInPicture2,
            disabled,
            testId: "ai-chat-float",
            onSelect: floatAssistant,
          },
    [floating, disabled, label],
  );
}
