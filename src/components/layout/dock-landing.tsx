import type { Rect } from "@oleafly/workspace/geometry";

export function DockLanding({ rect }: Readonly<{ rect: Rect | null }>) {
  if (!rect) return null;
  return (
    <div
      aria-hidden
      data-dock-landing=""
      className="pointer-events-none absolute z-30 rounded-md border border-primary/60 bg-primary/10"
      style={rect}
    />
  );
}
