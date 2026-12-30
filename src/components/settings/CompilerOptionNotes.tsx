import { Check, CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { InlineAlert } from "@/components/ui/inline-alert";
import { TONES } from "@/components/ui/tones";
import { memoryOption } from "@/lib/compiler-option-suggestions";
import type { CheckedCompilerOptions, CompilerId, CompilerOptionUse } from "@/lib/tauri";
import { COMPILER_NAMES } from "@/lib/tex-compilers";
import { cn } from "@/lib/utils";
import { useEngineStore } from "@/store/engine";

export function useActiveDistribution() {
  return useEngineStore((state) => state.distributions?.find((distro) => distro.active));
}

export function CompilerOptionNotes({
  compiler,
  check,
}: Readonly<{ compiler: CompilerId; check: CheckedCompilerOptions }>) {
  const { t } = useTranslation(["settings"]);
  const active = useActiveDistribution();
  const distribution =
    compiler === "tectonic"
      ? COMPILER_NAMES.tectonic
      : (active?.label ?? t(($) => $.settings.engine.compiling.options.yourDistribution));
  const message = (use: Exclude<CompilerOptionUse, "added">) => {
    if (use === "not_here") return t(($) => $.settings.engine.compiling.options.uses.not_here, { distribution });
    if (use === "no_effect") {
      return t(($) => $.settings.engine.compiling.options.uses.no_effect, { option: memoryOption(active?.kind === "miktex") });
    }
    if (use === "error_setting") {
      return t(($) => $.settings.engine.compiling.options.uses.error_setting, {
        setting: t(($) => $.settings.engine.compiling.despiteErrors.label),
      });
    }
    return t(($) => $.settings.engine.compiling.options.uses[use]);
  };
  const groups = new Map<Exclude<CompilerOptionUse, "added">, string[]>();
  for (const { text, use } of check.options) {
    if (use !== "added") groups.set(use, [...(groups.get(use) ?? []), text]);
  }
  if (check.problem) {
    return (
      <InlineAlert live={false}>
        {t(($) => $.settings.engine.compiling.options.lineErrors[check.problem ?? "open_quote"])}
      </InlineAlert>
    );
  }
  if (groups.size === 0) return null;
  return (
    <ul className="space-y-1">
      {[...groups].map(([use, options]) => {
        const settled = use === "already_on";
        const Icon = settled ? Check : CircleAlert;
        return (
          <li
            key={use}
            data-testid={`compiler-option-note-${use}`}
            className="flex items-start gap-1.5 text-[0.6875rem] leading-relaxed text-muted-foreground"
          >
            <Icon aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", !settled && TONES.amber.icon)} />
            <span className="min-w-0 break-words">
              <code dir="ltr" className="font-mono text-foreground">
                {options.join(" ")}
              </code>{" "}
              {message(use)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
