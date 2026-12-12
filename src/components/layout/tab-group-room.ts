import type { DockSize } from "@oleafly/workspace/dock";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { rootFontSize } from "@/components/ui/text-width";

const GROUP_MIN_REM = { width: 18, height: 12 } as const;

export type SplitZone = "right" | "bottom";

export function groupMinimum(): DockSize {
  const rem = rootFontSize();
  return { width: GROUP_MIN_REM.width * rem, height: GROUP_MIN_REM.height * rem };
}

function named(elements: Iterable<Element>, attribute: string, value: string): Element | undefined {
  for (const element of elements) if (element.getAttribute(attribute) === value) return element;
  return undefined;
}

export interface SplitRoom extends Readonly<Record<SplitZone, boolean>> {
  readonly shared: boolean;
}

export interface SplitChoice {
  readonly disabled: boolean;
  readonly reason: string | undefined;
}

export function splitRoom(itemId: string): SplitRoom {
  const strip = named(document.querySelectorAll("[data-reorder-item]"), "data-reorder-item", itemId)?.closest("[data-dock-strip]");
  const groupId = strip?.getAttribute("data-dock-strip") ?? "";
  const bodies = strip?.closest("[data-dock-host]")?.querySelectorAll("[data-dock-body]") ?? [];
  const box = named(bodies, "data-dock-body", groupId)?.getBoundingClientRect();
  const shared = (strip?.querySelectorAll("[data-reorder-item]").length ?? 0) > 1;
  const minimum = groupMinimum();
  return {
    shared,
    right: shared && (box?.width ?? 0) >= 2 * minimum.width,
    bottom: shared && (box?.height ?? 0) >= 2 * minimum.height,
  };
}

export function useSplitChoices(itemId: string): Readonly<Record<SplitZone, SplitChoice>> | null {
  const { t } = useTranslation(["common"]);
  const [room] = useState(() => splitRoom(itemId));
  if (!room.shared) return null;
  return {
    right: { disabled: !room.right, reason: room.right ? undefined : t(($) => $.common.paneSplit.needsWidth) },
    bottom: { disabled: !room.bottom, reason: room.bottom ? undefined : t(($) => $.common.paneSplit.needsHeight) },
  };
}
