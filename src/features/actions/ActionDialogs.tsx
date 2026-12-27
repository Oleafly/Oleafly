import { commandLine, commandOn, fillTemplate, isCommandStep, plainlyShown, type Question, showArgv, type Step } from "@oleafly/actions";
import { Command } from "cmdk";
import { Check, FolderLock, ShieldAlert } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { COMMAND_ITEM } from "@/components/ui/command-dialog";
import { Field } from "@/components/ui/field";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { ModalShell } from "@/components/ui/modal-shell";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { projectItems } from "@/features/snippets/project-items";
import { initialFocusTarget } from "@/components/ui/use-modal-accessibility";
import { writeClipboardText } from "@/lib/clipboard";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useFolderAccessStore } from "@/store/folder-access";
import { type ApprovalReason, type AskRequest, closeResult, useAskStore } from "./ask";
import { type RunContext, stepFolder, valuesFor } from "./context";
import { lowerKeyShield } from "./key-shield";
import { ActionIcon } from "./icons";
import { canRemember, commandProblem } from "./runner";
import { inputLabel, outputLabel, scriptName, stepSummary } from "./step-text";
import { currentSystem } from "./system";

const LIST_LIMIT = 100;
const SEGMENTS = 4;
/** Commands that someone else wrote have to be seen, so a second Enter that was already on its way doesn't count. */
const LOOK_FIRST_MS = 600;

function Shell({ onClose, icon, title, body, testId, children }: Readonly<{ onClose: () => void; icon: ReactNode; title: string; body?: string; testId: string; children: ReactNode }>) {
  const { t } = useTranslation(["common"]);
  const inside = useKeptFocus();
  return (
    <ModalShell open focusNow onClose={onClose} closeLabel={t(($) => $.common.actions.cancel)} layer="nested" width="md" className="p-5" label={title} testId={testId}>
      <div ref={inside} className="flex max-h-[calc(88vh-2.5rem)] flex-col">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {icon}
          <span className="min-w-0 truncate">{title}</span>
        </h2>
        {body ? <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{body}</p> : null}
        {children}
      </div>
    </ModalShell>
  );
}

const POPUP = '[data-radix-popper-content-wrapper], [role="listbox"], [role="dialog"]:not([data-state="closed"])';

/** Enter runs programs here, so a menu that closes late must not leave the keys going to the document behind. */
function useKeptFocus() {
  const inside = useRef<HTMLDivElement>(null);
  useEffect(() => {
    lowerKeyShield();
    const keep = ({ target }: FocusEvent) => {
      const dialog = inside.current?.closest<HTMLElement>('[role="dialog"]');
      if (!dialog || !(target instanceof Element) || dialog.contains(target) || target.closest(POPUP)) return;
      initialFocusTarget(dialog).focus({ preventScroll: true });
    };
    document.addEventListener("focusin", keep);
    return () => document.removeEventListener("focusin", keep);
  }, []);
  return inside;
}

const Footer = ({ children }: Readonly<{ children: ReactNode }>) => <div className="mt-5 flex shrink-0 justify-end gap-2">{children}</div>;

export function questionLabel(question: Question, labels: Readonly<Record<string, string>>, t: ReturnType<typeof useTranslation<["automation"]>>["t"]): string {
  const own = labels[question.number]?.trim();
  if (own) return own;
  switch (question.kind) {
    case "file":
      return t(($) => $.automation.ask.file);
    case "image":
      return t(($) => $.automation.ask.image);
    case "label":
      return t(($) => $.automation.ask.label);
    case "cite":
      return t(($) => $.automation.ask.cite);
    case "choice":
      return t(($) => $.automation.ask.choice);
    case "text":
      return t(($) => $.automation.ask.text);
  }
}

const Detail = ({ name, value }: Readonly<{ name: string; value: string }>) => (
  <span>
    {name} <span className="text-foreground">{value}</span>
  </span>
);

/** Exactly what will run and where its output goes, with the answers filled in. */
export function CommandPreview({ steps, context, questions, answers }: Readonly<{ steps: readonly Step[]; context: RunContext; questions: readonly Question[]; answers: Readonly<Record<string, string>> }>) {
  const { t } = useTranslation(["automation"]);
  return (
    <ol data-testid="action-commands" className="max-h-64 min-h-0 select-text space-y-2 overflow-y-auto rounded-lg border bg-code-block p-3 text-xs">
      {steps.map((step, index) => {
        if (!isCommandStep(step)) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the steps don't move while the dialog is open
            <li key={index} className="flex gap-2.5">
              <span className="w-3 shrink-0 text-right tabular-nums text-muted-foreground">{index + 1}</span>
              <span className="min-w-0 flex-1 text-muted-foreground">
                {stepSummary(step)}
                {step.kind === "assistant" ? <span className="block whitespace-pre-wrap break-words text-foreground">{plainlyShown(fillTemplate(step.prompt, valuesFor("project", context, answers, questions)))}</span> : null}
              </span>
            </li>
          );
        }
        const line = commandLine(step.kind === "program" ? commandOn(step, currentSystem()) : step.args, valuesFor(step.folder, context, answers, questions));
        const shown = line.ok ? showArgv(line.argv) : step.kind === "script" && line.problem === "empty" ? "" : null;
        const folder = stepFolder(step.folder, context);
        const where = folder ? t(($) => $.automation.ask.inFolder, { folder }) : t(($) => $.automation.ask.inProject);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: the steps don't move while the dialog is open
          <li key={index} className="flex gap-2.5">
            <span className="w-3 shrink-0 text-right tabular-nums text-muted-foreground">{index + 1}</span>
            <span className="min-w-0 flex-1">
              {step.kind === "script" ? <span className="block whitespace-pre-wrap break-words font-mono text-foreground">{plainlyShown(step.code)}</span> : null}
              {shown === null ? (
                <span className="block text-destructive">{line.ok ? "" : commandProblem(line.problem, line.detail)}</span>
              ) : shown ? (
                <span className="block whitespace-pre-wrap break-words font-mono text-foreground">{shown}</span>
              ) : null}
              <span className="flex flex-wrap gap-x-3 text-[0.6875rem] text-muted-foreground">
                <span>{step.kind === "script" ? `${scriptName(step.language)}, ${where}` : where}</span>
                {step.input === "none" ? null : <Detail name={t(($) => $.automation.editor.reads)} value={inputLabel(step.input)} />}
                {step.output === "log" ? null : <Detail name={t(($) => $.automation.editor.output)} value={step.output === "file" ? plainlyShown(fillTemplate(step.outputFile ?? "", valuesFor("project", context, answers, questions))) : outputLabel(step.output)} />}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Files, labels and references can be many, so they are searched instead of listed. */
function ItemPicker({ id, label, kind, value, onChange, first }: Readonly<{ id: string; label: string; kind: "file" | "image" | "label" | "cite"; value: string; onChange: (value: string) => void; first: boolean }>) {
  const { t } = useTranslation(["automation"]);
  const items = useMemo(() => projectItems(kind).map((item) => item.label), [kind]);
  const [query, setQuery] = useState("");
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
    return items.filter((item) => words.every((word) => item.toLowerCase().includes(word))).slice(0, LIST_LIMIT);
  }, [items, query]);
  return (
    <Command shouldFilter={false} label={label} className="overflow-hidden rounded-md border border-input bg-background focus-within:border-primary">
      <Command.Input
        id={id}
        value={query}
        onValueChange={setQuery}
        data-modal-initial-focus={first || undefined}
        placeholder={value || t(($) => $.automation.ask.typeToSearch)}
        className={cn("h-9 w-full border-b bg-transparent px-3 text-sm", value ? "placeholder:text-foreground" : "placeholder:text-muted-foreground")}
      />
      <Command.List className="max-h-36 overflow-y-auto p-1">
        {found.map((item) => (
          <Command.Item
            key={item}
            value={item}
            onSelect={() => {
              onChange(item);
              setQuery("");
            }}
            className={cn(COMMAND_ITEM, "h-7 rounded-md px-2 text-xs")}
          >
            <span className="min-w-0 truncate">{item}</span>
            {item === value ? <Check aria-hidden className="ml-auto size-3.5 shrink-0 text-primary" /> : null}
          </Command.Item>
        ))}
        <Command.Empty className="px-2 py-3 text-center text-xs text-muted-foreground">{t(($) => $.automation.ask.nothingFound)}</Command.Empty>
      </Command.List>
    </Command>
  );
}

function QuestionField({ question, label, value, onChange, first }: Readonly<{ question: Question; label: string; value: string; onChange: (value: string) => void; first: boolean }>) {
  const id = `action-question-${question.number}`;
  const { kind, options } = question;
  const choices = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (first) choices.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  }, [first]);
  if (kind === "choice" && options.length <= SEGMENTS && options.join("").length <= 32) {
    return (
      <Field label={label}>
        <div ref={choices} data-enter-runs="">
          <SegmentedControl size="sm" ariaLabel={label} value={value} onValueChange={onChange} options={options.map((option) => ({ value: option, label: option }))} />
        </div>
      </Field>
    );
  }
  if (kind === "choice") {
    return (
      <Field id={id} label={label}>
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger id={id} className="w-full" data-enter-runs="" data-modal-initial-focus={first || undefined}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>{options.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
    );
  }
  return (
    <Field id={id} label={label}>
      {kind === "text" ? (
        <Input {...LITERAL_INPUT} id={id} value={value} data-modal-initial-focus={first || undefined} autoComplete="off" onChange={(event) => onChange(event.target.value)} />
      ) : (
        <ItemPicker id={id} label={label} kind={kind} value={value} onChange={onChange} first={first} />
      )}
    </Field>
  );
}

function reasonText(reason: ApprovalReason, t: ReturnType<typeof useTranslation<["automation"]>>["t"]): string {
  switch (reason) {
    case "project":
      return t(($) => $.automation.ask.whyProject);
    case "changed":
      return t(($) => $.automation.ask.whyChanged);
    case "always":
      return t(($) => $.automation.ask.whyAlways);
    case "confirm":
      return t(($) => $.automation.ask.whyConfirm);
    case "values":
      return t(($) => $.automation.ask.whyValues);
    case "once":
      return "";
  }
}

function AskBody({ request, settle }: Readonly<{ request: AskRequest; settle: NonNullable<ReturnType<typeof useAskStore.getState>["settle"]> }>) {
  const { t } = useTranslation(["automation", "common"]);
  const { action, steps, questions, context, reason } = request;
  const [answers, setAnswers] = useState<Record<string, string>>({ ...request.answers });
  const [remember, setRemember] = useState(true);
  const [tried, setTried] = useState(false);
  const [shownAt] = useState(() => performance.now());
  const wary = reason === "project";
  const missing = questions.filter((question) => question.kind !== "text" && !(answers[question.number] ?? "").trim());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (wary && performance.now() - shownAt < LOOK_FIRST_MS) return;
    setTried(true);
    if (missing.length === 0) settle({ answers, remember });
  };
  /** Arrow keys choose an option and Space opens a list, so Enter is free to run. Ctrl+Enter runs from any field. */
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    const onChoice = event.target instanceof Element && event.target.closest("[data-enter-runs]") !== null;
    if (!onChoice && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.requestSubmit();
  };
  return (
    <Shell
      testId="action-ask"
      onClose={() => settle(null)}
      icon={reason ? <ShieldAlert aria-hidden className={cn("size-4 shrink-0", wary ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")} /> : <ActionIcon name={action.icon} className="text-muted-foreground" />}
      title={reason ? t(($) => $.automation.ask.title, { name: action.name }) : action.name}
      body={reason ? reasonText(reason, t) : undefined}
    >
      <form onSubmit={submit} onKeyDownCapture={onKeyDown} className="mt-4 flex min-h-0 flex-col">
        <div className="min-h-0 space-y-3 overflow-y-auto">
          {questions.map((question, index) => (
            <QuestionField
              key={question.number}
              question={question}
              first={index === 0}
              label={questionLabel(question, action.labels, t)}
              value={answers[question.number] ?? ""}
              onChange={(value) => setAnswers((current) => ({ ...current, [question.number]: value }))}
            />
          ))}
          {tried && missing.length > 0 ? <p role="alert" className="text-xs text-destructive">{t(($) => $.automation.ask.missing, { name: questionLabel(missing[0], action.labels, t) })}</p> : null}
          <CommandPreview steps={steps} context={context} questions={questions} answers={answers} />
          {reason && canRemember(reason) ? (
            <label htmlFor="action-remember" className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox id="action-remember" checked={remember} onCheckedChange={(value) => setRemember(value === true)} />
              {t(($) => $.automation.ask.remember)}
            </label>
          ) : null}
        </div>
        <Footer>
          <Button type="button" variant="ghost" size="sm" onClick={() => settle(null)}>
            {t(($) => $.common.actions.cancel)}
          </Button>
          <Button type="submit" size="sm" data-modal-initial-focus={questions.length === 0 || undefined}>
            {t(($) => $.automation.ask.run)}
          </Button>
        </Footer>
      </form>
    </Shell>
  );
}

function TrustDialog() {
  const { t } = useTranslation(["automation", "common", "shell"]);
  const trust = useAskStore((state) => state.trust);
  const trusting = useFolderAccessStore((state) => state.trusting !== null);
  if (!trust) return null;
  const agree = async () => trust.settle(await useFolderAccessStore.getState().grant("folder"));
  return (
    <Shell
      testId="action-trust"
      onClose={() => trust.settle(false)}
      icon={<FolderLock aria-hidden className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />}
      title={t(($) => $.automation.trust.title, { name: trust.name })}
      body={t(($) => $.automation.trust.body)}
    >
      <Footer>
        <Button variant="ghost" size="sm" data-modal-initial-focus onClick={() => trust.settle(false)}>
          {t(($) => $.common.actions.cancel)}
        </Button>
        <Button size="sm" disabled={trusting} onClick={() => void agree()}>
          {t(($) => $.shell.openedFolder.trust.trustFolder)}
        </Button>
      </Footer>
    </Shell>
  );
}

const LABELLED = /^([^:]{2,60}):\s+(\S.{0,60})$/u;

/** `Words in text: 512` reads better as a table. Anything less regular stays as it was printed. */
export function resultRows(text: string): [string, string][] {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > 40) return [];
  const rows = lines.flatMap((line) => {
    const match = LABELLED.exec(line);
    return match ? [[match[1], match[2]] as [string, string]] : [];
  });
  return rows.length === lines.length ? rows : [];
}

function ResultDialog() {
  const { t } = useTranslation(["automation", "common"]);
  const result = useAskStore((state) => state.result);
  const rows = useMemo(() => (result ? resultRows(result.text) : []), [result]);
  if (!result) return null;
  const copy = () =>
    void writeClipboardText(result.text).then(
      () => toast.success(t(($) => $.automation.result.copied)),
      () => toast.error(t(($) => $.automation.result.copyFailed)),
    );
  return (
    <Shell testId="action-result" onClose={closeResult} icon={<ActionIcon name={result.icon} className="text-muted-foreground" />} title={result.name} body={result.note || undefined}>
      {rows.length > 0 ? (
        <dl className="mt-3 min-h-0 select-text divide-y overflow-y-auto rounded-lg border text-sm">
          {rows.map(([name, value], index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: printed rows never move and can repeat
            <div key={index} className="flex items-center justify-between gap-4 px-3 py-2">
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="text-right font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <pre className="mt-3 min-h-0 select-text overflow-auto whitespace-pre-wrap break-words rounded-lg border bg-code-block p-3 text-xs">{result.text || t(($) => $.automation.run.printedNothing)}</pre>
      )}
      <Footer>
        <Button variant="ghost" size="sm" disabled={!result.text} onClick={copy}>
          {t(($) => $.automation.result.copy)}
        </Button>
        <Button size="sm" data-modal-initial-focus onClick={closeResult}>
          {t(($) => $.common.actions.close)}
        </Button>
      </Footer>
    </Shell>
  );
}

export function ActionDialogs() {
  const asked = useAskStore((state) => state.asked);
  const request = useAskStore((state) => state.request);
  const settle = useAskStore((state) => state.settle);
  return (
    <>
      <TrustDialog />
      {request && settle ? <AskBody key={asked} request={request} settle={settle} /> : null}
      <ResultDialog />
    </>
  );
}
