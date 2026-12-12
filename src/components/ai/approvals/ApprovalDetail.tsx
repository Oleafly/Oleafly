import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ApprovalKind, ApprovalRequestView } from "@/components/ai/assistant-contracts";
import { ChangeList } from "@/components/ai/acp/ChangeList";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { watchSize } from "@/components/ui/comments/comment-resize";
import { TONES } from "@/components/ui/tones";
import { useDisplayText } from "@/lib/display-path";
import { cn } from "@/lib/utils";
import { splitApprovalText, type ApprovalTextRun } from "./approval-text";
import { ApprovalRuns } from "./ApprovalRuns";

type Translate = TFunction<["common", "ai"]>;

const BOX =
  "max-h-40 whitespace-pre-wrap rounded-md border-border/60 bg-muted/50 px-2.5 py-1.5 pr-9 text-xs leading-5 focus-visible:border-focus";

function noun(kind: ApprovalKind, t: Translate): string {
  switch (kind) {
    case "command":
      return t(($) => $.ai.approvalRow.noun.command);
    case "edit":
      return t(($) => $.ai.approvalRow.noun.edit);
    case "read":
      return t(($) => $.ai.approvalRow.noun.read);
    case "internet":
      return t(($) => $.ai.approvalRow.noun.internet);
    case "tool":
      return t(($) => $.ai.approvalRow.noun.tool);
    case "task":
      return t(($) => $.ai.approvalRow.noun.task);
    case "note":
      return t(($) => $.ai.approvalRow.noun.note);
    default:
      return t(($) => $.ai.approvalRow.noun.permission);
  }
}

function TextPart({
  copy,
  runs,
  label,
  end = false,
  onOverflow,
}: Readonly<{
  copy: string;
  runs: readonly ApprovalTextRun[];
  label: string;
  end?: boolean;
  onOverflow: (overflowing: boolean) => void;
}>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current?.querySelector("pre");
    if (!box) return;
    if (end) box.scrollTop = box.scrollHeight;
    const measure = () => onOverflow(box.scrollHeight > box.clientHeight + 1);
    measure();
    return watchSize(box, measure);
  }, [end, onOverflow]);
  return (
    <div ref={ref} className="min-w-0">
      <CodeBlock code={copy} tabIndex={0} aria-label={label} preClassName={cn(BOX, "break-all")}>
        <ApprovalRuns runs={runs} />
      </CodeBlock>
    </div>
  );
}

function ApprovalText({ text, label }: Readonly<{ text: string; label: string }>) {
  const { t } = useTranslation(["common", "ai"]);
  const parts = useMemo(() => splitApprovalText(text), [text]);
  const [headCut, setHeadCut] = useState(false);
  const [tailCut, setTailCut] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <TextPart copy={text} runs={parts.head} label={label} onOverflow={setHeadCut} />
      {parts.tail && (
        <>
          <p className={TONES.amber.text}>{t(($) => $.ai.approvalRow.cut, { count: parts.hidden })}</p>
          <TextPart copy={text} runs={parts.tail} label={label} end onOverflow={setTailCut} />
        </>
      )}
      {(headCut || tailCut) && (
        <p className="text-muted-foreground">
          {parts.tail ? t(($) => $.ai.approvalRow.scrollParts) : t(($) => $.ai.approvalRow.scroll)}
        </p>
      )}
    </div>
  );
}

export function ApprovalDetail({ request }: Readonly<{ request: ApprovalRequestView }>): ReactElement {
  const { t } = useTranslation(["common", "ai"]);
  const displayText = useDisplayText();
  return (
    <div data-approval-kind={request.kind} className="flex min-w-0 flex-col gap-1.5 text-xs">
      {request.note && <p className="select-text text-muted-foreground">{displayText(request.note)}</p>}
      {request.code !== undefined && <ApprovalText text={request.code} label={noun(request.kind, t)} />}
      {request.fields && request.fields.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
          {request.fields.map((field) => (
            <Fragment key={field.label}>
              <dt className="text-muted-foreground">{field.label}</dt>
              <dd className={cn("min-w-0 select-text break-words", field.mono && "font-mono")}>
                {displayText(field.value)}
              </dd>
            </Fragment>
          ))}
        </dl>
      )}
      {request.text && (
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-muted-foreground">{request.text.label}</p>
          <CodeBlock
            code={request.text.value}
            tabIndex={0}
            aria-label={request.text.label}
            preClassName={cn(BOX, "break-words font-sans")}
          >
            {displayText(request.text.value)}
          </CodeBlock>
          {request.text.more && <p className="text-muted-foreground">{request.text.more}</p>}
        </div>
      )}
      {request.image && (
        <img
          src={request.image.src}
          alt={request.image.alt}
          className="max-h-48 max-w-full self-start rounded-md border bg-white object-contain p-1"
        />
      )}
      <ChangeList
        changes={request.changes ?? []}
        paths={request.paths ?? []}
        initialOpen={request.changes?.length === 1 ? 0 : null}
        namedBy={request.summary}
      />
      {request.review && (
        <Button type="button" variant="outline" size="compact" className="self-start" onClick={request.review}>
          {t(($) => $.ai.approvalRow.review)}
        </Button>
      )}
    </div>
  );
}
