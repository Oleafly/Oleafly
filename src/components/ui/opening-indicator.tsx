import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { LeafLogo, QUILL_PATH } from "@/components/layout/LeafLogo";
import { Spinner } from "@/components/ui/spinner";
import type enCommon from "@/i18n/locales/en/common.json";

export const OPENING_DELAY_MS = 150;

export function OpeningIndicator({ surface }: Readonly<{ surface?: keyof typeof enCommon.opening }>) {
  const { t } = useTranslation(["common"]);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), OPENING_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  const label = surface ? t(($) => $.common.opening[surface]) : t(($) => $.common.state.loading);
  const loader =
    surface === "notes" ? (
      <output aria-label={label} className="flex flex-col items-center gap-4 text-muted-foreground">
        <span aria-hidden className="oleafly-splash-logo">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="oleafly-splash-track">
            <path d={QUILL_PATH} />
          </svg>
          <LeafLogo className="oleafly-splash-fill" />
        </span>
        <span aria-hidden className="oleafly-splash-stage">
          {label}
        </span>
      </output>
    ) : (
      <output aria-label={label} className="text-muted-foreground">
        <Spinner aria-hidden size="lg" />
      </output>
    );
  if (!surface) return <div className="flex size-full items-center justify-center">{loader}</div>;
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[130] grid place-items-center bg-background/60 backdrop-blur-xl">
      {loader}
    </div>,
    document.body,
  );
}
