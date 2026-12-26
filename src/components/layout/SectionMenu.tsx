import { type MouseEvent, type ReactElement, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SectionAction } from "@oleafly/editor";
import { ArrowDown, ArrowUp, Heading, IndentDecrease, IndentIncrease } from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { runSectionAction } from "@/lib/section-moves";

export interface SectionPlace {
  readonly path: string;
  readonly from: number;
  readonly title: string;
  readonly open: () => void;
}

export function SectionMenu({
  sectionAt,
  children,
}: Readonly<{ sectionAt: (target: Element) => SectionPlace | null; children: ReactElement }>) {
  const { t } = useTranslation(["workspace"]);
  const [section, setSection] = useState<SectionPlace | null>(null);
  const openRowMenu = (event: MouseEvent<HTMLElement>) => {
    const found = event.target instanceof Element ? sectionAt(event.target) : null;
    if (found) setSection(found);
    else event.preventDefault();
  };
  const change = (action: SectionAction) => {
    if (section) void runSectionAction(section.path, section.from, section.title, action);
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild onContextMenuCapture={openRowMenu}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56" data-testid="outline-section-menu">
        <ContextMenuItem onClick={() => section?.open()}>
          <Heading className="mr-2 size-4" /> {t(($) => $.workspace.structure.goTo)}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => change("up")}>
          <ArrowUp className="mr-2 size-4" /> {t(($) => $.workspace.structure.moveUp)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => change("down")}>
          <ArrowDown className="mr-2 size-4" /> {t(($) => $.workspace.structure.moveDown)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => change("promote")}>
          <IndentDecrease className="mr-2 size-4" /> {t(($) => $.workspace.structure.promote)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => change("demote")}>
          <IndentIncrease className="mr-2 size-4" /> {t(($) => $.workspace.structure.demote)}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
