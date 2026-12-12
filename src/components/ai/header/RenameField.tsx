import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isImeEnter } from "@/components/ai/composer/ime";
import { Input } from "@/components/ui/input";
import { useInitialFocus } from "@/components/ui/use-initial-focus";
import { cn } from "@/lib/utils";

export type RenameEnd = "key" | "blur";

function movedToButton(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("button") !== null;
}

export function RenameField({
  initial,
  className,
  onDone,
}: Readonly<{
  initial: string;
  className?: string;
  onDone: (title: string | null, end: RenameEnd) => void;
}>) {
  const { t } = useTranslation(["ai"]);
  const [value, setValue] = useState(initial);
  const ref = useInitialFocus<HTMLInputElement>();
  const done = useRef(false);
  const finish = (title: string | null, end: RenameEnd) => {
    if (done.current) return;
    done.current = true;
    onDone(title, end);
  };
  return (
    <Input
      ref={ref}
      value={value}
      maxLength={120}
      aria-label={t(($) => $.ai.acp.history.renameLabel)}
      data-modal-escape-inner=""
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => finish(movedToButton(event.relatedTarget) ? null : value, "blur")}
      onKeyDown={(event) => {
        if (isImeEnter(event)) return;
        if (event.key === "Enter") {
          event.preventDefault();
          finish(value, "key");
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(null, "key");
        }
      }}
      className={cn("h-7 min-w-0 px-2 py-0 text-sm", className)}
    />
  );
}
