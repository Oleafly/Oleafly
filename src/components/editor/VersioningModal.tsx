import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { History, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { ModalShell } from "@/components/ui/modal-shell";
import { type CheckpointSource, CheckpointsPanel } from "@/components/editor/CheckpointsPanel";
import { useSettingsStore } from "@/store/settings";

export function VersioningModal({ source, title }: Readonly<{ source?: CheckpointSource; title?: string }>) {
  const { t } = useTranslation(["common", "editor"]);
  const versioningOpen = useSettingsStore((state) => state.versioningOpen);
  const closeVersioning = useSettingsStore((state) => state.closeVersioning);
  const [checkpointsBusy, setCheckpointsBusy] = useState(false);
  const [actionSlot, setActionSlot] = useState<HTMLSpanElement | null>(null);
  const open = source ? true : versioningOpen;
  const closeSource = source?.close;
  const close = useCallback(() => {
    if (!checkpointsBusy) (closeSource ?? closeVersioning)();
  }, [checkpointsBusy, closeSource, closeVersioning]);

  if (!open) return null;
  const heading = title ?? t(($) => $.editor.versioning.title);

  return (
    <ModalShell
      open
      portal={source !== undefined}
      onClose={close}
      closeLabel={t(($) => $.editor.versioning.dismiss)}
      width="2xl"
      labelledBy="versioning-title"
      className="flex h-[min(42rem,88vh)] flex-col overflow-hidden"
    >
      <header className="flex shrink-0 items-center gap-3 px-4 py-4">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
        >
          <History className="size-4" />
        </span>
        <h2 id="versioning-title" className="min-w-0 truncate text-base font-semibold">
          {heading}
        </h2>
        <InfoHint label={t(($) => $.common.labels.about, { title: heading })}>
          {source?.summary ?? t(($) => $.editor.checkpoints.panel.summary)}
        </InfoHint>
        <span ref={setActionSlot} className="ml-auto flex shrink-0 items-center" />
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={t(($) => $.editor.versioning.close)}
          disabled={checkpointsBusy}
          onClick={close}
        >
          <X className="size-4" />
        </Button>
      </header>

      <div
        data-testid="versioning-panel-checkpoints"
        className="flex min-h-0 flex-1 flex-col"
      >
        <CheckpointsPanel onBusyChange={setCheckpointsBusy} source={source} actionSlot={actionSlot} />
      </div>
    </ModalShell>
  );
}
