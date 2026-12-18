import { useId, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Send, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { CodeBlock } from "@/components/ui/code-block";
import { Collapse } from "@/components/ui/collapse";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Input } from "@/components/ui/input";
import { repairRequest } from "@/features/template-generate";
import type { ChatMessage } from "@/store/chats";
import { turnOffers, type ChoiceQuestion } from "./template-tools";

interface Answer {
  readonly used: boolean;
  readonly answer: (text: string) => void;
}

function CompileProblem({ log, answer, used }: Readonly<Answer & { log: string }>) {
  const { t } = useTranslation(["library"]);
  const [open, setOpen] = useState(false);
  return (
    <div data-testid="template-generate-problem" className="flex flex-col gap-2">
      <InlineAlert bordered tone="warning" size="sm" live={false}>
        {t(($) => $.library.generate.compileWarning)}
      </InlineAlert>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" disabled={used} data-testid="template-generate-fix" onClick={() => answer(repairRequest(log))}>
          <Wrench />
          {t(($) => $.library.generate.review.fix)}
        </Button>
        {log && (
          <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t(($) => $.library.generate.compileLog)}
          </Button>
        )}
      </div>
      <Collapse open={open && log !== ""}>
        <CodeBlock
          code={log}
          preClassName="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground"
        />
      </Collapse>
    </div>
  );
}

function QuestionCard({ choice, answer, used }: Readonly<Answer & { choice: ChoiceQuestion }>) {
  const { t } = useTranslation(["library"]);
  const questionId = useId();
  const [other, setOther] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (other.trim()) answer(other.trim());
  };
  return (
    <section
      aria-labelledby={questionId}
      data-testid="template-generate-question"
      className="flex flex-col gap-2 rounded-lg border bg-card p-3"
    >
      <p id={questionId} className="text-sm font-medium">
        {choice.question}
      </p>
      <div className="flex flex-col gap-1.5">
        {choice.options.map((option) => (
          <Button
            key={option.label}
            variant="outline"
            size="sm"
            disabled={used}
            className="h-auto justify-start whitespace-normal py-1.5 text-left"
            onClick={() => answer(option.label)}
          >
            <span className="flex min-w-0 flex-col items-start gap-0.5">
              <span>{option.label}</span>
              {option.detail && <span className="text-xs font-normal text-muted-foreground">{option.detail}</span>}
            </span>
          </Button>
        ))}
      </div>
      {choice.allowOther && (
        <form className="flex items-center gap-1.5" onSubmit={submit}>
          <Input
            value={other}
            disabled={used}
            aria-label={t(($) => $.library.generate.question.other)}
            placeholder={t(($) => $.library.generate.question.other)}
            onChange={(event) => setOther(event.target.value)}
            className="h-8 text-sm"
          />
          <Button type="submit" size="sm" disabled={used || !other.trim()}>
            <Send />
            {t(($) => $.library.generate.question.send)}
          </Button>
        </form>
      )}
    </section>
  );
}

function Suggestions({ suggestions, answer, used }: Readonly<Answer & { suggestions: readonly string[] }>) {
  const { t } = useTranslation(["library"]);
  return (
    <ul
      aria-label={t(($) => $.library.generate.question.suggestions)}
      data-testid="template-generate-suggestions"
      className="m-0 flex list-none flex-wrap gap-1.5 p-0"
    >
      {suggestions.map((suggestion) => (
        <li key={suggestion} className="min-w-0 max-w-full">
          <Chip disabled={used} className="whitespace-normal text-left" onClick={() => answer(suggestion)}>
            {suggestion}
          </Chip>
        </li>
      ))}
    </ul>
  );
}

export function TemplateTurnExtras({
  message,
  send,
  latest,
}: Readonly<{ message: ChatMessage; send: (text: string) => void; latest: boolean }>) {
  const offers = useMemo(() => turnOffers(message), [message]);
  const [used, setUsed] = useState(false);
  const failed = offers.draft?.compiled === false ? offers.draft : null;
  if (!latest || (!failed && !offers.choice && offers.suggestions.length === 0)) return null;
  const answer = (text: string) => {
    setUsed(true);
    send(text);
  };
  return (
    <div data-template-turn className="mx-1 mt-2 flex flex-col gap-2">
      {failed && <CompileProblem log={failed.log} answer={answer} used={used} />}
      {offers.choice && <QuestionCard choice={offers.choice} answer={answer} used={used} />}
      {offers.suggestions.length > 0 && <Suggestions suggestions={offers.suggestions} answer={answer} used={used} />}
    </div>
  );
}
