import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InfoHint, InfoNote } from "@/components/ui/info-hint";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { decodeAppError } from "@/lib/app-error";
import { hasOption, suggestedOptions, toggleOption } from "@/lib/compiler-option-suggestions";
import { formatList } from "@/lib/intl";
import { logError } from "@/lib/log";
import {
  checkCompilerOptions,
  type CheckedCompilerOptions,
  type CompilerId,
  type CompilerLines,
} from "@/lib/tauri";
import { COMPILER_IDS, COMPILER_NAMES } from "@/lib/tex-compilers";
import { cn } from "@/lib/utils";
import { useCompileStore } from "@/store/compile";
import { replaceCompilerOptions, useCompilerOptionsStore } from "@/store/compiler-options";
import { useEngineStore } from "@/store/engine";
import { CompilerOptionNotes, useActiveDistribution } from "./CompilerOptionNotes";

const SYSTEM_COMPILERS = COMPILER_IDS.filter((compiler) => compiler !== "tectonic");
const CHECK_DELAY_MS = 120;
const LINE_PROBLEMS: ReadonlySet<string> = new Set([
  "tex.compiler_options_open_quote",
  "tex.compiler_options_too_long",
]);

type Checks = Partial<Record<CompilerId, CheckedCompilerOptions>>;

function useChecks(lines: CompilerLines, distribution: string | undefined, active: boolean): Checks {
  const haltOnError = useCompileStore((state) => state.stopOnFirstError);
  const [checks, setChecks] = useState<Checks>({});
  // biome-ignore lint/correctness/useExhaustiveDependencies: another TeX distribution accepts other options
  useEffect(() => {
    if (!active) return;
    let current = true;
    const timer = window.setTimeout(() => {
      checkCompilerOptions(lines, haltOnError)
        .then((next) => {
          if (current) setChecks(next);
        })
        .catch((error: unknown) => void logError("check the compiler options", error));
    }, CHECK_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [lines, haltOnError, distribution, active]);
  return checks;
}

function useOptionLines() {
  const { lines: saved, drafts, load, type, commit: save } = useCompilerOptionsStore();
  const [failed, setFailed] = useState(false);
  const lines = useMemo(() => ({ ...saved, ...drafts }), [saved, drafts]);

  const report = useCallback((error: unknown) => {
    if (LINE_PROBLEMS.has(decodeAppError(error)?.code ?? "")) return;
    void logError("save the compiler options", error);
    setFailed(true);
  }, []);

  useEffect(() => {
    load().catch((error: unknown) => void logError("read the compiler options", error));
  }, [load]);

  const commit = useCallback(
    (compiler: CompilerId, line: string) => save(compiler, line).then(() => setFailed(false), report),
    [save, report],
  );

  const reset = useCallback(() => {
    setFailed(false);
    replaceCompilerOptions({}).catch(report);
  }, [report]);

  useEffect(
    () => () => {
      const { drafts: unsaved } = useCompilerOptionsStore.getState();
      for (const compiler of COMPILER_IDS) {
        const line = unsaved[compiler];
        if (line !== undefined) void commit(compiler, line);
      }
    },
    [commit],
  );

  return { saved, lines, failed, type, commit, reset };
}

function OptionsMenu({
  compiler,
  line,
  miktex,
  onOpen,
  onChange,
}: Readonly<{
  compiler: CompilerId;
  line: string;
  miktex: boolean;
  onOpen: () => void;
  onChange: (line: string) => void;
}>) {
  const { t } = useTranslation(["settings"]);
  return (
    <DropdownMenu onOpenChange={(open) => open && onOpen()}>
      <DropdownMenuTrigger asChild>
        <TooltipIconButton
          variant="outline"
          className="size-9"
          side="top"
          label={t(($) => $.settings.engine.compiling.options.add, { compiler: COMPILER_NAMES[compiler] })}
          data-testid={`compiler-options-add-${compiler}`}
        >
          <Plus aria-hidden />
        </TooltipIconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel>{t(($) => $.settings.engine.compiling.options.useful)}</DropdownMenuLabel>
        {suggestedOptions(compiler, miktex).map(({ option, benefit }) => (
          <DropdownMenuCheckboxItem
            key={option}
            checked={hasOption(line, option)}
            className="items-start whitespace-normal"
            data-testid={`compiler-option-${option}`}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={() => onChange(toggleOption(line, option))}
          >
            <span className="min-w-0">
              <span dir="ltr" className="block break-all font-mono text-xs leading-5">
                {option}
              </span>
              <span className="block text-xs text-muted-foreground">
                {t(($) => $.settings.engine.compiling.options.benefits[benefit])}
              </span>
            </span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function OptionsRow({
  compiler,
  line,
  check,
  miktex,
  onShow,
  onType,
  onCommit,
}: Readonly<{
  compiler: CompilerId;
  line: string;
  check: CheckedCompilerOptions | undefined;
  miktex: boolean;
  onShow: (compiler: CompilerId) => void;
  onType: (compiler: CompilerId, line: string) => void;
  onCommit: (compiler: CompilerId, line: string) => unknown;
}>) {
  const { t } = useTranslation(["settings"]);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const name = COMPILER_NAMES[compiler];
  const change = (next: string) => {
    onType(compiler, next);
    onCommit(compiler, next);
  };
  return (
    <div data-testid={`compiler-options-${compiler}`} className="space-y-1.5">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="w-20 shrink-0 text-sm">
          {name}
        </label>
        <Input
          {...LITERAL_INPUT}
          ref={input}
          id={id}
          dir="ltr"
          value={line}
          autoComplete="off"
          placeholder={t(($) => $.settings.engine.compiling.options.none)}
          aria-label={t(($) => $.settings.engine.compiling.options.inputLabel, { compiler: name })}
          aria-describedby={check && line ? `${id}-notes` : undefined}
          aria-invalid={check?.problem ? true : undefined}
          className="min-w-0 flex-1 font-mono text-xs"
          onFocus={() => onShow(compiler)}
          onChange={(event) => onType(compiler, event.target.value)}
          onBlur={(event) => onCommit(compiler, event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) onCommit(compiler, event.currentTarget.value);
          }}
        />
        <OptionsMenu compiler={compiler} line={line} miktex={miktex} onOpen={() => onShow(compiler)} onChange={change} />
        <TooltipIconButton
          className={cn("size-9", !line && "invisible")}
          tone="muted"
          side="top"
          label={t(($) => $.settings.engine.compiling.options.reset, { compiler: name })}
          data-testid={`compiler-options-reset-${compiler}`}
          onClick={() => {
            change("");
            input.current?.focus();
          }}
        >
          <RotateCcw aria-hidden />
        </TooltipIconButton>
      </div>
      {check && line ? (
        <div id={`${id}-notes`} className="pl-22">
          <CompilerOptionNotes compiler={compiler} check={check} />
        </div>
      ) : null}
    </div>
  );
}

function CommandPreview({ compiler, check }: Readonly<{ compiler: CompilerId; check: CheckedCompilerOptions }>) {
  const { t } = useTranslation(["settings"]);
  const about = t(($) => $.settings.engine.compiling.options.command, { compiler: COMPILER_NAMES[compiler] });
  const command = check.command.map((word) => word.text).join(" ");
  return (
    <div data-testid="compiler-options-command" className="space-y-1.5">
      <div className="flex items-center gap-1">
        <span className="text-xs font-medium">{about}</span>
        <InfoHint label={about}>{t(($) => $.settings.engine.compiling.options.commandHelp)}</InfoHint>
      </div>
      <CodeBlock
        // WebKit repaints only the width of the old text when the last line grows, so each command gets a new block.
        key={command}
        dir="ltr"
        code={command}
        preClassName="whitespace-pre-wrap break-words rounded-md px-3 py-2"
      >
        {check.command.map(({ text, yours }, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the words of one command have no other identity
          <Fragment key={index}>
            {index > 0 ? " " : null}
            {yours ? (
              <mark className="inline-block max-w-full rounded-sm bg-primary/20 text-foreground">{text}</mark>
            ) : (
              <span className="inline-block max-w-full">{text}</span>
            )}
          </Fragment>
        ))}
      </CodeBlock>
    </div>
  );
}

export function CompilerOptionsSettings({ reveal = 0 }: Readonly<{ reveal?: number }>) {
  const { t } = useTranslation(["settings"]);
  const { saved, lines, failed, type, commit, reset } = useOptionLines();
  const distribution = useActiveDistribution();
  const phitex = useEngineStore((state) => Boolean(state.info?.phitex_enabled && state.info.phitex));
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<CompilerId | null>(null);
  const section = useRef<HTMLDivElement>(null);
  const checks = useChecks(lines, distribution?.bin_dir, open);

  useEffect(() => {
    if (reveal === 0) return;
    setOpen(true);
    window.requestAnimationFrame(() => section.current?.scrollIntoView({ block: "start" }));
  }, [reveal]);

  const miktex = distribution?.kind === "miktex";
  const changed = COMPILER_IDS.filter((compiler) => saved[compiler]);
  const shown = chosen ?? changed[0] ?? (distribution ? "pdflatex" : "tectonic");
  const command = checks[shown];
  const row = (compiler: CompilerId) => (
    <OptionsRow
      key={compiler}
      compiler={compiler}
      line={lines[compiler] ?? ""}
      check={checks[compiler]}
      miktex={miktex}
      onShow={setChosen}
      onType={type}
      onCommit={commit}
    />
  );
  return (
    <div ref={section}>
      <CollapsibleSection
        id="settings-compiler-options"
        title={t(($) => $.settings.engine.compiling.options.title)}
        description={t(($) => $.settings.engine.compiling.options.description)}
        open={open}
        onOpenChange={setOpen}
        trailing={
          changed.length > 0 ? (
            <Badge variant="primaryGhost" size="sm" className="max-w-56 truncate" data-testid="compiler-options-changed">
              {formatList(changed.map((compiler) => COMPILER_NAMES[compiler]))}
            </Badge>
          ) : null
        }
      >
        {row("tectonic")}
        <div className="flex items-center gap-1 border-t pt-3">
          <span className="text-xs text-muted-foreground">
            {distribution
              ? t(($) => $.settings.engine.compiling.options.systemTex, { distribution: distribution.label })
              : t(($) => $.settings.engine.compiling.options.noSystemTex)}
          </span>
          <InfoHint label={COMPILER_NAMES.latexmk}>
            {t(($) => $.settings.engine.compiling.options.systemTexHelp)}
          </InfoHint>
        </div>
        {SYSTEM_COMPILERS.map(row)}
        {failed ? <InlineAlert>{t(($) => $.settings.engine.compiling.options.saveFailed)}</InlineAlert> : null}
        {command ? <CommandPreview compiler={shown} check={command} /> : null}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <InfoNote>{t(($) => $.settings.engine.compiling.options.oneProject)}</InfoNote>
            {phitex ? <InfoNote>{t(($) => $.settings.engine.compiling.options.phitex)}</InfoNote> : null}
          </div>
          {changed.length > 1 ? (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="shrink-0"
              data-testid="compiler-options-clear"
              onClick={reset}
            >
              <RotateCcw aria-hidden />
              {t(($) => $.settings.engine.compiling.options.resetAll)}
            </Button>
          ) : null}
        </div>
      </CollapsibleSection>
    </div>
  );
}
