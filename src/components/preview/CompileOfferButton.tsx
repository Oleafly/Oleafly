import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import type { CompileOfferChoice } from "@/lib/compile-offer-view";
import { usePreviewHost, useWorkspace } from "./preview-host";

export type CompileOfferPlacement = "preview" | "log" | "toolbar";

const TEST_IDS: Record<CompileOfferPlacement, string> = {
  preview: "preview-compile-offer",
  log: "log-compile-offer",
  toolbar: "toolbar-compile-offer",
};

export function useCompileOffers(placement: CompileOfferPlacement): {
  offers: readonly CompileOfferChoice[];
  run: (offer: CompileOfferChoice) => void;
} {
  const host = usePreviewHost();
  const choices = useWorkspace((workspace) => workspace?.offer ?? null);
  const kinds = choices?.map((choice) => choice.action.kind).join(",") ?? "";
  useEffect(() => {
    if (kinds) host.send({ action: "load-stores" });
  }, [host, kinds]);
  const compact = placement !== "preview";
  return {
    offers: (choices ?? []).filter((choice) => !(compact && choice.previewOnly)),
    run: (offer) => host.send({ action: "offer", offer: offer.action }),
  };
}

export function CompileOfferItem({
  placement,
  offer,
  onRun,
}: Readonly<{ placement: CompileOfferPlacement; offer: CompileOfferChoice; onRun: (offer: CompileOfferChoice) => void }>) {
  const compact = placement !== "preview";
  let variant: "outline" | "ghost" | "ghostPrimary" = "outline";
  if (compact) variant = offer.primary ? "ghostPrimary" : "ghost";
  return (
    <Button
      size={compact ? "xs" : "sm"}
      variant={variant}
      data-testid={`${TEST_IDS[placement]}${offer.suffix}`}
      data-runtime-need={offer.need}
      disabled={offer.disabled}
      onClick={() => onRun(offer)}
    >
      {offer.label}
    </Button>
  );
}

export function CompileOfferButton({ placement }: Readonly<{ placement: CompileOfferPlacement }>) {
  const { offers, run } = useCompileOffers(placement);
  return (
    <>
      {offers.map((offer) => (
        <CompileOfferItem key={offer.suffix} placement={placement} offer={offer} onRun={run} />
      ))}
    </>
  );
}
