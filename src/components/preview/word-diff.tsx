import { useMemo } from "react";
import { diffWords } from "@/lib/diff-words";
import { cn } from "@/lib/utils";

export const REMOVED_WORDS = "break-words rounded-sm bg-diff-delete px-0.5 line-through decoration-diff-delete-text/70";
export const ADDED_WORDS = "break-words rounded-sm bg-diff-insert px-0.5 underline decoration-diff-insert-text";

export function WordDiff({ removed, added, className }: Readonly<{ removed: string; added: string; className?: string }>) {
  return (
    <span className={cn("flex flex-wrap items-center gap-1 text-[0.8125rem]", className)}>
      {removed ? <span className={REMOVED_WORDS}>{removed}</span> : null}
      {added ? <span className={ADDED_WORDS}>{added}</span> : null}
    </span>
  );
}

export function WordChanges({ before, after, className }: Readonly<{ before: string; after: string; className?: string }>) {
  const tokens = useMemo(() => diffWords(before, after), [before, after]);
  return (
    <span className={cn("block whitespace-pre-wrap break-words", className)}>
      {tokens.map((token, index) => {
        const key = `${index}:${token.kind}`;
        if (token.kind === "same") return <span key={key}>{token.text}</span>;
        return (
          <span key={key} className={cn(token.kind === "del" ? REMOVED_WORDS : ADDED_WORDS, "box-decoration-clone px-0")}>
            {token.text}
          </span>
        );
      })}
    </span>
  );
}
