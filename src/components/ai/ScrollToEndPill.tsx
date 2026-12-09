import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

const SHOW_DELAY_MS = 150;

export function ScrollToEndPill({
  visible,
  onClick,
  summary,
}: Readonly<{ visible: boolean; onClick: () => void; summary?: string }>) {
  const { t } = useTranslation(["common", "ai"]);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => setShown(true), SHOW_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setShown(false);
    };
  }, [visible]);

  if (!visible || !shown) return null;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-20 flex justify-center px-3 py-1.5"
      style={{ bottom: "calc(var(--composer-overlay-height, 0px) + 0.25rem)" }}
    >
      <Button
        type="button"
        size="xs"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onClick}
        className="pointer-events-auto h-6 max-w-full gap-1 rounded-full px-2.5 text-xs font-normal shadow-sm [&_svg]:size-3.5"
      >
        <ChevronDown aria-hidden />
        {summary ? (
          <span className="truncate">
            <Trans
              ns="ai"
              i18nKey={($) => $.ai.conversation.scrollToEndSummary}
              values={{ summary }}
              components={{ muted: <span className="text-primary-foreground/70" /> }}
            />
          </span>
        ) : (
          t(($) => $.ai.conversation.scrollToEnd)
        )}
      </Button>
    </div>
  );
}
