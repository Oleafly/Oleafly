import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, Ellipsis, Info, X } from "lucide-react";
import { type ComponentType, type ReactElement, type ReactNode, useId, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { DiffStat } from "@/components/ui/diff-stat";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InfoHint } from "@/components/ui/info-hint";
import { ALERT_BORDER } from "@/components/ui/inline-alert";
import { Spinner } from "@/components/ui/spinner";
import { TONES } from "@/components/ui/tones";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { useOverflowing } from "@/hooks/use-overflowing";
import { cn } from "@/lib/utils";
import { Collapse } from "@/components/ui/collapse";

type AttachedNoticeGroup = "environment" | "attention";
export type AttachedNoticeTone = "neutral" | "warning" | "error";

export interface AttachedNoticeAction {
  readonly id: string;
  readonly label: string;
  readonly onSelect: () => void;
  readonly variant?: "primary" | "secondary" | "ghost" | "outline";
  readonly disabled?: boolean;
  readonly testId?: string;
}

export interface AttachedNoticeMenuItem {
  readonly id: string;
  readonly label: string;
  readonly onSelect: () => void;
  readonly warning?: string;
  readonly testId?: string;
}

interface AttachedNoticeMenu {
  readonly label: string;
  readonly items: readonly AttachedNoticeMenuItem[];
  readonly testId?: string;
}

interface AttachedNoticeDetail {
  readonly showLabel: string;
  readonly hideLabel: string;
  readonly content: ReactNode;
  readonly initiallyOpen?: boolean;
  readonly coversSummary?: boolean;
  readonly toggleTestId?: string;
  readonly testId?: string;
}

export interface AttachedNoticeItem {
  readonly id: string;
  readonly group: AttachedNoticeGroup;
  readonly tone: AttachedNoticeTone;
  readonly layout?: "row" | "approval";
  readonly icon?: ComponentType<{ className?: string }>;
  readonly title: string;
  readonly description?: string;
  readonly summary?: ReactNode;
  readonly stat?: { readonly added: number; readonly removed: number; readonly unit?: "lines" | "words" };
  readonly count?: string;
  readonly body?: ReactNode;
  readonly minimizable?: boolean;
  readonly detail?: AttachedNoticeDetail;
  readonly actions?: readonly AttachedNoticeAction[];
  readonly menu?: AttachedNoticeMenu;
  readonly note?: string;
  readonly error?: string;
  readonly busy?: boolean;
  readonly dismissLabel?: string;
  readonly onDismiss?: () => void;
  readonly testId?: string;
}

export interface AttachedNoticeStackProps {
  readonly items: readonly AttachedNoticeItem[];
  readonly placement?: "attached" | "separate";
  readonly className?: string;
}

export interface NoticeBannerItem {
  readonly id: string;
  readonly tone: "warning" | "error";
  readonly message: string;
  readonly actions?: readonly AttachedNoticeAction[];
  readonly dismissLabel?: string;
  readonly onDismiss?: () => void;
  readonly testId?: string;
}

export interface NoticeBannerLaneProps {
  readonly items: readonly NoticeBannerItem[];
  readonly className?: string;
}

const TONE = {
  neutral: ["border-border", "text-muted-foreground", Info],
  warning: [ALERT_BORDER.warning, TONES.amber.icon, AlertTriangle],
  error: [ALERT_BORDER.destructive, "text-destructive", AlertCircle],
} as const;

const CARD =
  "bg-surface-raised text-foreground motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150 motion-safe:ease-out";

const TITLE_INK = {
  neutral: "text-foreground",
  warning: TONES.amber.text,
  error: "text-destructive",
} as const;

const TINT = {
  neutral: "",
  warning: "bg-linear-to-b from-amber-500/10 to-amber-500/10",
  error: "bg-linear-to-b from-destructive/10 to-destructive/10",
} as const;

function actionVariant(action: AttachedNoticeAction, primary: AttachedNoticeAction | undefined) {
  if (action === primary) return "default";
  if (action.variant === "outline") return "outline";
  return action.variant === "ghost" ? "ghost" : "secondary";
}

function cardShape(separate: boolean): string {
  return separate ? "rounded-2xl border-2" : "border-x-2 border-t-2 first:rounded-t-2xl last:pb-5.25";
}

function NoticeEnd({
  actions = [],
  dismissLabel,
  onDismiss,
}: Readonly<{ actions?: readonly AttachedNoticeAction[]; dismissLabel?: string; onDismiss?: () => void }>) {
  const { t } = useTranslation(["common"]);
  const primary = actions.find((action) => action.variant === "primary");
  return (
    <>
      {actions.map((action) => (
        <Button
          key={action.id}
          type="button"
          size="xs"
          variant={actionVariant(action, primary)}
          disabled={action.disabled}
          data-testid={action.testId}
          onClick={action.onSelect}
        >
          {action.label}
        </Button>
      ))}
      {onDismiss && (
        <TooltipIconButton label={dismissLabel ?? t(($) => $.common.actions.close)} onClick={onDismiss} className="size-6 shrink-0 [&_svg]:size-3.5">
          <X aria-hidden />
        </TooltipIconButton>
      )}
    </>
  );
}

function AttachedNotice({ item, separate }: Readonly<{ item: AttachedNoticeItem; separate: boolean }>) {
  const { t } = useTranslation(["common"]);
  const [line, cut] = useOverflowing<HTMLParagraphElement>(`${item.title}\n${item.description ?? ""}`);
  const [minimized, setMinimized] = useState(false);
  const bodyId = useId();
  const [border, ink, fallback] = TONE[item.tone];
  const Icon = item.icon ?? fallback;
  return (
    <div
      data-testid={item.testId}
      data-notice-group={item.group}
      className={cn(CARD, item.body === undefined ? "px-1.5 py-1" : "px-2.5 pt-2.5 pb-1", "text-xs", border, cardShape(separate))}
    >
      <div className="flex min-h-6 flex-wrap items-center gap-1">
        <div
          role={item.tone === "neutral" ? "status" : "alert"}
          aria-busy={item.busy || undefined}
          className="flex min-w-0 flex-1 basis-32 items-center gap-1"
        >
          <span className={cn("flex w-6 shrink-0 justify-center", ink)}>
            {item.busy ? <Spinner size="xs" /> : <Icon aria-hidden className="size-3" />}
          </span>
          <p ref={line} className="min-w-0 flex-1 truncate leading-6">
            <span className="font-medium">{item.title}</span>
            {item.description && (
              <>
                {" "}
                <span className="ml-1 text-muted-foreground">{item.description}</span>
              </>
            )}
          </p>
        </div>
        <span data-notice-hint className="flex size-5 shrink-0">
          {cut && (
            <InfoHint label={t(($) => $.common.labels.about, { title: item.title })} side="top">
              <span className="block font-medium">{item.title}</span>
              {item.description}
            </InfoHint>
          )}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {item.minimizable && (
            <TooltipIconButton
              label={minimized ? t(($) => $.common.actions.showMore) : t(($) => $.common.actions.showLess)}
              aria-expanded={!minimized}
              aria-controls={bodyId}
              onClick={() => setMinimized(!minimized)}
              className="size-6 shrink-0 [&_svg]:size-3.5"
            >
              <ChevronDown
                aria-hidden
                className={cn("transition-transform duration-150 motion-reduce:transition-none", minimized && "rotate-180")}
              />
            </TooltipIconButton>
          )}
          <NoticeEnd actions={item.actions} dismissLabel={item.dismissLabel} onDismiss={item.onDismiss} />
        </div>
      </div>
      {item.body !== undefined && (
        <Collapse open={!minimized} keepMounted id={bodyId} className="max-h-[min(24rem,40vh)] overflow-y-auto pb-1 pl-7">
          {item.body}
        </Collapse>
      )}
    </div>
  );
}

function NoticeMenuEntry({ item }: Readonly<{ item: AttachedNoticeMenuItem }>) {
  const labelId = useId();
  const warningId = useId();
  return (
    <DropdownMenuItem
      data-testid={item.testId}
      aria-labelledby={labelId}
      aria-describedby={item.warning ? warningId : undefined}
      onSelect={item.onSelect}
      className="items-start"
    >
      {item.warning && <AlertTriangle aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", TONES.amber.icon)} />}
      <span className="flex min-w-0 flex-1 flex-col break-words">
        <span id={labelId}>{item.label}</span>
        {item.warning && (
          <span id={warningId} className="text-xs text-muted-foreground">
            {item.warning}
          </span>
        )}
      </span>
    </DropdownMenuItem>
  );
}

function NoticeMenu({ menu, disabled }: Readonly<{ menu: AttachedNoticeMenu; disabled: boolean }>) {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip label={menu.label} side="top">
        <DropdownMenuTrigger asChild disabled={disabled}>
          <Button
            type="button"
            variant="outline"
            size="icon-compact"
            aria-label={menu.label}
            data-testid={menu.testId}
            onClick={(event) => {
              if (event.detail === 0) setOpen((shown) => !shown);
            }}
          >
            <Ellipsis aria-hidden />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent side="top" align="end" className="w-max max-w-80">
        {menu.items.map((entry) => (
          <NoticeMenuEntry key={entry.id} item={entry} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ApprovalNotice({ item, separate }: Readonly<{ item: AttachedNoticeItem; separate: boolean }>) {
  const [open, setOpen] = useState(item.detail?.initiallyOpen === true);
  const [line, cut] = useOverflowing<HTMLSpanElement>(item.id, !open);
  useLayoutEffect(() => {
    if (cut) setOpen(true);
  }, [cut]);
  const detailId = useId();
  const [border, ink, fallback] = TONE[item.tone];
  const Icon = item.icon ?? fallback;
  const busy = item.busy === true;
  const actions = item.actions ?? [];
  const primary = actions.find((action) => action.variant === "primary");
  const { detail, menu } = item;
  const summary = open && detail?.coversSummary ? null : item.summary;
  return (
    <fieldset
      aria-label={item.title}
      aria-busy={busy || undefined}
      data-testid={item.testId}
      data-notice-group={item.group}
      data-notice-layout="approval"
      className={cn(CARD, TINT[item.tone], "min-w-0 px-1 py-1 text-xs leading-4", border, cardShape(separate))}
    >
      <div className="@container/notice flex flex-col-reverse">
        <div className="flex flex-col gap-1">
          <div className="grid grid-cols-[1.5rem_minmax(0,1fr)] items-start gap-x-2 gap-y-3 @min-[35rem]/notice:grid-cols-[1.5rem_minmax(0,1fr)_auto]">
            <span className={cn("flex h-7 items-center justify-center", ink)}>
              <Icon aria-hidden className="size-4" />
            </span>
            <div className="flex h-7 min-w-0 items-center gap-1.5">
              <span className={cn("shrink-0 font-medium", TITLE_INK[item.tone])}>{item.title}</span>
              {item.count && <span className="shrink-0 tabular-nums text-muted-foreground">{item.count}</span>}
              {summary && (
                <span ref={line} dir="ltr" className="min-w-0 select-text truncate font-mono">
                  {summary}
                </span>
              )}
              {item.stat && <DiffStat added={item.stat.added} removed={item.stat.removed} unit={item.stat.unit} />}
              {detail && (
                <TooltipIconButton
                  label={open ? detail.hideLabel : detail.showLabel}
                  side="top"
                  tone="muted"
                  size="icon-compact"
                  aria-expanded={open}
                  aria-controls={open ? detailId : undefined}
                  data-testid={detail.toggleTestId}
                  onClick={() => setOpen(!open)}
                  className="shrink-0"
                >
                  <ChevronUp
                    aria-hidden
                    className={cn("transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")}
                  />
                </TooltipIconButton>
              )}
            </div>
            <div className="col-start-2 flex flex-wrap items-center justify-end gap-1.5 @min-[35rem]/notice:col-start-3 @min-[35rem]/notice:row-start-1">
              {item.note ? (
                <p className={cn("flex min-h-7 select-text items-center", TITLE_INK[item.tone])}>{item.note}</p>
              ) : (
                <>
                  {actions.map((action) => (
                    <Button
                      key={action.id}
                      type="button"
                      size="compact"
                      variant={actionVariant(action, primary)}
                      disabled={busy || action.disabled}
                      data-testid={action.testId}
                      onClick={(event) => {
                        if (event.detail < 2) action.onSelect();
                      }}
                    >
                      {action.label}
                    </Button>
                  ))}
                  {menu && menu.items.length > 0 && <NoticeMenu menu={menu} disabled={busy} />}
                </>
              )}
            </div>
          </div>
          {item.error && (
            <p role="alert" className="select-text pb-1 pl-8 text-destructive">
              {item.error}
            </p>
          )}
        </div>
        {detail && (
          <Collapse
            open={open}
            id={detailId}
            data-testid={detail.testId}
            className="max-h-[min(24rem,40vh)] overflow-y-auto px-1 pb-2 pt-1"
          >
            {detail.content}
          </Collapse>
        )}
      </div>
    </fieldset>
  );
}

const GROUP_RANK = { environment: 0, attention: 1 };

export function AttachedNoticeStack({ items, placement = "attached", className }: AttachedNoticeStackProps): ReactElement | null {
  if (items.length === 0) return null;
  const separate = placement === "separate";
  return (
    <div
      data-notice-placement={placement}
      className={cn("flex max-h-[min(32rem,50vh)] flex-col overflow-y-auto", separate ? "gap-2" : "mx-5.5 -mb-4.25 rounded-t-2xl", className)}
    >
      {[...items]
        .sort((left, right) => GROUP_RANK[left.group] - GROUP_RANK[right.group])
        .map((item) =>
          item.layout === "approval" ? (
            <ApprovalNotice key={item.id} item={item} separate={separate} />
          ) : (
            <AttachedNotice key={item.id} item={item} separate={separate} />
          ),
        )}
    </div>
  );
}

function NoticeBanner({ item }: Readonly<{ item: NoticeBannerItem }>) {
  const { t } = useTranslation(["common"]);
  const [expanded, setExpanded] = useState(false);
  const [message, cut] = useOverflowing<HTMLParagraphElement>(item.message, !expanded, "height");
  const messageId = useId();
  const [border, ink, Icon] = TONE[item.tone];
  return (
    <div data-testid={item.testId} className={cn(CARD, "flex w-fit max-w-3xl gap-2 rounded-xl border py-2 pr-1.5 pl-3 text-sm", border)}>
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", ink)} />
      <div className="min-w-0 flex-1">
        <p
          ref={message}
          id={messageId}
          role="alert"
          className={cn("select-text whitespace-pre-wrap [overflow-wrap:anywhere]", !expanded && "line-clamp-2")}
        >
          {item.message}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5 empty:hidden">
          {(expanded || cut) && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-expanded={expanded}
              aria-controls={messageId}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? t(($) => $.common.actions.showLess) : t(($) => $.common.actions.showMore)}
            </Button>
          )}
          <NoticeEnd actions={item.actions} />
        </div>
      </div>
      <NoticeEnd dismissLabel={item.dismissLabel} onDismiss={item.onDismiss} />
    </div>
  );
}

export function NoticeBannerLane({ items, className }: NoticeBannerLaneProps): ReactElement | null {
  if (items.length === 0) return null;
  return (
    <div className={cn("mt-3 flex flex-col items-center gap-2 px-4", className)}>
      {items.map((item) => (
        <NoticeBanner key={item.id} item={item} />
      ))}
    </div>
  );
}
