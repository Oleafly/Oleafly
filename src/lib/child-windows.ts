import { MAIN_WINDOW, currentWindowLabel, isProjectWindowLabel } from "@/lib/window-events";

export type ChildWindowKind = "preview" | "presentation" | "presenter";

export function ownerWindowLabel(): string {
  const label = currentWindowLabel();
  if (typeof label === "string" && isProjectWindowLabel(label)) return label;
  const owner = new URLSearchParams(globalThis.location?.search ?? "").get("owner");
  return owner !== null && isProjectWindowLabel(owner) ? owner : MAIN_WINDOW;
}

export function childWindowLabel(kind: ChildWindowKind, owner = ownerWindowLabel()): string {
  return owner === MAIN_WINDOW ? kind : `${kind}-${owner}`;
}
