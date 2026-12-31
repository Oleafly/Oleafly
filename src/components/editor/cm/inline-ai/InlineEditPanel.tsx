import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Wand2 } from "lucide-react";
import { friendlyHint } from "@/components/ai/chat-errors";
import { getEditorView } from "@/components/editor/cm/controller";
import { SAVED_INSTRUCTIONS_TARGET } from "@/components/settings/ai-settings-navigation";
import { Button } from "@/components/ui/button";
import { addSavedInstruction, recordSavedInstructionUse } from "@/features/saved-instructions";
import { handoffToAssistant } from "@/features/assistant-handoff";
import { useProviderConfig } from "@/hooks/use-provider-config";
import { instructionBlock, runInlineCompletion } from "@/lib/ai-inline";
import { writeClipboardText } from "@/lib/clipboard";
import { logError } from "@/lib/log";
import { canSaveMore, hasSavedText, rankSavedInstructions, suggestInstructionName } from "@/lib/saved-instructions";
import type { DocumentEngineDescriptor, SavedInstruction } from "@/lib/tauri";
import { notifyError } from "@/lib/toast";
import { cn, FROSTED } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { useInlineEditStore } from "@/store/inlineEdit";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";
import { inlineActionsFor, type InlineAction } from "./actions";
import { DiffErrorBar, DiffNoticeBar } from "./DiffActionBar";
import { isLongEdit } from "./diff-ranges";
import { InlineComposer } from "./InlineComposer";
import { InlineReferences } from "./InlineReferences";
import { InlineCompare, InlineReviewStrip } from "./InlineReview";
import { acceptInlineEdit, rejectInlineEdit } from "./plugin";
import { useInlineModel } from "./use-inline-model";

const ELSEWHERE = `[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]`;
const CONTEXT_BEFORE = 1500;
const CONTEXT_AFTER = 600;
const HANDOFF_CHARS = 4000;

const ENGINE_NAMES: Readonly<Record<string, string>> = { latex: "LaTeX", typst: "Typst", markdown: "Markdown" };

interface LastRun {
  readonly instruction: string;
  readonly label: string;
  readonly previous: string | undefined;
}

const OWN_ENTER = "button, a[href], select, [role='button'], [role='menuitem'], [role='option'], [role='tab']";

function enterBelongsToFocus(event: KeyboardEvent): boolean {
  return event.target instanceof Element && event.target.closest(OWN_ENTER) !== null;
}

function keyBelongsElsewhere(event: KeyboardEvent): boolean {
  const target = event.target;
  if (!(target instanceof Element)) return false;
  const host = target.closest(ELSEWHERE);
  return host !== null && !host.contains(getEditorView()?.dom ?? null);
}

const KIND_TAG = /^\[([a-z_]+)\]\s*/u;

function plainError(error: unknown): string {
  const raw = (error instanceof Error ? error.message : String(error)).trim();
  const kind = KIND_TAG.exec(raw)?.[1];
  return friendlyHint(raw, undefined, "settings", kind) ?? raw.replace(KIND_TAG, "");
}

function withoutFinalBreak(text: string): string {
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

function engineName(engine: DocumentEngineDescriptor | undefined): string | null {
  return engine ? (ENGINE_NAMES[engine.source_format] ?? null) : null;
}

function currentEngine(): DocumentEngineDescriptor | undefined {
  const files = useFilesStore.getState();
  return files.engineLoaded ? files.engine : undefined;
}

function surroundings(from: number, to: number): { before: string; after: string } | undefined {
  const view = getEditorView();
  if (!view) return undefined;
  const doc = view.state.doc;
  return {
    before: doc.sliceString(Math.max(0, from - CONTEXT_BEFORE), from),
    after: doc.sliceString(to, Math.min(doc.length, to + CONTEXT_AFTER)),
  };
}

interface SelectionLines {
  readonly file: string;
  readonly first: number;
  readonly last: number;
}

function selectionLines(from: number, to: number): SelectionLines | null {
  const view = getEditorView();
  const path = useFilesStore.getState().activePath;
  if (!view || !path) return null;
  const doc = view.state.doc;
  return {
    file: path.split("/").pop() ?? path,
    first: doc.lineAt(Math.min(from, doc.length)).number,
    last: doc.lineAt(Math.min(to, doc.length)).number,
  };
}

function SetUpProviderCard({ onOpenSettings }: Readonly<{ onOpenSettings: () => void }>) {
  const { t } = useTranslation(["editor"]);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    buttonRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className={cn("whitespace-normal rounded-composer border p-4 font-sans text-popover-foreground", FROSTED)}>
      <p className="flex items-center gap-2 text-sm font-medium">
        <Wand2 aria-hidden className="size-4 text-primary" />
        {t(($) => $.editor.inlineAi.setUpProvider)}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{t(($) => $.editor.inlineAi.setUpProviderHint)}</p>
      <Button ref={buttonRef} size="compact" className="mt-3" onClick={onOpenSettings}>
        {t(($) => $.editor.inlineAi.openAiSettings)}
      </Button>
    </div>
  );
}

export function InlineEditPanel() {
  const { t } = useTranslation(["common", "editor"]);
  const session = useInlineEditStore((s) => s.session);
  const { config } = useProviderConfig();
  const abortRef = useRef<AbortController | null>(null);
  const lastRun = useRef<LastRun | null>(null);
  const [since, setSince] = useState<number | null>(null);
  const [working, setWorking] = useState("");

  const reset = useCallback(() => useInlineEditStore.getState().reset(), []);
  const openSettings = useCallback(
    (scrollTarget: string | null = null) => {
      reset();
      const settings = useSettingsStore.getState();
      if (scrollTarget) settings.setSettingsScrollTarget(scrollTarget);
      settings.setSettingsInitialSection("ai");
      settings.setSettingsOpen(true);
    },
    [reset],
  );
  const busy = session?.phase === "streaming";
  const choice = useInlineModel(busy, openSettings);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (session?.phase !== "withdrawn") return;
    abortRef.current?.abort();
    abortRef.current = null;
  }, [session?.phase]);

  const close = () => {
    abortRef.current?.abort();
    reset();
    getEditorView()?.focus();
  };
  const accept = () => {
    const view = getEditorView();
    if (view) acceptInlineEdit(view);
  };
  const reject = () => {
    const view = getEditorView();
    if (view) rejectInlineEdit(view);
  };
  const dismiss = () => {
    const phase = useInlineEditStore.getState().session?.phase;
    if (phase === "reviewing") reject();
    else close();
  };

  const run = async (instruction: string, label: string, previous?: string) => {
    const s = useInlineEditStore.getState().session;
    if (!s || !instruction.trim()) return;
    lastRun.current = { instruction, label, previous };
    const store = useInlineEditStore.getState();
    const view = getEditorView();
    const original = view ? view.state.sliceDoc(s.from, s.to) : s.original;
    store.startStreaming(original);
    setSince(Date.now());
    setWorking(label);
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    try {
      const revised = await runInlineCompletion({
        engine: currentEngine(),
        instruction,
        preferences: config?.ai_system_prompt,
        selection: original,
        previous,
        context: surroundings(s.from, s.to),
        model: choice.model,
        local: choice.local,
        effort: choice.effort,
        signal: controller.signal,
        onToken: (full) => useInlineEditStore.getState().appendProposed(full),
      });
      if (controller.signal.aborted) return;
      useInlineEditStore.getState().appendProposed(revised);
      useInlineEditStore.getState().finishReviewing();
    } catch (error) {
      if (!controller.signal.aborted) {
        void logError("ai", error);
        useInlineEditStore.getState().fail(plainError(error));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setSince(null);
    }
  };

  const stop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSince(null);
    useInlineEditStore.getState().backToPrompt();
  };

  const runAction = (action: InlineAction) => {
    if (action.references) {
      useInlineEditStore.getState().findReferences();
      return;
    }
    void run(action.instruction, action.label(engineName(currentEngine())));
  };

  const runSaved = (instruction: SavedInstruction) => {
    recordSavedInstructionUse([instruction.id]).catch((error: unknown) => {
      void logError("ai", error);
    });
    void run(instruction.text, instruction.name);
  };

  const submit = () => {
    const s = useInlineEditStore.getState().session;
    if (!s) return;
    const typed = s.instruction.trim();
    if (!typed) return;
    void run(typed, typed, s.phase === "reviewing" ? s.proposed : undefined);
  };

  const retry = () => {
    const last = lastRun.current;
    if (last) void run(last.instruction, last.label, last.previous);
    else useInlineEditStore.getState().backToPrompt();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: `run` reads the live store; re-creating the effect on its identity would re-fire the request.
  useEffect(() => {
    if (!session?.autoRun || session.phase !== "prompting") return;
    if (!choice.loaded || !choice.ready) return;
    const instruction = session.instruction;
    useInlineEditStore.setState((st) =>
      st.session ? { session: { ...st.session, autoRun: false, instruction: "" } } : st,
    );
    void run(instruction, instruction);
  }, [session?.autoRun, session?.phase, choice.loaded, choice.ready]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-subscribes on each session change; handlers read the live store/view.
  useEffect(() => {
    if (!session) return;
    const onKey = (e: KeyboardEvent) => {
      if (useTourStore.getState().activeTourId) return;
      if (keyBelongsElsewhere(e)) return;
      const phase = useInlineEditStore.getState().session?.phase;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (phase === "streaming") stop();
        else dismiss();
      } else if (
        e.key === "Enter" &&
        !e.shiftKey &&
        phase === "reviewing" &&
        !enterBelongsToFocus(e) &&
        !useInlineEditStore.getState().session?.instruction.trim()
      ) {
        e.preventDefault();
        e.stopPropagation();
        accept();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [session]);

  if (!session) return null;

  const saved = rankSavedInstructions(config);
  const engine = engineName(currentEngine());
  const lastInstruction = lastRun.current?.instruction.trim() ?? "";
  const canSave =
    config !== null &&
    lastInstruction !== "" &&
    lastRun.current?.label === lastInstruction &&
    !hasSavedText(config, lastInstruction) &&
    canSaveMore(config);

  const saveInstruction = async () => {
    try {
      await addSavedInstruction(suggestInstructionName(lastInstruction), lastInstruction);
    } catch (error) {
      notifyError("ai", error, t(($) => $.editor.savedInstructions.saveFailed));
    }
  };

  const openInChat = () => {
    const s = useInlineEditStore.getState().session;
    if (!s) return;
    const prompt = [
      "Continue this inline edit with full project tools (read/write/compile/verify).",
      "",
      instructionBlock(lastRun.current?.instruction ?? "(no instruction)"),
      "",
      "Original selection:",
      "```",
      s.original.slice(0, HANDOFF_CHARS),
      "```",
      s.proposed ? ["", "Proposed rewrite so far:", "```", s.proposed.slice(0, HANDOFF_CHARS), "```"].join("\n") : "",
    ]
      .filter(Boolean)
      .join("\n");
    handoffToAssistant(prompt, { autoSend: false });
    reset();
  };

  const copyRevised = () => {
    const proposed = useInlineEditStore.getState().session?.proposed ?? "";
    writeClipboardText(proposed).catch((error: unknown) => {
      void logError("clipboard", error);
    });
  };

  const chipFor = (from: number, to: number): string | null => {
    const lines = selectionLines(from, to);
    if (!lines) return null;
    return lines.first === lines.last
      ? t(($) => $.editor.inlineAi.selectionLine, { file: lines.file, line: lines.first })
      : t(($) => $.editor.inlineAi.selectionLines, { file: lines.file, from: lines.first, to: lines.last });
  };

  const composer = (placeholder: string, chip: string | null, actions: readonly InlineAction[] | null) => (
    <InlineComposer
      chip={chip}
      value={session.instruction}
      onChange={(value) => useInlineEditStore.getState().setInstruction(value)}
      onSubmit={submit}
      placeholder={placeholder}
      busy={busy}
      since={since}
      working={working}
      onStop={stop}
      onClose={close}
      picker={choice.picker}
      effortControl={choice.effortControl}
      actions={actions}
      engine={engine}
      saved={actions ? saved : []}
      onAction={runAction}
      onSaved={runSaved}
      onManageSaved={() => openSettings(SAVED_INSTRUCTIONS_TARGET)}
    />
  );

  const renderPanel = () => {
    if (session.phase === "withdrawn") {
      return <DiffNoticeBar message={t(($) => $.editor.inlineAi.withdrawn)} onDismiss={close} />;
    }
    if (!choice.ready) return <SetUpProviderCard onOpenSettings={() => openSettings()} />;
    if (session.phase === "error") {
      return <DiffErrorBar message={session.error ?? ""} onRetry={retry} onDismiss={close} />;
    }
    if (session.phase === "references") {
      return (
        <InlineReferences
          selection={session.original}
          doc={() => getEditorView()?.state.doc.toString() ?? ""}
          to={session.to}
          model={choice.model}
          effort={choice.effort}
          onClose={close}
          onInserted={() => {
            reset();
            getEditorView()?.focus();
          }}
        />
      );
    }
    if (session.phase === "reviewing" && withoutFinalBreak(session.proposed) === withoutFinalBreak(session.original)) {
      return <DiffNoticeBar message={t(($) => $.editor.inlineAi.noChange)} onRetry={retry} onDismiss={reject} />;
    }
    if (session.phase === "reviewing") {
      const long = isLongEdit(session.original, session.proposed);
      return (
        <>
          <InlineReviewStrip
            original={session.original}
            proposed={session.proposed}
            version={session.version}
            versions={session.versions.length}
            onAccept={accept}
            onReject={reject}
            onRetry={retry}
            onShowVersion={(index) => useInlineEditStore.getState().showVersion(index)}
            onContinue={openInChat}
            onCopy={copyRevised}
            onSave={canSave ? () => void saveInstruction() : undefined}
          />
          {long ? <InlineCompare original={session.original} proposed={session.proposed} /> : null}
          <div className={long ? "mt-2" : undefined}>
            {composer(t(($) => $.editor.inlineAi.refinePlaceholder), null, null)}
          </div>
        </>
      );
    }
    return composer(
      t(($) => $.editor.inlineAi.promptPlaceholderShort),
      chipFor(session.from, session.to),
      session.phase === "prompting" ? inlineActionsFor(engine) : null,
    );
  };

  return <div className="max-w-[48rem] whitespace-normal py-1.5 pr-4 font-sans">{renderPanel()}</div>;
}
