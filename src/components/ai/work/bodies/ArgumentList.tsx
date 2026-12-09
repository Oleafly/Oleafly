import { CodeBlock } from "@/components/ui/code-block";
import { cn } from "@/lib/utils";
import type { ToolFields } from "../tool-view";
import { BODY_CODE } from "./CommandBody";

const HIDDEN = new Set(["mcp"]);

function shownValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((item) => typeof item === "string" || typeof item === "number")) {
    return value.join(", ");
  }
  return JSON.stringify(value);
}

function prettyOutput(output: string): string {
  try {
    const parsed = JSON.parse(output) as unknown;
    return parsed !== null && typeof parsed === "object" ? JSON.stringify(parsed, null, 2) : output;
  } catch {
    return output;
  }
}

export function ArgumentList({ args, output }: Readonly<{ args: ToolFields | null; output: string }>) {
  const entries = Object.entries(args ?? {}).filter(([key, value]) => !HIDDEN.has(key) && value !== undefined);
  return (
    <div data-testid="argument-list" className="space-y-2">
      {entries.length > 0 && (
        <dl className="grid select-text grid-cols-[auto_minmax(0,1fr)] gap-x-3 font-mono leading-relaxed">
          {entries.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-muted-foreground">{key}</dt>
              <dd className="min-w-0 whitespace-pre-wrap break-all text-foreground/85">{shownValue(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {output && <CodeBlock code={prettyOutput(output)} preClassName={cn(BODY_CODE, "text-muted-foreground")} />}
    </div>
  );
}
