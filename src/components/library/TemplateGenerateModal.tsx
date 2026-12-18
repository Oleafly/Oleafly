import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, Bookmark, BookmarkX, Check, Pencil, RotateCcw, Sparkles, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { CodeBlock } from "@/components/ui/code-block";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Field } from "@/components/ui/field";
import { InfoNote } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { KbdShortcut } from "@/components/ui/kbd";
import { LanguageTag } from "@/components/ui/language-tag";
import { ModalShell } from "@/components/ui/modal-shell";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Spinner } from "@/components/ui/spinner";
import { Stepper } from "@/components/ui/stepper";
import { Textarea } from "@/components/ui/textarea";
import { ChoiceCard } from "@/components/library/ChoiceCard";
import { CHOICE_ART } from "@/components/library/choice-art";
import { ComposerPlaceholder } from "@/components/library/template-chat/ComposerPlaceholder";
import type { TemplateChatStatus } from "@/components/library/template-chat/TemplateChat";
import type { TemplateContextState } from "@/components/library/template-chat/template-prompt";
import { forgetTemplateDrafts, templateDraftId } from "@/components/library/template-chat/template-session";
import type { DraftOutcome, TemplateToolHost } from "@/components/library/template-chat/template-tools";
import { errorText } from "@/lib/app-error";
import { formatList } from "@/lib/intl";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { logError } from "@/lib/log";
import { lazy } from "@/lib/preloadable";
import { cancelIsolatedCompile } from "@/lib/tauri";
import { notifyError } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useComposerDrafts } from "@/store/composer-drafts";
import {
  briefReady,
  compileGeneratedTemplate,
  deleteGeneratedTemplate,
  type DraftedTemplate,
  type GeneratedTemplate,
  isWordedChoice,
  pickedIn,
  type RequestPart,
  requestParts,
  requestText,
  type RequestWords,
  saveGeneratedTemplate,
  TEMPLATE_KIND_ORDER,
  TEMPLATE_KINDS,
  type TemplateBrief,
  type TemplateEngine,
  type TemplateEngineChoice,
  templateFromDraft,
  type TemplateKind,
  type TemplateOptionGroup,
} from "@/features/template-generate";

const TemplateChat = lazy(() =>
  import("@/components/library/template-chat/TemplateChat").then((module) => ({ default: module.TemplateChat })),
);

type Step = "kind" | "details" | "review";
type View = "preview" | "code";

const STEPS: readonly Step[] = ["kind", "details", "review"];
const ENGINE_NAMES: Record<TemplateEngine, string> = { xetex: "LaTeX", typst: "Typst", markdown: "Markdown" };
const ENGINE_LANGUAGES: Record<TemplateEngine, string> = { xetex: "latex", typst: "typst", markdown: "markdown" };
const ENGINE_CHOICES: readonly TemplateEngineChoice[] = ["auto", "xetex", "typst", "markdown"];
const PREVIEW_ENGINES: ReadonlySet<TemplateEngine> = new Set(["xetex", "typst"]);
const KIND_ART: Record<TemplateKind, string> = {
  paper: CHOICE_ART.templatePaper,
  report: CHOICE_ART.templateReport,
  cv: CHOICE_ART.templateCv,
  letter: CHOICE_ART.templateLetter,
  slides: CHOICE_ART.templateSlides,
  poster: CHOICE_ART.templatePoster,
  newsletter: CHOICE_ART.templateNewsletter,
  other: CHOICE_ART.templateOther,
};
const NEW_BRIEF: TemplateBrief = { kind: "paper", engine: "auto", picked: {}, notes: "" };
const NO_CHAT: TemplateChatStatus = { started: false, working: false, canSend: false };
const TITLE_ID = "generate-template-title";

interface Version {
  number: number;
  template: GeneratedTemplate;
  png: string | null;
  log: string;
  compiled: boolean | null;
  savedId: string | null;
}

function newSession(): string {
  return crypto.randomUUID();
}

function SkeletonPage() {
  return (
    <div className="flex h-full min-h-0 items-stretch justify-center rounded-xl bg-zinc-200 p-8">
      <div className="skeleton-shimmer flex w-full max-w-md flex-col gap-3 rounded-sm bg-white p-8 shadow-sm">
        <div className="mx-auto mt-4 h-3 w-1/2 rounded bg-zinc-200" />
        <div className="mx-auto h-2.5 w-1/3 rounded bg-zinc-100" />
        <div className="mt-6 h-2 w-full rounded bg-zinc-100" />
        <div className="h-2 w-11/12 rounded bg-zinc-100" />
        <div className="h-2 w-4/5 rounded bg-zinc-100" />
      </div>
    </div>
  );
}

function StepFooter({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="flex shrink-0 items-center justify-between gap-3 border-t px-6 py-3.5">{children}</div>;
}

function ReviewFooter({
  started,
  drafted,
  savedId,
  saving,
  using,
  onStartOver,
  onBack,
  onSave,
  onUnsave,
  onUse,
}: Readonly<{
  started: boolean;
  drafted: boolean;
  savedId: string | null;
  saving: boolean;
  using: boolean;
  onStartOver: () => void;
  onBack: () => void;
  onSave: () => void;
  onUnsave: (id: string) => void;
  onUse: () => void;
}>) {
  const { t } = useTranslation(["common", "library"]);
  return (
    <StepFooter>
      {started ? (
        <Button variant="secondary" data-testid="template-generate-start-over" onClick={onStartOver}>
          <RotateCcw className="size-4" />
          {t(($) => $.library.generate.review.startOver)}
        </Button>
      ) : (
        <Button variant="secondary" onClick={onBack}>
          <ArrowLeft className="size-4" />
          {t(($) => $.common.actions.back)}
        </Button>
      )}
      {started && (
        <div className="flex items-center gap-3">
          {savedId ? (
            <Button variant="secondary" className="group" disabled={saving} onClick={() => onUnsave(savedId)}>
              <Check className="size-4 text-emerald-500 group-hover:hidden" />
              <BookmarkX className="hidden size-4 text-destructive group-hover:block" />
              <span className="group-hover:hidden">{t(($) => $.library.generate.saved)}</span>
              <span className="hidden group-hover:inline">{t(($) => $.library.generate.unsave)}</span>
            </Button>
          ) : (
            <Button variant="secondary" data-testid="template-generate-save" disabled={!drafted || saving} onClick={onSave}>
              {saving ? <Spinner /> : <Bookmark className="size-4" />}
              {t(($) => $.library.generate.save)}
            </Button>
          )}
          <Button disabled={!drafted || using || saving} data-testid="template-generate-use" onClick={onUse}>
            {t(($) => $.library.generate.use)}
            <ArrowRight className="size-4" />
          </Button>
        </div>
      )}
    </StepFooter>
  );
}

function CloseConfirmation({
  open,
  busy,
  onConfirm,
  onCancel,
}: Readonly<{ open: boolean; busy: boolean; onConfirm: () => void; onCancel: () => void }>) {
  const { t } = useTranslation(["library"]);
  const words = busy
    ? {
        title: t(($) => $.library.generate.closing.generatingTitle),
        description: t(($) => $.library.generate.closing.generatingDescription),
        confirm: t(($) => $.library.generate.closing.generatingConfirm),
        cancel: t(($) => $.library.generate.closing.generatingCancel),
      }
    : {
        title: t(($) => $.library.generate.closing.unsavedTitle),
        description: t(($) => $.library.generate.closing.unsavedDescription),
        confirm: t(($) => $.library.generate.closing.unsavedConfirm),
        cancel: t(($) => $.library.generate.closing.unsavedCancel),
      };
  return (
    <ConfirmationDialog
      open={open}
      destructive
      title={words.title}
      description={words.description}
      confirmLabel={words.confirm}
      cancelLabel={words.cancel}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

function placed(parts: readonly RequestPart[]): (RequestPart & { at: number })[] {
  let at = 0;
  return parts.map((part) => {
    const entry = { ...part, at };
    at += part.text.length;
    return entry;
  });
}

function sameStatus(left: TemplateChatStatus, right: TemplateChatStatus): boolean {
  return left.started === right.started && left.working === right.working && left.canSend === right.canSend;
}

export function TemplateGenerateModal({
  open,
  onClose,
  onSaved,
}: Readonly<{
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}>) {
  const { t } = useTranslation(["common", "library"]);
  const [step, setStep] = useState<Step>("kind");
  const [brief, setBrief] = useState<TemplateBrief>(NEW_BRIEF);
  const [session, setSession] = useState(newSession);
  const [chat, setChat] = useState<TemplateChatStatus>(NO_CHAT);
  const [versions, setVersions] = useState<readonly Version[]>([]);
  const [shown, setShown] = useState(0);
  const [compiling, setCompiling] = useState(0);
  const [view, setView] = useState<View>("preview");
  const [renaming, setRenaming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [using, setUsing] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [confirmingStartOver, setConfirmingStartOver] = useState(false);
  const versionsRef = useRef<readonly Version[]>([]);
  const shownRef = useRef(0);
  const sessionRef = useRef(session);
  const prefilledRef = useRef("");
  sessionRef.current = session;
  const version = versions[shown] as Version | undefined;
  const started = chat.started;

  const keepVersions = useCallback((next: readonly Version[]) => {
    versionsRef.current = next;
    setVersions(next);
  }, []);
  const showVersion = useCallback((index: number) => {
    shownRef.current = index;
    setShown(index);
  }, []);

  const reset = useCallback(() => {
    setStep("kind");
    setBrief(NEW_BRIEF);
    setSession(newSession());
    setChat(NO_CHAT);
    keepVersions([]);
    showVersion(0);
    setCompiling(0);
    setView("preview");
    setRenaming(false);
    setSaving(false);
    setUsing(false);
    setConfirmingClose(false);
    setConfirmingStartOver(false);
    prefilledRef.current = "";
  }, [showVersion, keepVersions]);

  useEffect(() => {
    if (open) reset();
    else forgetTemplateDrafts(sessionRef.current);
  }, [open, reset]);

  const submit = useCallback(
    async (draft: DraftedTemplate): Promise<DraftOutcome | null> => {
      const owner = sessionRef.current;
      const template = templateFromDraft(draft);
      setCompiling((count) => count + 1);
      const result = await compileGeneratedTemplate(template)
        .catch((error: unknown) => ({ png: null, log: errorText(error instanceof Error ? error.message : String(error)) }))
        .finally(() => setCompiling((count) => Math.max(0, count - 1)));
      if (sessionRef.current !== owner) return null;
      const compiled = PREVIEW_ENGINES.has(template.engine) ? result.png !== null : null;
      const number = versionsRef.current.length + 1;
      keepVersions([...versionsRef.current, { number, template, png: result.png, log: result.log, compiled, savedId: null }]);
      showVersion(number - 1);
      setRenaming(false);
      return { version: number, compiled, log: result.log };
    },
    [showVersion, keepVersions],
  );
  const submitRef = useRef(submit);
  submitRef.current = submit;
  const host = useMemo<TemplateToolHost>(() => ({ submit: (draft) => submitRef.current(draft) }), []);
  const snapshot = useCallback((): TemplateContextState => {
    const current = versionsRef.current[shownRef.current];
    return {
      versions: versionsRef.current.length,
      shown: current ? { number: current.number, template: current.template, compiled: current.compiled } : null,
    };
  }, []);
  const onChatStatus = useCallback((next: TemplateChatStatus) => {
    setChat((current) => (sameStatus(current, next) ? current : next));
  }, []);

  const choiceLabel = useCallback(
    (id: string) => (isWordedChoice(id) ? t(($) => $.library.generate.details.choices[id]) : id),
    [t],
  );
  const engineLabel = (engine: TemplateEngineChoice) =>
    engine === "auto" ? t(($) => $.library.generate.details.automatic) : ENGINE_NAMES[engine];
  const kindName = useCallback((kind: TemplateKind) => t(($) => $.library.generate.kind.names[kind]), [t]);
  const groupLabel = useCallback((group: TemplateOptionGroup) => t(($) => $.library.generate.details.groups[group.id]), [t]);
  const words = useMemo<RequestWords>(
    () => ({
      sentence: (key, values) => t(($) => $.library.generate.request[key], values),
      kind: kindName,
      format: (engine) => ENGINE_NAMES[engine],
      group: (id) => t(($) => $.library.generate.details.groups[id]),
      choice: choiceLabel,
      list: (items) => formatList(items, { type: "unit", style: "short" }),
    }),
    [choiceLabel, kindName, t],
  );
  const request = useMemo(() => requestParts(brief, words), [brief, words]);

  if (!open) return null;

  const busy = chat.working || compiling > 0;
  const savedId = version?.savedId ?? null;
  const unsaved = version !== undefined && savedId === null;

  const endSession = () => {
    if (compiling > 0) {
      void cancelIsolatedCompile().catch((error: unknown) => logError("stop template compile", error));
    }
    forgetTemplateDrafts(session);
  };

  const close = () => {
    endSession();
    setConfirmingClose(false);
    onClose();
  };

  const requestClose = () => {
    if (busy || unsaved) setConfirmingClose(true);
    else close();
  };

  const startOver = () => {
    endSession();
    reset();
  };

  const ready = briefReady(brief);
  const goReview = () => {
    const text = requestText(request);
    if (text !== prefilledRef.current) {
      useComposerDrafts.getState().setText(templateDraftId(session), text);
      prefilledRef.current = text;
    }
    setStep("review");
  };

  const patchVersion = (patch: Partial<Version>) =>
    keepVersions(versionsRef.current.map((entry, index) => (index === shown ? { ...entry, ...patch } : entry)));

  const save = async (): Promise<string | null> => {
    if (!version) return null;
    if (version.savedId) return version.savedId;
    setSaving(true);
    try {
      const id = await saveGeneratedTemplate(version.template, version.png);
      patchVersion({ savedId: id });
      onSaved();
      return id;
    } catch (error) {
      notifyError("save the template", error, t(($) => $.library.generate.saveFailed));
      return null;
    } finally {
      setSaving(false);
    }
  };

  const unsave = async (id: string) => {
    setSaving(true);
    try {
      await deleteGeneratedTemplate(id);
      patchVersion({ savedId: null });
      onSaved();
    } catch (error) {
      notifyError("remove the template", error, t(($) => $.library.generate.removeFailed));
    } finally {
      setSaving(false);
    }
  };

  const applyTemplate = async () => {
    setUsing(true);
    try {
      const id = await save();
      if (!id) return;
      close();
      window.dispatchEvent(new CustomEvent("oleafly:use-template", { detail: { id } }));
    } finally {
      setUsing(false);
    }
  };

  const pick = (group: TemplateOptionGroup, id: string) => {
    const chosen = pickedIn(brief, group);
    let next: readonly string[] = [id];
    if (group.many) next = chosen.includes(id) ? chosen.filter((entry) => entry !== id) : [...chosen, id];
    setBrief({ ...brief, picked: { ...brief.picked, [group.id]: next } });
  };

  const stepper = (
    <div className="shrink-0 border-b px-6 py-2.5">
      <Stepper
        ariaLabel={t(($) => $.library.generate.steps.label)}
        current={STEPS.indexOf(step)}
        onStepChange={started ? undefined : (index) => setStep(STEPS[index])}
        steps={STEPS.map((id) => ({ id, label: t(($) => $.library.generate.steps[id]) }))}
      />
    </div>
  );

  const kindStep = (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <h3 className="text-sm font-medium">{t(($) => $.library.generate.kind.question)}</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="template-generate-kinds">
          {TEMPLATE_KIND_ORDER.map((kind) => (
            <ChoiceCard
              key={kind}
              compact
              testId={`template-generate-kind-${kind}`}
              image={KIND_ART[kind]}
              title={kindName(kind)}
              description={t(($) => $.library.generate.kind.hints[kind])}
              pressed={brief.kind === kind}
              onClick={() => setBrief({ ...NEW_BRIEF, kind, engine: brief.engine, notes: brief.notes })}
              onDoubleClick={() => setStep("details")}
            />
          ))}
        </div>
      </div>
      <StepFooter>
        <InfoNote className="text-xs leading-4.5">{t(($) => $.library.generate.hint)}</InfoNote>
        <Button data-testid="template-generate-next" onClick={() => setStep("details")}>
          {t(($) => $.common.actions.next)}
          <ArrowRight className="size-4" />
        </Button>
      </StepFooter>
    </>
  );

  const freeform = brief.kind === "other";
  const detailsStep = (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-6">
        <div className="grid grid-cols-2 gap-6">
          <div className="flex min-w-0 flex-col gap-4">
            <Field label={t(($) => $.library.generate.details.format)}>
              <SegmentedControl<TemplateEngineChoice>
                size="sm"
                ariaLabel={t(($) => $.library.generate.details.format)}
                value={brief.engine}
                onValueChange={(engine) => setBrief({ ...brief, engine })}
                options={ENGINE_CHOICES.map((engine) => ({ value: engine, label: engineLabel(engine), testId: `template-generate-engine-${engine}` }))}
              />
            </Field>
            {TEMPLATE_KINDS[brief.kind].groups.map((group) => {
              const label = groupLabel(group);
              const chosen = pickedIn(brief, group);
              return (
                <Field key={group.id} label={label}>
                  {group.many ? (
                    <div className="flex flex-wrap gap-1.5">
                      {group.choices.map((id) => (
                        <Chip key={id} pressed={chosen.includes(id)} onClick={() => pick(group, id)}>
                          {choiceLabel(id)}
                        </Chip>
                      ))}
                    </div>
                  ) : (
                    <SegmentedControl
                      size="sm"
                      ariaLabel={label}
                      value={chosen[0]}
                      onValueChange={(id) => pick(group, id)}
                      options={group.choices.map((id) => ({ value: id, label: choiceLabel(id) }))}
                    />
                  )}
                </Field>
              );
            })}
          </div>
          <div className="min-w-0">
            <Field id="template-generate-notes" label={freeform ? t(($) => $.library.generate.details.describe) : t(($) => $.library.generate.details.notes)}>
              <Textarea
                id="template-generate-notes"
                data-testid="template-generate-input"
                autoFocus={freeform}
                value={brief.notes}
                rows={6}
                onChange={(event) => setBrief({ ...brief, notes: event.target.value })}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && ready) {
                    event.preventDefault();
                    goReview();
                  }
                }}
                placeholder={
                  freeform ? t(($) => $.library.generate.details.describePlaceholder) : t(($) => $.library.generate.details.notesPlaceholder)
                }
                className="min-h-40 resize-none text-sm"
              />
            </Field>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <section aria-labelledby="template-generate-request-title" className="rounded-xl border bg-card p-4">
            <h3 id="template-generate-request-title" className="mb-2 text-xs font-medium text-muted-foreground">
              {t(($) => $.library.generate.details.requestTitle)}
            </h3>
            <p data-testid="template-generate-request" className="text-sm leading-relaxed">
              {placed(request).map((part) =>
                part.chosen ? (
                  <mark key={part.at} className="rounded bg-primary/15 px-0.5 text-foreground">
                    {part.text}
                  </mark>
                ) : (
                  <span key={part.at}>{part.text}</span>
                ),
              )}
            </p>
          </section>
          <p className="text-xs text-muted-foreground">{t(($) => $.library.generate.details.requestHint)}</p>
        </div>
      </div>
      <StepFooter>
        <Button variant="secondary" onClick={() => setStep("kind")}>
          <ArrowLeft className="size-4" />
          {t(($) => $.common.actions.back)}
        </Button>
        <Button
          data-testid="template-generate-review"
          disabled={!ready}
          aria-keyshortcuts={ariaKeyShortcuts("Mod-Enter")}
          onClick={goReview}
        >
          {t(($) => $.library.generate.details.toReview)}
          <ArrowRight className="size-4" />
          <KbdShortcut aria-hidden keys="Mod-Enter" size="sm" kbdClassName="bg-primary-foreground/20 text-primary-foreground" />
        </Button>
      </StepFooter>
    </>
  );

  const summary = [
    kindName(brief.kind),
    engineLabel(brief.engine),
    ...TEMPLATE_KINDS[brief.kind].groups.flatMap((group) => {
      const chosen = pickedIn(brief, group).map((id) => choiceLabel(id));
      if (group.many) return chosen;
      return chosen.map((choice) => t(($) => $.library.generate.review.summary, { group: groupLabel(group), choice }));
    }),
  ];

  const intro = (
    <div className="flex flex-col items-center gap-3 text-center">
      <h3 className="text-lg font-semibold">{t(($) => $.library.generate.review.heading)}</h3>
      <ul
        aria-label={t(($) => $.library.generate.steps.details)}
        className="m-0 flex list-none flex-wrap items-center justify-center gap-1.5 p-0"
      >
        {summary.map((text) => (
          <li key={text}>
            <Chip onClick={() => setStep("details")}>{text}</Chip>
          </li>
        ))}
        <li>
          <Chip data-testid="template-generate-change" onClick={() => setStep("details")}>
            <Pencil />
            {t(($) => $.library.generate.review.edit)}
          </Chip>
        </li>
      </ul>
    </div>
  );

  const selectVersion = (index: number) => {
    showVersion(index);
    setRenaming(false);
  };

  const previewBody = (() => {
    if (!version) return <SkeletonPage />;
    if (view === "code") {
      return (
        <CodeBlock
          code={version.template.source}
          className="h-full"
          preClassName="h-full overflow-auto whitespace-pre-wrap rounded-xl border bg-muted/40 p-4 pr-10 text-xs text-muted-foreground"
        />
      );
    }
    if (version.png) {
      return (
        <div className="flex h-full items-start justify-center overflow-auto rounded-xl bg-zinc-200 p-6">
          <img src={version.png} alt={t(($) => $.library.generate.previewAlt)} className="max-w-full rounded-sm bg-white shadow-md" />
        </div>
      );
    }
    return (
      <div className="relative h-full">
        <SkeletonPage />
        <p className="absolute inset-x-0 bottom-4 mx-auto w-fit rounded-full bg-black/70 px-3.5 py-1.5 text-xs text-white backdrop-blur-sm">
          {version.compiled === null ? t(($) => $.library.generate.previewUnsupported) : t(($) => $.library.generate.compileFailed)}
        </p>
      </div>
    );
  })();

  const statusLine = (() => {
    if (compiling > 0) {
      return (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Spinner size="xs" />
          {t(($) => $.library.generate.review.compiling)}
        </span>
      );
    }
    if (!version) return null;
    return (
      <>
        {version.compiled !== null && (
          <Badge variant={version.compiled ? "success" : "warning"} data-testid="template-generate-result">
            {version.compiled ? t(($) => $.library.generate.review.compiled) : t(($) => $.library.generate.review.notCompiled)}
          </Badge>
        )}
        <LanguageTag language={ENGINE_LANGUAGES[version.template.engine]} label={ENGINE_NAMES[version.template.engine]} />
      </>
    );
  })();

  const previewPane = (
    <section
      aria-label={t(($) => $.library.generate.viewPreview)}
      data-testid="template-generate-preview"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 border-r p-5"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
        <SegmentedControl<View>
          size="sm"
          className="col-start-2"
          ariaLabel={t(($) => $.library.generate.viewPreview)}
          value={view}
          onValueChange={setView}
          options={[
            { value: "preview", label: t(($) => $.library.generate.viewPreview), testId: "template-generate-view-preview" },
            { value: "code", label: t(($) => $.library.generate.viewSource), testId: "template-generate-view-code" },
          ]}
        />
        {versions.length > 1 && (
          <div className="col-start-3 flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            <span className="text-xs text-muted-foreground">{t(($) => $.library.generate.review.versions)}</span>
            {versions.map((entry, index) => (
              <Chip
                key={entry.number}
                pressed={index === shown}
                aria-label={t(($) => $.library.generate.review.version, { n: entry.number })}
                onClick={() => selectVersion(index)}
              >
                {entry.number}
              </Chip>
            ))}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">{previewBody}</div>
      <div className="flex min-h-6 items-center gap-2 text-xs">{statusLine}</div>
    </section>
  );

  const reviewStep = (
    <>
      <div className={cn("flex min-h-0 flex-1", !started && "justify-center overflow-y-auto")}>
        {started && previewPane}
        <div
          className={cn(
            "flex flex-col",
            started ? "min-h-0 w-[26rem] shrink-0" : "my-auto w-full max-w-2xl gap-4 px-6 py-8",
          )}
        >
          {!started && intro}
          <Suspense fallback={<ComposerPlaceholder />}>
            <TemplateChat
              key={session}
              session={session}
              host={host}
              snapshot={snapshot}
              placeholder={
                versions.length > 0
                  ? t(($) => $.library.generate.review.changePlaceholder)
                  : t(($) => $.library.generate.review.placeholder)
              }
              onStatus={onChatStatus}
            />
          </Suspense>
          {!started && chat.canSend && (
            <p className="text-center text-xs text-muted-foreground">{t(($) => $.library.generate.review.attachHint)}</p>
          )}
        </div>
      </div>
      <ReviewFooter
        started={started}
        drafted={version !== undefined}
        savedId={savedId}
        saving={saving}
        using={using}
        onStartOver={() => setConfirmingStartOver(true)}
        onBack={() => setStep("details")}
        onSave={() => void save()}
        onUnsave={(id) => void unsave(id)}
        onUse={() => void applyTemplate()}
      />
    </>
  );

  const body: Record<Step, ReactNode> = { kind: kindStep, details: detailsStep, review: reviewStep };
  const editing = renaming && version?.savedId === null;

  return (
    <>
      <ModalShell
        open
        onClose={requestClose}
        closeLabel={t(($) => $.common.actions.close)}
        labelledBy={TITLE_ID}
        testId="template-generate-modal"
        animated
        className="flex h-[min(88vh,820px)] w-full max-w-5xl flex-col overflow-hidden dark:bg-popover"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <Sparkles className="size-5" />
            </span>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1.5">
                <h2 id={TITLE_ID} className={cn("min-w-0 truncate text-base font-semibold leading-tight", editing && "sr-only")}>
                  {version ? version.template.name : t(($) => $.library.generate.title)}
                </h2>
                {editing && (
                  <Input
                    autoFocus
                    aria-label={t(($) => $.library.generate.review.name)}
                    value={version.template.name}
                    onChange={(event) => patchVersion({ template: { ...version.template, name: event.target.value } })}
                    onBlur={() => setRenaming(false)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") setRenaming(false);
                    }}
                    className="h-8 w-72"
                  />
                )}
                {version && !version.savedId && !editing && (
                  <Button
                    variant="ghost"
                    size="icon-compact"
                    aria-label={t(($) => $.library.generate.review.rename)}
                    onClick={() => setRenaming(true)}
                  >
                    <Pencil />
                  </Button>
                )}
              </div>
              {!version && <p className="text-xs text-muted-foreground">{t(($) => $.library.generate.subtitle)}</p>}
            </div>
          </div>
          <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={requestClose} aria-label={t(($) => $.common.actions.close)}>
            <X className="size-4" />
          </Button>
        </div>
        {stepper}
        {body[step]}
      </ModalShell>
      <CloseConfirmation open={confirmingClose} busy={busy} onConfirm={close} onCancel={() => setConfirmingClose(false)} />
      <ConfirmationDialog
        open={confirmingStartOver}
        destructive
        title={t(($) => $.library.generate.startOver.title)}
        description={t(($) => $.library.generate.startOver.description)}
        confirmLabel={t(($) => $.library.generate.startOver.confirm)}
        cancelLabel={t(($) => $.library.generate.startOver.cancel)}
        onConfirm={startOver}
        onCancel={() => setConfirmingStartOver(false)}
      />
    </>
  );
}
