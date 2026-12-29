import { useEffect, useRef, useState } from "react";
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
  label,
  maxLength,
  buttonsCancel = false,
  className,
  onDone,
}: Readonly<{
  initial: string;
  label: string;
  maxLength?: number;
  buttonsCancel?: boolean;
  className?: string;
  onDone: (name: string | null, end: RenameEnd, target: EventTarget | null) => void;
}>) {
  const [value, setValue] = useState(initial);
  const ref = useInitialFocus<HTMLInputElement>();
  const done = useRef(false);
  const finish = (name: string | null, end: RenameEnd, target: EventTarget | null = null) => {
    if (done.current) return;
    done.current = true;
    onDone(name, end, target);
  };
  const leave = (target: EventTarget | null) => finish(buttonsCancel && movedToButton(target) ? null : value, "blur", target);
  const latestLeave = useRef(leave);
  latestLeave.current = leave;
  useEffect(() => {
    const onPointerDown = ({ target }: PointerEvent) => {
      if (target instanceof Node && !ref.current?.contains(target)) latestLeave.current(target);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [ref]);
  return (
    <Input
      ref={ref}
      value={value}
      maxLength={maxLength}
      aria-label={label}
      placeholder={label}
      data-modal-escape-inner=""
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => leave(event.relatedTarget)}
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
      className={cn("min-w-0", className)}
    />
  );
}
