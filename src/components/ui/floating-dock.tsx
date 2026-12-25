import { type ReactNode, useLayoutEffect, useRef } from "react";

/** How far up the corner is taken. Toasts share it and stack above. */
export const FLOATING_DOCK_HEIGHT = "--floating-dock-height";

export function FloatingDock({ children }: Readonly<{ children: ReactNode }>) {
  const dock = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = dock.current;
    if (!element) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(() => root.setProperty(FLOATING_DOCK_HEIGHT, `${element.offsetHeight}px`));
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.removeProperty(FLOATING_DOCK_HEIGHT);
    };
  }, []);
  return (
    <div ref={dock} className="fixed bottom-4 right-4 z-[70] flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2">
      {children}
    </div>
  );
}
