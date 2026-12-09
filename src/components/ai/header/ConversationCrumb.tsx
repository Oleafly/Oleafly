import { ChevronDown } from "lucide-react";
import { type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AssistantHeaderModel } from "@/components/ai/assistant-contracts";
import type { RenameEnd } from "@/components/ai/header/RenameField";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage } from "@/components/ui/breadcrumb";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useOverflowing } from "@/hooks/use-overflowing";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";

const RenameField = lazy(
  () => import("@/components/ai/header/RenameField").then((module) => ({ default: module.RenameField })),
  { warm: true },
);
const ConversationMenu = lazy(
  () => import("@/components/ai/header/ConversationMenu").then((module) => ({ default: module.ConversationMenu })),
  { warm: true },
);

const CHEVRON =
  "size-3.5 shrink-0 text-muted-foreground opacity-0 group-hover/crumb:opacity-100 group-focus-within/crumb:opacity-100 group-data-[state=open]/title:opacity-100 pointer-coarse:opacity-100 motion-safe:transition-opacity motion-safe:duration-150";

export function ConversationCrumb({
  header,
  className,
}: Readonly<{ header: AssistantHeaderModel; className?: string }>) {
  const { t } = useTranslation(["common", "ai"]);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const titleRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const renaming = useRef(false);
  const label = header.title || header.untitledLabel;
  const [text, cut] = useOverflowing<HTMLSpanElement>(label, !editing);
  const rename = header.onRename;

  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    titleRef.current?.focus({ preventScroll: true });
  }, [editing]);

  const startRename = rename
    ? () => {
        renaming.current = true;
        setOpen(false);
        setEditing(true);
      }
    : null;
  const finishRename = (value: string | null, end: RenameEnd) => {
    renaming.current = false;
    refocus.current = end === "key";
    setEditing(false);
    const next = value?.trim() ?? "";
    if (next && next !== (header.title ?? "")) rename?.(next);
  };
  const keepRenameFocus = (event: Event) => {
    if (renaming.current) event.preventDefault();
  };
  const tone = header.title ? "text-foreground" : "text-muted-foreground";
  const tooltip = header.titleTooltip ?? label;
  const quiet = !cut && header.titleTooltip === undefined;

  let title: ReactNode;
  if (editing) {
    title = (
      <Suspense fallback={null}>
        <RenameField initial={header.title ?? ""} className="w-56 max-w-full" onDone={finishRename} />
      </Suspense>
    );
  } else if (!startRename && header.menu.length === 0) {
    title = (
      <Tooltip label={tooltip} suppressed={quiet} className="min-w-0">
        <BreadcrumbPage ref={text} data-testid="assistant-conversation-title" className={cn("-ml-1 block font-medium", tone)}>
          {label}
        </BreadcrumbPage>
      </Tooltip>
    );
  } else {
    title = (
      <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
        <Tooltip label={tooltip} suppressed={quiet} className="min-w-0">
          <DropdownMenuTrigger asChild>
            <BreadcrumbLink asChild className={cn("group/title -ml-1 min-w-0 font-medium", tone)}>
              <button
                ref={titleRef}
                type="button"
                aria-label={label}
                aria-current="page"
                data-testid="assistant-conversation-title"
                onClick={(event) => {
                  if (event.detail === 0) setOpen((current) => !current);
                }}
                onDoubleClick={(event) => {
                  if (event.target instanceof Element && event.target.closest("svg")) return;
                  startRename?.();
                }}
              >
                <span ref={text} className="min-w-0 truncate">
                  {label}
                </span>
                <ChevronDown aria-hidden className={CHEVRON} />
              </button>
            </BreadcrumbLink>
          </DropdownMenuTrigger>
        </Tooltip>
        {open ? (
          <Suspense fallback={null}>
            <ConversationMenu menu={header.menu} onRename={startRename} onCloseAutoFocus={keepRenameFocus} />
          </Suspense>
        ) : null}
      </DropdownMenu>
    );
  }

  return (
    <Breadcrumb aria-label={t(($) => $.ai.header.crumbLabel)} className={cn("group/crumb min-w-0", className)}>
      <BreadcrumbList className="flex-nowrap gap-1.5">
        <BreadcrumbItem className="min-w-0">{title}</BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}
