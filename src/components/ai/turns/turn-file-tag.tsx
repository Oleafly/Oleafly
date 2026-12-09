import { useTranslation } from "react-i18next";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import type { TurnFileState } from "@/lib/agent-turns";

export type TurnFileTagKind = "committed" | "edited" | "reverted" | "partlyReverted" | "accepted";

const VARIANT: Readonly<Record<TurnFileTagKind, BadgeVariant>> = {
  committed: "info",
  edited: "warning",
  reverted: "muted",
  partlyReverted: "muted",
  accepted: "success",
};

export function turnFileTagKind(
  state: TurnFileState,
  commit: string | null | undefined,
  accepted: boolean,
): TurnFileTagKind | null {
  if (commit) return "committed";
  if (state === "edited") return "edited";
  if (state === "undone") return "reverted";
  if (state === "partial") return "partlyReverted";
  return accepted ? "accepted" : null;
}

export function TurnFileTag({
  kind,
  commit,
}: Readonly<{ kind: TurnFileTagKind | null; commit?: string | null }>) {
  const { t } = useTranslation(["annotations"]);
  if (!kind) return null;
  let text = t(($) => $.annotations.turn.accepted);
  if (kind === "committed") text = t(($) => $.annotations.turn.committed, { commit: (commit ?? "").slice(0, 7) });
  else if (kind === "edited") text = t(($) => $.annotations.review.state.edited);
  else if (kind === "reverted") text = t(($) => $.annotations.turn.reverted);
  else if (kind === "partlyReverted") text = t(($) => $.annotations.turn.partlyReverted);
  return (
    <Badge variant={VARIANT[kind]} size="sm" data-turn-tag={kind} className="max-w-40">
      <span className="min-w-0 truncate">{text}</span>
    </Badge>
  );
}
