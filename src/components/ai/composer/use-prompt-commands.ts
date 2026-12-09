import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { scheduleIdle } from "@/lib/idle";
import { logError } from "@/lib/log";
import { useFilesStore } from "@/store/files";
import type { SlashItem } from "./types";

type PromptShortcuts = typeof import("@/components/ai/prompt-shortcuts");

const NO_PROMPTS: readonly SlashItem[] = [];

let loaded: PromptShortcuts | null = null;

export function usePromptCommands(enabled: boolean, onPick: (text: string) => void): readonly SlashItem[] {
  const { t } = useTranslation(["common", "ai"]);
  const profile = useFilesStore((state) => state.engine.capabilities.formatting_profile);
  const [shortcuts, setShortcuts] = useState(loaded);
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    if (!enabled || shortcuts) return;
    let live = true;
    const cancel = scheduleIdle(
      () => {
        import("@/components/ai/prompt-shortcuts").then(
          (module) => {
            loaded = module;
            if (live) setShortcuts(module);
          },
          (error: unknown) => void logError("load prompt shortcuts", error),
        );
      },
      { fallbackMs: 200, timeout: 2_000 },
    );
    return () => {
      live = false;
      cancel();
    };
  }, [enabled, shortcuts]);
  return useMemo(() => {
    if (!enabled || !shortcuts) return NO_PROMPTS;
    const group = t(($) => $.ai.composer.prompts);
    return shortcuts.promptCategories(profile).flatMap((category) =>
      category.items.map((item) => ({
        id: `prompt:${item.id}`,
        label: item.label,
        description: item.description,
        icon: item.icon,
        group,
        keywords: category.label,
        run: () => pick.current(item.prompt),
      })),
    );
  }, [enabled, profile, shortcuts, t]);
}
