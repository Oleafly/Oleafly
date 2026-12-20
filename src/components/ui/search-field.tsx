import { Search, X } from "lucide-react";
import { type KeyboardEvent, type RefObject, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { isImeEnter } from "@/components/ai/composer/ime";
import { SEARCH_INPUT } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function SearchField({
  value,
  onChange,
  label,
  placeholder,
  clearLabel,
  clearOnEscape = false,
  inputRef,
  onKeyDown,
  className,
  variant = "field",
  initialFocus = false,
  "aria-controls": controls,
  "aria-activedescendant": activeDescendant,
}: Readonly<{
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  clearLabel?: string;
  clearOnEscape?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
  variant?: "field" | "large" | "underline";
  initialFocus?: boolean;
  "aria-controls"?: string;
  "aria-activedescendant"?: string;
}>) {
  const { t } = useTranslation(["workspace"]);
  const inputId = useId();
  const ownRef = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? ownRef;
  const clear = clearLabel ?? t(($) => $.workspace.tree.clearFilter);
  return (
    <div className={cn("relative block rounded-md", className)}>
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <Search
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground",
          variant === "underline" && "left-0 size-4",
          variant === "field" && "left-2 size-3.5",
          variant === "large" && "left-2.5 size-4",
        )}
      />
      <input
        id={inputId}
        ref={ref}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-controls={controls}
        aria-activedescendant={activeDescendant}
        onKeyDown={(event) => {
          const claimed = event.defaultPrevented;
          onKeyDown?.(event);
          const taken = event.defaultPrevented && !claimed;
          if (taken || !clearOnEscape || event.key !== "Escape" || value === "" || isImeEnter(event)) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          onChange("");
        }}
        placeholder={placeholder ?? t(($) => $.workspace.tree.filterPlaceholder)}
        {...SEARCH_INPUT}
        data-modal-escape-inner={clearOnEscape && value !== "" ? "" : undefined}
        data-modal-initial-focus={initialFocus ? "" : undefined}
        className={cn(
          "w-full pr-7 text-foreground placeholder-shown:text-ellipsis [&::-webkit-search-cancel-button]:hidden",
          variant === "underline" &&
            "h-8 rounded-none border-0 border-b border-border/70 bg-transparent pl-6 text-sm transition-colors placeholder:text-muted-foreground focus:border-focus",
          variant === "field" &&
            "h-7 rounded-md border border-input bg-field pl-7 text-xs placeholder:text-muted-foreground/75",
          variant === "large" && "h-[2.375rem] rounded-md border border-input bg-field pl-9 text-sm placeholder:text-muted-foreground",
        )}
      />
      {value ? (
        <Tooltip label={clear} side="bottom" className="absolute right-0 top-1/2 -translate-y-1/2">
          <button
            type="button"
            aria-label={clear}
            onClick={() => {
              onChange("");
              ref.current?.focus();
            }}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground"
          >
            <X aria-hidden className="size-3" />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}
