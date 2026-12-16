import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";

export const SWITCH_TRACK =
  "inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent shadow-xs transition-colors data-[state=checked]:bg-primary data-[state=unchecked]:bg-muted-foreground/35 dark:data-[state=unchecked]:border-input dark:data-[state=unchecked]:bg-card";

export const SWITCH_THUMB =
  "pointer-events-none block size-4 rounded-full bg-white shadow-lg transition-transform data-[state=checked]:[translate:1rem] data-[state=unchecked]:[translate:0.125rem] dark:data-[state=unchecked]:bg-muted-foreground";

function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer cursor-pointer",
        SWITCH_TRACK,
        "focus-visible:!border-2 focus-visible:!border-focus",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className={SWITCH_THUMB} />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
