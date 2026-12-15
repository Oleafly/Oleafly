import type { ComponentType, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, MessageSquareShare, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { cn, FROSTED } from "@/lib/utils";

const DIFF_BAR = `flex flex-wrap items-center gap-1 rounded-lg border p-1 text-popover-foreground shadow-md ${FROSTED}`;

export function DiffBar({
  label,
  className,
  children,
}: Readonly<{ label?: string; className?: string; children: ReactNode }>) {
  if (!label) return <div className={cn(DIFF_BAR, className)}>{children}</div>;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of buttons is a named group, not a set of form fields
    <div role="group" aria-label={label} className={cn(DIFF_BAR, className)}>
      {children}
    </div>
  );
}

export function DiffAction({
  icon: Icon,
  label,
  tooltip,
  keyShortcut,
  primary = false,
  testId,
  onClick,
}: Readonly<{
  icon?: ComponentType<{ className?: string }>;
  label: string;
  tooltip?: string;
  keyShortcut?: string;
  primary?: boolean;
  testId?: string;
  onClick: () => void;
}>) {
  const button = (
    <Button
      type="button"
      variant={primary ? "default" : "ghost"}
      size="xs"
      aria-keyshortcuts={keyShortcut}
      data-testid={testId}
      onClick={onClick}
    >
      {Icon && <Icon aria-hidden />}
      {label}
    </Button>
  );
  return tooltip ? <Tooltip label={tooltip}>{button}</Tooltip> : button;
}

export function DiffActionBar({
  onAccept,
  onReject,
  onRetry,
  onOpenInAgent,
}: Readonly<{
  onAccept: () => void;
  onReject: () => void;
  onRetry: () => void;
  onOpenInAgent?: () => void;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  return (
    <DiffBar label={t(($) => $.editor.inlineAi.resultLabel)} className="w-fit max-w-full">
      <DiffAction
        icon={Check}
        label={t(($) => $.editor.inlineAi.accept)}
        keyShortcut="Enter"
        primary
        testId="inline-ai-accept"
        onClick={onAccept}
      />
      <DiffAction
        icon={X}
        label={t(($) => $.editor.inlineAi.reject)}
        keyShortcut="Escape"
        testId="inline-ai-reject"
        onClick={onReject}
      />
      <DiffAction icon={RotateCcw} label={t(($) => $.editor.inlineAi.retry)} onClick={onRetry} />
      {onOpenInAgent && (
        <DiffAction
          icon={MessageSquareShare}
          label={t(($) => $.editor.inlineAi.openInChat)}
          tooltip={t(($) => $.editor.inlineAi.openInAgent)}
          onClick={onOpenInAgent}
        />
      )}
    </DiffBar>
  );
}

export function DiffErrorBar({
  message,
  onRetry,
  onDismiss,
}: Readonly<{
  message: string;
  onRetry: () => void;
  onDismiss: () => void;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  return (
    <DiffBar label={t(($) => $.editor.inlineAi.resultLabel)} className="w-full flex-col items-stretch p-2">
      <p className="flex items-start gap-1.5 text-xs text-destructive">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 break-words">
          {t(($) => $.editor.inlineAi.generateFailed, { message })}
        </span>
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <DiffAction icon={RotateCcw} label={t(($) => $.editor.inlineAi.retry)} primary onClick={onRetry} />
        <DiffAction icon={X} label={t(($) => $.editor.inlineAi.dismiss)} onClick={onDismiss} />
      </div>
    </DiffBar>
  );
}

export function DiffNoticeBar({
  message,
  onRetry,
  onDismiss,
}: Readonly<{ message: string; onRetry?: () => void; onDismiss: () => void }>) {
  const { t } = useTranslation(["common", "editor"]);
  return (
    <DiffBar label={t(($) => $.editor.inlineAi.resultLabel)} className="w-full p-2">
      <p className="min-w-40 flex-1 text-xs text-muted-foreground">{message}</p>
      {onRetry && <DiffAction icon={RotateCcw} label={t(($) => $.editor.inlineAi.retry)} onClick={onRetry} />}
      <DiffAction icon={X} label={t(($) => $.editor.inlineAi.dismiss)} onClick={onDismiss} />
    </DiffBar>
  );
}
