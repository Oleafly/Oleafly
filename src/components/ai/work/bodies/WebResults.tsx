import { ExternalLink } from "lucide-react";
import { safeWebUrl } from "@/lib/chat-activity";
import { fieldsOf, textOf, type ToolFields } from "../tool-view";
import { webAddress } from "../tool-kind";

interface WebResultView {
  readonly url: string;
  readonly title?: string;
  readonly snippet?: string;
}

const RESULT_LISTS = ["results", "sources", "items"] as const;
const URL_IN_TEXT = /https?:\/\/[^\s)<>"'\]]+/g;
const SHOWN = 10;

export function webResults(data: ToolFields | null, output: string): WebResultView[] {
  for (const key of RESULT_LISTS) {
    const list = data?.[key];
    if (!Array.isArray(list)) continue;
    const results = list.flatMap((item): WebResultView[] => {
      const result = fieldsOf(item);
      const url = safeWebUrl(textOf(result?.url) ?? textOf(result?.link));
      if (!url) return [];
      return [
        {
          url,
          title: textOf(result?.title),
          snippet: textOf(result?.snippet) ?? textOf(result?.description) ?? textOf(result?.content),
        },
      ];
    });
    if (results.length > 0) return results;
  }
  const found = [...new Set(output.match(URL_IN_TEXT) ?? [])];
  return found.flatMap((url): WebResultView[] => {
    const safe = safeWebUrl(url);
    return safe ? [{ url: safe }] : [];
  });
}

export function WebResults({
  query,
  results,
  onOpen,
}: Readonly<{
  query?: string;
  results: readonly WebResultView[];
  onOpen?: (url: string) => void;
}>) {
  return (
    <div data-testid="web-results" className="space-y-1.5">
      {query && <p className="select-text whitespace-pre-wrap break-words font-mono text-foreground/85">{query}</p>}
      {results.slice(0, SHOWN).map((result) => {
        const address = webAddress(result.url);
        return (
          <div key={result.url} className="min-w-0 select-text">
            {onOpen ? (
              <button
                type="button"
                onClick={() => onOpen(result.url)}
                className="group/link inline-flex max-w-full items-center gap-1 rounded-sm text-left font-medium text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground"
              >
                <span className="min-w-0 truncate group-hover/link:underline">{result.title ?? address}</span>
                <ExternalLink aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              </button>
            ) : (
              <p className="truncate font-medium text-foreground">{result.title ?? address}</p>
            )}
            {result.title && <p className="truncate text-muted-foreground">{address}</p>}
            {result.snippet && <p className="line-clamp-3 text-muted-foreground">{result.snippet}</p>}
          </div>
        );
      })}
    </div>
  );
}
