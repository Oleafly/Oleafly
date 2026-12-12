import type { TFunction } from "i18next";
import type { KeyboardEvent } from "react";
import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { MicOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { formatDictationTime, modelMegabytes, openMicrophonePrivacySettings } from "@/lib/dictation";
import { formatNumber } from "@/lib/intl";
import { logError } from "@/lib/log";
import { isMac, isWindows } from "@/lib/utils";
import { useDictationStore } from "@/store/dictation";
import { type DictationMeter, type DictationPhase, type DictationProblem, METER_BARS } from "./use-dictation";

const BAR_IDS = Array.from({ length: METER_BARS }, (_, position) => `level-${position}`);

function Levels({ meter }: Readonly<{ meter: DictationMeter }>) {
  const { levels, elapsedMs } = useSyncExternalStore(meter.subscribe, meter.snapshot);
  return (
    <>
      <span aria-hidden className="flex h-5 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden">
        {BAR_IDS.map((id, position) => (
          <span
            key={id}
            className="w-0.5 shrink-0 rounded-full bg-primary"
            style={{ height: `${Math.max(10, Math.round(levels[position] * 100))}%` }}
          />
        ))}
      </span>
      <span data-testid="dictation-elapsed" className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {formatDictationTime(elapsedMs)}
      </span>
    </>
  );
}

const LIVE_CHARS = 240;

function LiveWords({ meter }: Readonly<{ meter: DictationMeter }>) {
  const { text } = useSyncExternalStore(meter.subscribe, meter.snapshot);
  if (!text) return null;
  const shown = text.length > LIVE_CHARS ? `…${text.slice(-LIVE_CHARS).trimStart()}` : text;
  return (
    <p data-testid="dictation-live" aria-live="polite" className="line-clamp-3 text-sm text-foreground/70">
      {shown}
    </p>
  );
}

function Progress({ meter, phase }: Readonly<{ meter: DictationMeter; phase: DictationPhase }>) {
  const { t } = useTranslation(["common", "ai"]);
  const { chunk, chunks } = useSyncExternalStore(meter.subscribe, meter.snapshot);
  const text =
    phase === "starting"
      ? t(($) => $.ai.composer.dictation.starting)
      : chunks > 1
        ? t(($) => $.ai.composer.dictation.transcribingPart, { chunk: chunk + 1, chunks })
        : t(($) => $.ai.composer.dictation.transcribing);
  return (
    <output className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
      <Spinner size="xs" />
      <span className="truncate">{text}</span>
    </output>
  );
}

export function DictationBar({
  phase,
  meter,
  onCancel,
  onInsert,
  onKeyDown,
}: Readonly<{
  phase: DictationPhase;
  meter: DictationMeter;
  onCancel: () => void;
  onInsert: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}>) {
  const { t } = useTranslation(["common", "ai", "settings"]);
  const recording = phase === "recording";
  const enterInserts = useDictationStore((state) => state.enter === "insert");
  return (
    <fieldset
      aria-label={t(($) => $.ai.composer.dictation.bar)}
      data-testid="ai-composer-dictation"
      data-phase={phase}
      onKeyDown={onKeyDown}
      className="flex min-w-0 flex-col gap-1.5 pb-3.75 pl-4 pr-3.75"
    >
      <LiveWords meter={meter} />
      <div className="flex min-h-8 min-w-0 flex-nowrap items-center gap-3">
        {recording ? <Levels meter={meter} /> : <Progress meter={meter} phase={phase} />}
        <div className="flex shrink-0 items-center gap-2">
          <Tooltip label={t(($) => $.common.actions.cancel)} keys="Escape" side="top">
            <Button variant="ghost" size="compact" aria-keyshortcuts="Escape" onClick={onCancel} data-testid="dictation-cancel">
              {t(($) => $.common.actions.cancel)}
            </Button>
          </Tooltip>
          {phase !== "transcribing" && (
            <Tooltip label={t(($) => $.settings.ai.dictation.enter.insert)} keys={enterInserts ? "Enter" : undefined} side="top">
              <Button
                size="compact"
                aria-keyshortcuts={enterInserts ? "Enter" : undefined}
                disabled={!recording}
                onClick={onInsert}
                data-testid="dictation-insert"
              >
                {t(($) => $.ai.composer.stop)}
              </Button>
            </Tooltip>
          )}
        </div>
      </div>
    </fieldset>
  );
}

type ComposerT = TFunction<["common", "ai"]>;

function deniedText(t: ComposerT): string {
  if (isMac) return t(($) => $.ai.composer.dictation.deniedMac);
  if (isWindows) return t(($) => $.ai.composer.dictation.deniedWindows);
  return t(($) => $.ai.composer.dictation.deniedLinux);
}

function openPrivacySettings() {
  openMicrophonePrivacySettings().catch((error: unknown) => void logError("open the microphone privacy settings", error));
}

function ModelDownload({
  problem,
  onDone,
}: Readonly<{ problem: Extract<DictationProblem, { code: "modelMissing" }>; onDone: () => void }>) {
  const { t } = useTranslation(["common", "ai"]);
  const progress = useDictationStore((state) => state.progress[problem.model]);
  const failure = useDictationStore((state) => state.failures[problem.model]);
  const download = useDictationStore((state) => state.download);
  const size = t(($) => $.ai.composer.dictation.size, { value: formatNumber(modelMegabytes(problem.bytes)) });
  return (
    <>
      {failure && (
        <InlineAlert className="basis-full">
          {t(($) => $.ai.composer.dictation.downloadFailed, { message: failure })}
        </InlineAlert>
      )}
      <Button
        size="compact"
        variant="outline"
        disabled={progress !== undefined}
        onClick={() =>
          void download(problem.model).then((done) => {
            if (done) onDone();
          })
        }
        data-testid="dictation-download"
      >
        {progress === undefined
          ? t(($) => $.ai.composer.dictation.download, { size })
          : t(($) => $.ai.composer.dictation.downloading, {
              progress: formatNumber(progress, { style: "percent", maximumFractionDigits: 0 }),
            })}
      </Button>
    </>
  );
}

function noticeText(problem: DictationProblem, t: ComposerT): string {
  switch (problem.code) {
    case "microphoneDenied":
      return deniedText(t);
    case "noMicrophone":
      return t(($) => $.ai.composer.dictation.noMicrophone);
    case "noSpeech":
      return t(($) => $.ai.composer.dictation.noSpeech);
    case "modelMissing":
      return t(($) => $.ai.composer.dictation.modelMissing);
    default:
      return t(($) => $.ai.composer.dictation.failed, { message: problem.message });
  }
}

export function DictationNotice({
  problem,
  privacySettings,
  onDismiss,
}: Readonly<{ problem: DictationProblem; privacySettings: boolean; onDismiss: () => void }>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <div data-testid="ai-composer-dictation-notice" className="mx-3 mb-2 flex flex-wrap items-center gap-2">
      <InlineAlert icon={MicOff} className="min-w-0 flex-1">
        {noticeText(problem, t)}
      </InlineAlert>
      {problem.code === "microphoneDenied" && privacySettings && (
        <Button size="compact" variant="outline" onClick={openPrivacySettings} data-testid="dictation-privacy">
          {t(($) => $.ai.composer.dictation.openPrivacy)}
        </Button>
      )}
      {problem.code === "modelMissing" && <ModelDownload problem={problem} onDone={onDismiss} />}
      <TooltipIconButton
        label={t(($) => $.common.actions.close)}
        side="top"
        tone="muted"
        onClick={onDismiss}
        className="size-6"
        data-testid="dictation-dismiss"
      >
        <X />
      </TooltipIconButton>
    </div>
  );
}
