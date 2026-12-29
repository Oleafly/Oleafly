import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { labelWidth } from "@/components/ui/text-width";
import { ToolbarMenuItem, ToolbarMore, useToolbarFit, type ToolbarControl } from "@/components/ui/toolbar-overflow";
import type { CompileOfferChoice } from "@/lib/compile-offer-view";
import { CompileOfferItem, useCompileOffers } from "./CompileOfferButton";

const ICON_ROOM = 20;

export function PreviewLogActions({ onAskAi, onOffer }: Readonly<{ onAskAi: (() => void) | null; onOffer: () => void }>) {
  const { t } = useTranslation(["preview"]);
  const { offers, run } = useCompileOffers("log");
  const accept = (offer: CompileOfferChoice) => {
    onOffer();
    run(offer);
  };
  const askAi = t(($) => $.preview.toolbar.askAi);
  const controls: ToolbarControl[] = offers.map((offer) => ({
    id: `offer${offer.suffix}`,
    width: labelWidth(offer.label),
    render: () => <CompileOfferItem placement="log" offer={offer} onRun={accept} />,
    renderMenu: () => (
      <DropdownMenuItem key={offer.suffix} disabled={offer.disabled} onSelect={() => accept(offer)}>
        {offer.label}
      </DropdownMenuItem>
    ),
  }));
  if (onAskAi) {
    controls.push({
      id: "ask-ai",
      width: labelWidth(askAi) + ICON_ROOM,
      render: () => (
        <Button variant="ghostPrimary" size="xs" onClick={onAskAi}>
          <Sparkles data-icon="inline-start" />
          {askAi}
        </Button>
      ),
      renderMenu: () => <ToolbarMenuItem key="ask-ai" icon={Sparkles} label={askAi} onSelect={onAskAi} />,
    });
  }
  const { containerRef, shown, hidden } = useToolbarFit(controls, { showAllUntilMeasured: true });
  return (
    <div ref={containerRef} className="flex min-w-0 flex-1 items-center overflow-hidden">
      <div className="mx-auto flex shrink-0 items-center gap-1">
        {shown.map((control) => (
          <Fragment key={control.id}>{control.render()}</Fragment>
        ))}
        {hidden.length > 0 ? <ToolbarMore label={t(($) => $.preview.toolbar.more)} hidden={hidden} /> : null}
      </div>
    </div>
  );
}
