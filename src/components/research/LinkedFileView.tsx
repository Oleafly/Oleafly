import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Lock } from "lucide-react";
import { languageForPath } from "@oleafly/editor";
import { ReadOnlyLatex } from "@/components/editor/cm/ReadOnlyLatex";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/empty";
import { readResearchRootFile, type ResearchRootFileContent } from "@/lib/research-workspace";
import type { LinkedTab } from "@/store/linked-tabs";
import { joinPath } from "./LinkedFoldersSection";
import { useLinkedRootsStore } from "./linked-roots-store";

type Loaded = { readonly id: string } & ({ readonly content: ResearchRootFileContent } | { readonly error: string });

function LinkedFileBody({ tab, loaded }: Readonly<{ tab: LinkedTab; loaded: Loaded | null }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  if (loaded?.id !== tab.id) return <LoadingState label={t(($) => $.common.state.loading)} />;
  if ("error" in loaded) {
    return (
      <p role="alert" className="p-4 text-sm text-destructive">
        {loaded.error}
      </p>
    );
  }
  if (loaded.content.isBinary) {
    return <p className="p-4 text-sm text-muted-foreground">{t(($) => $.researchTools.linked.binary)}</p>;
  }
  return (
    <>
      <ReadOnlyLatex
        key={tab.id}
        source={loaded.content.content}
        gutter
        language={languageForPath(tab.relativePath) ?? []}
        testId="linked-file-source"
        className="min-h-0 flex-1 select-text overflow-auto [&_.cm-editor]:h-full"
      />
      {loaded.content.truncated ? (
        <p className="shrink-0 border-t px-3 py-1.5 text-xs text-muted-foreground">
          {t(($) => $.researchTools.linked.previewTruncated)}
        </p>
      ) : null}
    </>
  );
}

export function LinkedFileView({ tab }: Readonly<{ tab: LinkedTab }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  const root = useLinkedRootsStore((state) => state.roots.find((entry) => entry.id === tab.rootId));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    setCopied(false);
    readResearchRootFile(tab.projectId, tab.rootId, tab.relativePath)
      .then((content) => {
        if (live) setLoaded({ id: tab.id, content });
      })
      .catch((error: unknown) => {
        if (live) setLoaded({ id: tab.id, error: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      live = false;
    };
  }, [tab.id, tab.projectId, tab.rootId, tab.relativePath]);

  const copyPath = () => {
    if (!root) return;
    void navigator.clipboard
      ?.writeText(joinPath(root.canonicalPath, tab.relativePath))
      .then(() => setCopied(true))
      .catch(() => {});
  };

  return (
    <div data-testid="linked-file-view" className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-7 shrink-0 items-center gap-1.5 border-b px-3 text-xs text-muted-foreground">
        <Lock aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">
          {t(($) => $.researchTools.linked.previewDescription, { label: root?.label ?? "" })}
        </span>
        {root ? (
          <Button variant="ghost" size="xs" className="ml-auto shrink-0" onClick={copyPath}>
            {copied ? t(($) => $.researchTools.linked.pathCopied) : t(($) => $.researchTools.linked.copyPath)}
          </Button>
        ) : null}
      </div>
      <LinkedFileBody tab={tab} loaded={loaded} />
    </div>
  );
}
