import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cva, type VariantProps } from "class-variance-authority";
import { Badge } from "@/components/ui/badge";
import { ACCENT_HIGHLIGHT, SlidingHighlight } from "@/components/ui/sliding-highlight";
import { useSidewaysScroll, type SidewaysScrollActive } from "@/hooks/use-sideways-scroll";
import { cn } from "@/lib/utils";

const Tabs = TabsPrimitive.Root;

const tabsListVariants = cva(
  "relative isolate inline-flex items-stretch justify-center rounded-full border-transparent bg-muted text-muted-foreground has-[[data-state=active]:focus-visible]:[&>[data-sliding-highlight]]:bg-focus",
  {
    variants: {
      size: {
        default: "h-9 border-[0.25rem]",
        sm: "h-8 border-[0.125rem]",
      },
    },
    defaultVariants: { size: "default" },
  },
);

const tabsTriggerVariants = cva(
  "group inline-flex items-center justify-center whitespace-nowrap rounded-full font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 data-[state=active]:text-primary-foreground focus-visible:bg-focus focus-visible:text-focus-foreground data-[state=active]:focus-visible:bg-transparent data-[state=active]:focus-visible:text-focus-foreground",
  {
    variants: {
      size: {
        default: "px-3 py-1 text-sm",
        sm: "gap-1 px-2 py-0.5 text-xs [&_svg]:size-3.5 [&_svg]:shrink-0",
      },
    },
    defaultVariants: { size: "default" },
  },
);

type TabsSize = NonNullable<VariantProps<typeof tabsListVariants>["size"]>;

const TAB_HIGHLIGHT = `rounded-full ${ACCENT_HIGHLIGHT}`;

const TabsSizeContext = React.createContext<TabsSize>("default");

const FILL_TABS_LIST_CLASS = "flex h-auto gap-1 [&>*]:min-w-0 [&>*]:flex-1";

const SCROLLABLE_TABS_LIST_CLASS =
  "flex h-auto w-fit max-w-full flex-nowrap justify-start gap-1 overflow-x-auto no-scrollbar [&>*]:shrink-0";

const ACTIVE_TAB: SidewaysScrollActive = {
  selector: '[role="tab"][data-state="active"]',
  attribute: "data-state",
};

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> &
    VariantProps<typeof tabsListVariants> & { scrollable?: boolean; fill?: boolean; highlight?: string }
>(({ className, size, scrollable = false, fill = false, highlight = TAB_HIGHLIGHT, children, ...props }, ref) => {
  const [list, setList] = React.useState<HTMLDivElement | null>(null);
  const setRefs = React.useCallback(
    (node: HTMLDivElement | null) => {
      setList(node);
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  useSidewaysScroll(list, ACTIVE_TAB, scrollable);
  return (
    <TabsSizeContext.Provider value={size ?? "default"}>
      <TabsPrimitive.List
        ref={setRefs}
        className={cn(
          tabsListVariants({ size }),
          scrollable && SCROLLABLE_TABS_LIST_CLASS,
          fill && FILL_TABS_LIST_CLASS,
          className,
        )}
        {...props}
      >
        <SlidingHighlight column className={highlight} />
        {children}
      </TabsPrimitive.List>
    </TabsSizeContext.Provider>
  );
});
TabsList.displayName = TabsPrimitive.List.displayName;

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger> &
    VariantProps<typeof tabsTriggerVariants>
>(({ className, size, ...props }, ref) => {
  const inherited = React.useContext(TabsSizeContext);
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(tabsTriggerVariants({ size: size ?? inherited }), className)}
      {...props}
    />
  );
});
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={className}
    {...props}
  />
));
TabsContent.displayName = TabsPrimitive.Content.displayName;

export { Tabs, TabsList, TabsTrigger, TabsContent, TAB_HIGHLIGHT, tabsListVariants, tabsTriggerVariants };

export function TabCount({ value, testId }: Readonly<{ value: string | number; testId?: string }>) {
  return (
    <Badge
      aria-hidden
      data-testid={testId}
      variant="countTint"
      className="min-w-5 px-1.5 text-[0.625rem] tabular-nums dark:bg-background/70 group-data-[state=active]:border-transparent group-data-[state=active]:bg-black/25 group-data-[state=active]:text-primary-foreground dark:group-data-[state=active]:bg-black/25 dark:group-data-[state=active]:text-primary-foreground"
    >
      {value}
    </Badge>
  );
}
