import type { ReactNode } from "react";
import { AlertCircle, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { CheckBadge } from "@/components/ui/check-badge";

export function integrationLink(href: string) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
      <span />
    </a>
  );
}

export function ConnectedBadge({ label }: Readonly<{ label: string }>) {
  return (
    <Badge variant="success" size="sm">
      {label}
    </Badge>
  );
}

export function IntegrationError({
  id,
  children,
}: Readonly<{ id?: string; children: ReactNode }>) {
  return (
    <InlineAlert id={id} icon={AlertCircle} bordered>
      {children}
    </InlineAlert>
  );
}

export function IntegrationConnected({
  testId,
  children,
}: Readonly<{ testId?: string; children: ReactNode }>) {
  return (
    <p
      data-testid={testId}
      className="flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-300"
    >
      <CheckBadge tone="success" className="mt-px" />
      {children}
    </p>
  );
}

export function IntegrationBusyButton({
  busy,
  disabled,
  variant,
  testId,
  onClick,
  children,
}: Readonly<{
  busy: boolean;
  disabled?: boolean;
  variant?: "default" | "outline";
  testId?: string;
  onClick: () => void;
  children: ReactNode;
}>) {
  return (
    <Button
      type="button"
      variant={variant}
      size="sm"
      data-testid={testId}
      disabled={busy || disabled}
      onClick={onClick}
    >
      {busy && <Spinner />}
      {children}
    </Button>
  );
}

export function IntegrationKeyField({
  type = "password",
  value,
  onChange,
  label,
  placeholder,
  busy,
  submitLabel,
  onSubmit,
  inputTestId,
  submitTestId,
}: Readonly<{
  type?: "password" | "email";
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  busy: boolean;
  submitLabel: string;
  onSubmit: () => void;
  inputTestId?: string;
  submitTestId?: string;
}>) {
  return (
    <div className="mt-4 flex gap-2">
      <Input
        {...LITERAL_INPUT}
        type={type}
        data-testid={inputTestId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder ?? label}
        aria-label={label}
        className="h-9"
      />
      <IntegrationBusyButton
        busy={busy}
        disabled={!value.trim()}
        testId={submitTestId}
        onClick={onSubmit}
      >
        {submitLabel}
      </IntegrationBusyButton>
    </div>
  );
}

export function IntegrationHeader({
  icon,
  tone,
  title,
  description,
}: Readonly<{ icon: ReactNode; tone: string; title: string; description: string }>) {
  return (
    <div className="flex items-start gap-3">
      <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg border", tone)}>
        {icon}
      </div>
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

export function IntegrationCard({
  testId,
  framed = false,
  icon,
  title,
  badge,
  description,
  hint,
  docs,
  actions,
  children,
}: Readonly<{
  testId?: string;
  framed?: boolean;
  icon?: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  description?: ReactNode;
  hint?: ReactNode;
  docs?: { href: string; label: string };
  actions?: ReactNode;
  children?: ReactNode;
}>) {
  const Root = framed ? "section" : "div";
  const Heading = framed ? "h4" : "h3";
  return (
    <Root
      data-testid={testId}
      className={framed ? "rounded-lg border bg-card p-4" : "space-y-2"}
    >
      <div
        className={cn(
          "flex justify-between gap-3",
          framed ? "flex-wrap items-start" : "items-center",
        )}
      >
        <div className={framed ? "min-w-0 flex-1" : undefined}>
          <div className="flex items-center gap-2">
            {icon}
            <Heading className="text-sm font-medium">{title}</Heading>
            {badge}
          </div>
          {description ? (
            <p
              className={cn(
                "text-xs text-muted-foreground",
                framed && "mt-2 leading-relaxed",
              )}
            >
              {description}
            </p>
          ) : null}
          {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
          {docs ? <DocsLink {...docs} /> : null}
        </div>
        {actions}
      </div>
      {children}
    </Root>
  );
}

function DocsLink({ href, label }: Readonly<{ href: string; label: string }>) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
    >
      {label}
      <ExternalLink aria-hidden className="size-3" />
    </a>
  );
}

export function IntegrationAccordion({
  id,
  icon,
  title,
  badge,
  description,
  docs,
  actions,
  children,
}: Readonly<{
  id: string;
  icon: ReactNode;
  title: string;
  badge?: ReactNode;
  description?: ReactNode;
  docs?: { href: string; label: string };
  actions?: ReactNode;
  children?: ReactNode;
}>) {
  return (
    <CollapsibleSection id={id} leading={icon} title={title} headingLevel="h4" trailing={badge}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {description ? (
            <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
          ) : null}
          {docs ? <DocsLink {...docs} /> : null}
        </div>
        {actions}
      </div>
      {children}
    </CollapsibleSection>
  );
}
