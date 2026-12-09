import { SquareDot, SquareMinus, SquarePlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DELEGATED_TOOLTIP_ATTRIBUTE } from "@/components/ui/delegated-tooltip";
import type { TurnChangeKind } from "@/lib/agent-turns";
import { cn } from "@/lib/utils";
import { gitStatusMeta } from "./gitStatus";

const GLYPHS = {
  added: { Icon: SquarePlus, status: "A" },
  deleted: { Icon: SquareMinus, status: "D" },
  modified: { Icon: SquareDot, status: "M" },
} as const satisfies Record<TurnChangeKind, unknown>;

export function GitStatusGlyph({ change, className }: Readonly<{ change: TurnChangeKind; className?: string }>) {
  const { t } = useTranslation(["shell"]);
  const { Icon, status } = GLYPHS[change];
  const meta = gitStatusMeta(status);
  const name = t(($) => $.shell.sourceControl.status[meta.name]);
  return (
    <Icon
      role="img"
      aria-label={name}
      data-git-status={change}
      {...{ [DELEGATED_TOOLTIP_ATTRIBUTE]: name }}
      className={cn("size-4 shrink-0", meta.text, className)}
    />
  );
}
