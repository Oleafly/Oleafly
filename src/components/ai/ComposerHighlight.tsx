import { forwardRef, useMemo } from "react";
import { tokenizeComposer, type ComposerTokenKind } from "@/lib/composer-tokens";
import { INLINE_PILL_BLUE, INLINE_PILL_TEAL } from "@/components/ui/inline-token";
import { cn } from "@/lib/utils";

function tokenClass(kind: ComposerTokenKind): string | undefined {
  if (kind === "skill") return INLINE_PILL_BLUE;
  if (kind === "mention") return INLINE_PILL_TEAL;
  return undefined;
}

interface ComposerHighlightProps {
  text: string;
  skillIds: readonly string[];
  paths: Iterable<string>;
  className?: string;
}

export const ComposerHighlight = forwardRef<HTMLDivElement, ComposerHighlightProps>(
  ({ text, skillIds, paths, className }, ref) => {
    const tokens = useMemo(
      () => tokenizeComposer(text, { skillIds, paths }),
      [paths, skillIds, text],
    );
    return (
      <div
        ref={ref}
        aria-hidden="true"
        dir="auto"
        data-testid="ai-composer-highlight"
        className={cn(
          "pointer-events-none absolute inset-0 select-none overflow-hidden whitespace-pre-wrap break-words text-foreground [unicode-bidi:plaintext]",
          className,
        )}
      >
        {tokens.map((token) => (
          <span
            key={`${token.kind}-${token.start}`}
            data-token={token.kind}
            className={tokenClass(token.kind)}
          >
            {text.slice(token.start, token.end)}
          </span>
        ))}
        <span>{"\u200b"}</span>
      </div>
    );
  },
);

ComposerHighlight.displayName = "ComposerHighlight";
