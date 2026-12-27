import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { Button } from "@/components/ui/button";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCopyStatus } from "@/components/ui/use-copy-status";
import { logError } from "@/lib/log";
import { pdfViewers, type PdfViewers, VIEWER_NAMES } from "@/lib/pdf-viewer";
import { type PdfViewerKind, useSettingsStore } from "@/store/settings";

const SETS_ITSELF_UP: ReadonlySet<PdfViewerKind> = new Set(["none", "system", "sumatra", "zathura"]);

function ReturnCommand({ command }: Readonly<{ command: string }>) {
  const { t } = useTranslation(["common", "shell"]);
  const { copied, copy } = useCopyStatus();
  return (
    <SettingsRow
      testId="settings-row-pdf-viewer-return"
      label={t(($) => $.shell.pdfViewer.back)}
      description={t(($) => $.shell.pdfViewer.backHelp)}
      details={
        <div className="mt-2 flex items-center gap-2">
          <code className="min-w-0 flex-1 select-text break-all rounded-md border bg-background px-2 py-1.5 text-xs">
            {command}
          </code>
          <Button type="button" variant="outline" size="sm" onClick={() => void copy(command)}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? t(($) => $.common.actions.copied) : t(($) => $.common.actions.copy)}
          </Button>
        </div>
      }
    />
  );
}

export function PdfViewerSettings() {
  const { t } = useTranslation(["shell"]);
  const viewer = useSettingsStore((state) => state.pdfViewer);
  const setViewer = useSettingsStore((state) => state.setPdfViewer);
  const command = useSettingsStore((state) => state.pdfViewerCommand);
  const setCommand = useSettingsStore((state) => state.setPdfViewerCommand);
  const goToPdf = useSettingsStore((state) => state.pdfViewerForGoToPdf);
  const setGoToPdf = useSettingsStore((state) => state.setPdfViewerForGoToPdf);
  const [known, setKnown] = useState<PdfViewers | null>(null);
  useEffect(() => {
    let live = true;
    pdfViewers().then(
      (found) => {
        if (live) setKnown(found);
      },
      (error: unknown) => void logError("list PDF viewers", error),
    );
    return () => {
      live = false;
    };
  }, []);
  const choices = known?.viewers ?? [];
  const shown = choices.some((choice) => choice.kind === viewer) || viewer === "none" || viewer === "system" || viewer === "custom";
  const missing = choices.some((choice) => choice.kind === viewer && !choice.installed);
  const labelOf = (kind: PdfViewerKind) => {
    if (kind === "none") return t(($) => $.shell.pdfViewer.none);
    if (kind === "system") return t(($) => $.shell.pdfViewer.system);
    if (kind === "custom") return t(($) => $.shell.pdfViewer.custom);
    return VIEWER_NAMES[kind] ?? kind;
  };
  const kinds: PdfViewerKind[] = ["none", ...choices.map((choice) => choice.kind), ...(shown ? [] : [viewer]), "system", "custom"];
  return (
    <>
      <SettingsRow
        testId="settings-row-pdf-viewer"
        label={t(($) => $.shell.pdfViewer.label)}
        description={t(($) => $.shell.pdfViewer.description)}
        control={
          <Select value={viewer} onValueChange={(next) => setViewer(next as PdfViewerKind)}>
            <SelectTrigger aria-label={t(($) => $.shell.pdfViewer.label)} className="w-[200px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {kinds.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {labelOf(kind)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        details={
          <>
            {missing ? (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {t(($) => $.shell.pdfViewer.notInstalled, { viewer: labelOf(viewer) })}
              </p>
            ) : null}
            {viewer === "system" ? (
              <p className="mt-2 text-xs text-muted-foreground">{t(($) => $.shell.pdfViewer.systemHelp)}</p>
            ) : null}
            {viewer === "custom" ? (
              <div className="mt-2 space-y-1.5">
                <Input
                  {...LITERAL_INPUT}
                  value={command}
                  onChange={(event) => setCommand(event.target.value)}
                  aria-label={t(($) => $.shell.pdfViewer.command)}
                  placeholder={'sioyek --forward-search-file "%TEX%" --forward-search-line %LINE% "%PDF%"'}
                  maxLength={2000}
                  className="font-mono text-xs"
                />
                <p className="text-xs text-muted-foreground">{t(($) => $.shell.pdfViewer.commandHelp)}</p>
              </div>
            ) : null}
          </>
        }
      />
      {viewer !== "none" && viewer !== "system" ? (
        <SettingsToggleRow
          testId="settings-row-pdf-viewer-go"
          label={t(($) => $.shell.pdfViewer.goToPdf)}
          description={t(($) => $.shell.pdfViewer.goToPdfHelp)}
          checked={goToPdf}
          onChange={setGoToPdf}
        />
      ) : null}
      {known && !SETS_ITSELF_UP.has(viewer) ? <ReturnCommand command={known.return_command} /> : null}
    </>
  );
}
