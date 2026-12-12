import { type ComponentProps, Suspense } from "react";
import { loadNamespace } from "@/i18n";
import { lazy } from "@/lib/preloadable";
import type { TurnChangesCard as Card } from "./TurnChangesCard";

const TurnChangesCard = lazy(
  () =>
    Promise.all([import("./TurnChangesCard"), loadNamespace("annotations")]).then(([module]) => ({
      default: module.TurnChangesCard,
    })),
  { warm: true },
);

export function LazyTurnChangesCard(props: ComponentProps<typeof Card>) {
  return (
    <Suspense fallback={null}>
      <TurnChangesCard {...props} />
    </Suspense>
  );
}
