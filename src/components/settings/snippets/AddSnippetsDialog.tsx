import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Upload } from "lucide-react";
import type { ParsedSnippetFile, SnippetProblem } from "@oleafly/snippets";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FileDropZone } from "@/components/ui/file-drop-zone";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { setSnippetCollectionEnabled } from "@/features/snippets/fast-math";
import { collectionName } from "@/features/snippets/records";
import { useSnippetStore } from "@/features/snippets/store";
import { describeError } from "@/lib/app-error";
import { i18n } from "@/i18n";

type Outcome =
  | { kind: "imported"; collection: string; count: number; problems: SnippetProblem[] }
  | { kind: "nothing"; file: string; problems: SnippetProblem[] }
  | { kind: "error"; message: string };

const PACK_DESCRIPTIONS: Readonly<Record<string, () => string>> = {
  "fast-math-latex": () => i18n.t(($) => $.settings.snippets.addDialog.packs.fastMathLatex),
  "fast-math-typst": () => i18n.t(($) => $.settings.snippets.addDialog.packs.fastMathTypst),
  "paper-structure": () => i18n.t(($) => $.settings.snippets.addDialog.packs.paperStructure),
  "wrap-text": () => i18n.t(($) => $.settings.snippets.addDialog.packs.wrapText),
};

function PackCard({ file, enabled, onError }: Readonly<{ file: ParsedSnippetFile; enabled: boolean; onError: (message: string | null) => void }>) {
  const { t } = useTranslation(["settings"]);
  const files = useSnippetStore((store) => store.files);
  const name = collectionName(file.collection, files);
  const header = file.header;
  return (
    <div className="space-y-1.5 rounded-lg border p-3" data-testid={`snippet-pack-${file.collection}`}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
        <Badge variant="primaryGhost" size="sm">
          {t(($) => $.settings.snippets.addDialog.count, { count: file.records.length })}
        </Badge>
        <Switch
          checked={enabled}
          aria-label={t(($) => $.settings.snippets.addDialog.useOn, { name })}
          onCheckedChange={(on) => {
            onError(null);
            setSnippetCollectionEnabled(file.collection, on).catch((error: unknown) => onError(describeError(error)));
          }}
        />
      </div>
      {PACK_DESCRIPTIONS[file.collection] ? <p className="text-xs text-muted-foreground">{PACK_DESCRIPTIONS[file.collection]()}</p> : null}
      {header?.source || header?.licence ? (
        <p className="text-[0.6875rem] text-muted-foreground">
          {[
            header.source ? t(($) => $.settings.snippets.addDialog.source, { source: header.source }) : null,
            header.licence ? t(($) => $.settings.snippets.addDialog.licence, { licence: header.licence }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

function ImportOutcome({ outcome }: Readonly<{ outcome: Outcome }>) {
  const { t } = useTranslation(["settings"]);
  if (outcome.kind === "error") return <InlineAlert>{outcome.message}</InlineAlert>;
  const left = outcome.problems.filter((problem) => problem.severity === "error");
  return (
    <div className="space-y-1.5 text-xs" data-testid="snippet-import-outcome">
      <p className={outcome.kind === "nothing" ? "text-destructive" : undefined}>
        {outcome.kind === "imported"
          ? t(($) => $.settings.snippets.addDialog.imported, { count: outcome.count, collection: outcome.collection })
          : t(($) => $.settings.snippets.addDialog.nothing, { file: outcome.file })}
      </p>
      {left.length > 0 ? (
        <>
          <p className="text-muted-foreground">{t(($) => $.settings.snippets.addDialog.leftOut, { count: left.length })}</p>
          <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
            {left.map((problem) => (
              <li key={`${problem.line}:${problem.message}`}>{problem.message}</li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

export function AddSnippetsDialog({ open, onOpenChange }: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void }>) {
  const { t } = useTranslation(["settings"]);
  const packs = useSnippetStore((store) => store.packs);
  const disabled = useSnippetStore((store) => store.state.disabledCollections);
  const opened = useRef(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [packError, setPackError] = useState<string | null>(null);

  const importFile = async (file: File) => {
    const session = opened.current;
    const show = (next: Outcome) => {
      if (opened.current === session) setOutcome(next);
    };
    try {
      const parsed = await useSnippetStore.getState().importVsCodeFile(file.name, await file.text());
      const files = useSnippetStore.getState().files;
      show(
        parsed.records.length > 0
          ? { kind: "imported", collection: collectionName(parsed.collection, files), count: parsed.records.length, problems: parsed.problems }
          : { kind: "nothing", file: file.name, problems: parsed.problems },
      );
    } catch (error) {
      show({ kind: "error", message: describeError(error) });
    }
  };

  const change = (next: boolean) => {
    if (!next) {
      opened.current += 1;
      setOutcome(null);
      setPackError(null);
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(($) => $.settings.snippets.addDialog.title)}</DialogTitle>
          <DialogDescription>{t(($) => $.settings.snippets.addDialog.packNote)}</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="packs" className="space-y-3">
          <TabsList>
            <TabsTrigger value="packs">{t(($) => $.settings.snippets.addDialog.packsTab)}</TabsTrigger>
            <TabsTrigger value="import">{t(($) => $.settings.snippets.addDialog.importTab)}</TabsTrigger>
          </TabsList>
          <div className="grid [&>*]:[grid-area:1/1]">
            <TabsContent
              forceMount
              value="packs"
              className="max-h-[50vh] space-y-2 overflow-auto data-[state=inactive]:invisible"
            >
              {(packs?.files ?? []).map((file) => (
                <PackCard key={file.collection} file={file} enabled={!disabled.includes(file.collection)} onError={setPackError} />
              ))}
              {packError ? <InlineAlert>{packError}</InlineAlert> : null}
            </TabsContent>
            <TabsContent forceMount value="import" className="flex flex-col gap-3 data-[state=inactive]:invisible">
              <p className="text-sm text-muted-foreground">
                {t(($) => $.settings.snippets.addDialog.importIntro)} {t(($) => $.settings.snippets.addDialog.importKeys)}
              </p>
              <FileDropZone
                accept=".json,.code-snippets,application/json"
                icon={<Upload />}
                title={t(($) => $.settings.snippets.addDialog.dropHere)}
                hint={t(($) => $.settings.snippets.addDialog.dropHint)}
                inputLabel={t(($) => $.settings.snippets.addDialog.fileLabel)}
                onFile={(file) => {
                  if (file) void importFile(file);
                }}
                className="min-h-40 flex-1"
              />
              {outcome ? <ImportOutcome outcome={outcome} /> : null}
            </TabsContent>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
