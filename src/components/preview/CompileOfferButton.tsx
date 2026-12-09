import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { usePreviewHost, useWorkspace } from "./preview-host";

export type CompileOfferPlacement = "preview" | "log" | "toolbar";

const TEST_IDS: Record<CompileOfferPlacement, string> = {
  preview: "preview-compile-offer",
  log: "log-compile-offer",
  toolbar: "toolbar-compile-offer",
};

export function CompileOfferButton({ placement }: Readonly<{ placement: CompileOfferPlacement }>) {
  const host = usePreviewHost();
  const choices = useWorkspace((workspace) => workspace?.offer ?? null);
  const kinds = choices?.map((choice) => choice.action.kind).join(",") ?? "";
  useEffect(() => {
    if (kinds) host.send({ action: "load-stores" });
  }, [host, kinds]);
  if (!choices) return null;
  const compact = placement !== "preview";
  return (
    <>
      {choices
        .filter((choice) => !(compact && choice.previewOnly))
        .map((choice) => (
          <Button
            key={choice.suffix}
            size={compact ? "xs" : "sm"}
            variant={compact ? (choice.primary ? "ghostPrimary" : "ghost") : "outline"}
            data-testid={`${TEST_IDS[placement]}${choice.suffix}`}
            data-runtime-need={choice.need}
            disabled={choice.disabled}
            onClick={() => host.send({ action: "offer", offer: choice.action })}
          >
            {choice.label}
          </Button>
        ))}
    </>
  );
}
