import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsGroup } from "@/components/settings/AppearanceControls";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Spinner } from "@/components/ui/spinner";
import { formatNameList, formatNumber } from "@/lib/intl";
import { logError } from "@/lib/log";
import { pdfSyncApplyToProjects, pdfSyncProjects, type PdfSyncProjects } from "@/lib/tauri";
import { useSettingsStore } from "@/store/settings";

type Problem = { kind: "load" | "save" } | { kind: "projects"; names: string[] };

export function PdfSyncSettings() {
  const { t } = useTranslation(["settings"]);
  const byDefault = useSettingsStore((state) => state.pdfSyncByDefault);
  const setByDefault = useSettingsStore((state) => state.setPdfSyncByDefault);
  return (
    <SettingsGroup title={t(($) => $.settings.appearance.preview.sync.title)}>
      <SettingsToggleRow
        testId="settings-pdf-sync-default"
        label={t(($) => $.settings.appearance.preview.sync.byDefault.label)}
        description={t(($) => $.settings.appearance.preview.sync.byDefault.description)}
        checked={byDefault}
        onChange={setByDefault}
      />
      <ExistingProjects enable={byDefault} />
    </SettingsGroup>
  );
}

function ExistingProjects({ enable }: Readonly<{ enable: boolean }>) {
  const { t } = useTranslation(["common", "settings"]);
  const [projects, setProjects] = useState<PdfSyncProjects | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [applying, setApplying] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);

  const load = useCallback(() => {
    setProblem(null);
    pdfSyncProjects()
      .then((next) => {
        if (mounted.current) setProjects(next);
      })
      .catch((error: unknown) => {
        void logError("read which projects sync their PDF", error);
        if (mounted.current) setProblem({ kind: "load" });
      });
  }, []);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  // The button goes away once every project agrees, so focus moves to the row.
  useEffect(() => {
    if (applying) row.current?.focus({ preventScroll: true });
  }, [applying]);

  const apply = () => {
    setConfirming(false);
    setApplying(true);
    setProblem(null);
    pdfSyncApplyToProjects(enable)
      .then(({ failed, ...next }) => {
        if (!mounted.current) return;
        setProjects(next);
        if (failed.length > 0) setProblem({ kind: "projects", names: failed });
      })
      .catch((error: unknown) => {
        void logError("change PDF sync in every project", error);
        if (mounted.current) setProblem({ kind: "save" });
      })
      .finally(() => {
        if (mounted.current) setApplying(false);
      });
  };

  const summary = () => {
    if (!projects) return problem ? null : t(($) => $.settings.appearance.preview.sync.existing.checking);
    const { enabled, total } = projects;
    if (total === 0) return t(($) => $.settings.appearance.preview.sync.existing.none);
    if (enabled === total) return t(($) => $.settings.appearance.preview.sync.existing.allOn);
    if (enabled === 0) return t(($) => $.settings.appearance.preview.sync.existing.allOff);
    return t(($) => $.settings.appearance.preview.sync.existing.some, {
      enabled: formatNumber(enabled),
      total: formatNumber(total),
    });
  };

  const problemText = () => {
    if (problem?.kind === "load") return t(($) => $.settings.appearance.preview.sync.existing.loadFailed);
    if (problem?.kind === "save") return t(($) => $.settings.appearance.preview.sync.existing.saveFailed);
    if (problem?.kind !== "projects") return null;
    const names = formatNameList(problem.names, (shown, rest) =>
      t(($) => $.settings.appearance.preview.sync.existing.more, { names: shown, number: formatNumber(rest) }),
    );
    return t(($) => $.settings.appearance.preview.sync.existing.failed, { names });
  };

  const control = () => {
    if (problem?.kind === "load") {
      return (
        <Button variant="outline" size="sm" className="shrink-0" onClick={load}>
          {t(($) => $.common.actions.retry)}
        </Button>
      );
    }
    if (!projects || projects.enabled === (enable ? projects.total : 0)) return null;
    return (
      <Button
        variant="outline"
        size="sm"
        className="shrink-0"
        data-testid="settings-pdf-sync-apply"
        disabled={applying}
        onClick={() => setConfirming(true)}
      >
        {applying ? <Spinner /> : null}
        {enable
          ? t(($) => $.settings.appearance.preview.sync.existing.turnOn)
          : t(($) => $.settings.appearance.preview.sync.existing.turnOff)}
      </Button>
    );
  };

  const failure = problemText();
  return (
    <div ref={row} tabIndex={-1} className="space-y-2">
      <SettingsRow
        testId="settings-pdf-sync-existing"
        label={t(($) => $.settings.appearance.preview.sync.existing.label)}
        description={<output aria-busy={applying || (!projects && !problem)}>{summary()}</output>}
        control={control()}
      />
      {failure ? <InlineAlert>{failure}</InlineAlert> : null}
      <ConfirmationDialog
        open={confirming}
        title={
          enable
            ? t(($) => $.settings.appearance.preview.sync.confirmOn.title)
            : t(($) => $.settings.appearance.preview.sync.confirmOff.title)
        }
        description={
          enable
            ? t(($) => $.settings.appearance.preview.sync.confirmOn.description)
            : t(($) => $.settings.appearance.preview.sync.confirmOff.description)
        }
        confirmLabel={
          enable
            ? t(($) => $.settings.appearance.preview.sync.existing.turnOn)
            : t(($) => $.settings.appearance.preview.sync.existing.turnOff)
        }
        onConfirm={apply}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
