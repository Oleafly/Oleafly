export function ComposerPlaceholder() {
  return (
    <div
      aria-hidden
      data-testid="template-generate-composer-loading"
      className="skeleton-shimmer h-28 rounded-composer border bg-muted/40"
    />
  );
}
