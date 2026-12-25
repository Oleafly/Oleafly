import type { ReactNode, Ref, RefObject } from "react";
import { Group, type GroupImperativeHandle, Panel, Separator } from "react-resizable-panels";
import { PANEL_STYLE, useSeparatorHitArea } from "@/lib/panel-layout";
import { cn } from "@/lib/utils";
import type { PdfReviewDockView } from "./pdf-review-dock";

export const DOCK_PANEL = "pdf-review-dock";
export const PAGE_PANEL = "pdf-review-page";
export const DOCK_SEPARATOR = "pdf-review-resize";

export function PdfReviewDock({
  dock,
  groupRef,
  bodyRef,
  slotRef,
  children,
}: Readonly<{
  dock: PdfReviewDockView | null;
  groupRef: RefObject<GroupImperativeHandle | null>;
  bodyRef: Ref<HTMLDivElement>;
  slotRef: Ref<HTMLDivElement>;
  children: ReactNode;
}>) {
  const hitArea = useSeparatorHitArea(0.25);
  return (
    <Group
      id="pdf-review"
      groupRef={groupRef}
      elementRef={bodyRef}
      resizeTargetMinimumSize={hitArea}
      onLayoutChanged={dock?.onLayout}
      className={cn("relative bg-sidebar", dock?.groupClass)}
    >
      {dock ? (
        <>
          <Panel
            id={DOCK_PANEL}
            defaultSize={dock.size}
            minSize={dock.min}
            maxSize={dock.max}
            collapsible={dock.collapsible}
            collapsedSize={0}
            groupResizeBehavior="preserve-pixel-size"
            style={PANEL_STYLE}
          >
            <div ref={slotRef} className="h-full" />
          </Panel>
          {dock.fill ? null : (
            <Separator
              id={DOCK_SEPARATOR}
              disableDoubleClick
              aria-label={dock.label}
              onKeyDownCapture={dock.onSeparatorKey}
              className="resize-handle-col resize-reach-col relative w-3 shrink-0 select-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 hover:after:bg-primary focus-visible:after:bg-primary data-[separator=active]:after:bg-primary"
            />
          )}
        </>
      ) : null}
      <Panel id={PAGE_PANEL} minSize={dock?.pageMin ?? 0} style={PANEL_STYLE} {...dock?.pageProps}>
        {children}
      </Panel>
    </Group>
  );
}
