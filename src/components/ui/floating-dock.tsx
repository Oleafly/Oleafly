import type { ReactNode } from "react";

export function FloatingDock({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="fixed bottom-4 right-4 z-[70] flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2">
      {children}
    </div>
  );
}
