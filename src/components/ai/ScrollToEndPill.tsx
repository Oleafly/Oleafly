import { useEffect, useState } from "react";
import { ArrowDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { cn, FROSTED } from "@/lib/utils";

const SHOW_DELAY_MS = 150;

export function ScrollToEndPill({ visible, onClick }: Readonly<{ visible: boolean; onClick: () => void }>) {
  const { t } = useTranslation(["ai"]);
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
  const label = t(($) => $.ai.conversation.scrollToEnd);
  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-20 flex justify-center px-3 py-1.5"
      style={{ bottom: "calc(var(--composer-overlay-height, 0px) + 0.25rem)" }}
    >
      <Tooltip label={label} side="top" className="pointer-events-auto">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={label}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClick}
          className={cn("pointer-events-auto size-8 rounded-full border text-foreground shadow-md", FROSTED)}
        >
          <ArrowDown aria-hidden />
        </Button>
      </Tooltip>
    </div>
  );
}
