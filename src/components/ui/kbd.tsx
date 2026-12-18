import { keyText, keyTokens } from "@/lib/keyboard";
import { cn } from "@/lib/utils";

const KBD_SIZES = {
  xs: "h-3.5 min-w-3.5 px-0.5 text-[0.5625rem] leading-none",
  sm: "h-4 min-w-4 px-1 text-[0.625rem]",
  default: "h-5 min-w-5 px-1 text-xs",
  lg: "h-7 min-w-7 rounded-md border border-transparent bg-secondary px-2 text-sm text-secondary-foreground",
} as const;

type KbdSize = keyof typeof KBD_SIZES;

function Kbd({ className, size = "default", ...props }: React.ComponentProps<"kbd"> & { size?: KbdSize }) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "pointer-events-none inline-flex w-fit select-none items-center justify-center gap-1 rounded-sm bg-muted font-sans font-medium text-muted-foreground",
        "[&_svg:not([class*='size-'])]:size-3",
        KBD_SIZES[size],
        className,
      )}
      {...props}
    />
  );
}

function KbdGroup({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="kbd-group"
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  );
}

function KbdShortcut({
  keys,
  size,
  kbdClassName,
  ...props
}: React.ComponentProps<"span"> & { keys: string; size?: KbdSize; kbdClassName?: string }) {
  const tokens = keyTokens(keys);
  if (tokens.length === 0) return null;
  const seen = new Map<string, number>();
  return (
    <KbdGroup {...props}>
      {tokens.map((token) => {
        const occurrence = (seen.get(token) ?? 0) + 1;
        seen.set(token, occurrence);
        return (
          <Kbd key={`${token}#${occurrence}`} size={size} className={kbdClassName}>
            {token}
          </Kbd>
        );
      })}
    </KbdGroup>
  );
}

function MenuKeys({ keys }: Readonly<{ keys: string }>) {
  return (
    <span aria-hidden className="ml-auto pl-4 text-[0.625rem] tabular-nums text-muted-foreground">
      {keyText(keys)}
    </span>
  );
}

export { Kbd, KbdGroup, KbdShortcut, MenuKeys };
