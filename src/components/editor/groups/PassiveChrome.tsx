import { Suspense } from "react";
import { useTranslation } from "react-i18next";
import { formattingProfileForPath, pathUsesEngineSource } from "@/lib/document-engine";
import { lazy } from "@/lib/preloadable";
import { isMarkdownPath, sourcePreviewKind } from "@/lib/wysiwyg-mode";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { useFileMode, useVisualModeStore } from "@/store/visual-mode";
import { useZenStore } from "@/store/zen";
import { Breadcrumbs } from "../Breadcrumbs";
import { EditorToolbar, WysiwygModeSwitch } from "../EditorToolbar";
import { MarkdownToolbar } from "../MarkdownToolbar";
import { ReadOnlyFileNotice, useReadOnlyFileKind } from "../ReadOnlyFileNotices";
import { StatusLineSpacer } from "../status-line/StatusLineSpacer";
import { TypstToolbar } from "../TypstToolbar";

const BibViewBar = lazy(() => import("../BibViewBar"));

const STAYS = () => {};

type FileMode = ReturnType<typeof useFileMode>;

function PassiveMarkdownToolbar({ path, visual, mode }: Readonly<{ path: string; visual: boolean; mode: FileMode }>) {
  const engine = useFilesStore((s) => s.engine);
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  const splitLayout = useVisualModeStore((s) => s.markdownSplitLayout);
  const markdown = isMarkdownPath(path);
  return (
    <MarkdownToolbar
      wysiwyg={visual && markdown}
      onToggleWysiwyg={markdown ? STAYS : undefined}
      mode={markdown ? mode : undefined}
      splitLayout={splitLayout}
      onModeChange={markdown ? STAYS : undefined}
      showProjectInfo={engineLoaded && engine.capabilities.formatting_profile === "markdown" && pathUsesEngineSource(engine, path)}
    />
  );
}

function PassivePreviewRow({ path, visual, mode }: Readonly<{ path: string; visual: boolean; mode: FileMode }>) {
  const { t } = useTranslation(["editor"]);
  const splitLayout = useVisualModeStore((s) => s.markdownSplitLayout);
  const preview = sourcePreviewKind(path);
  if (!preview) return null;
  const bib = preview === "bib";
  return (
    <div
      className={cn(
        "min-h-9 shrink-0 items-center border-b px-2",
        bib ? "@container grid grid-cols-[auto_minmax(0,1fr)_auto] gap-2" : "flex",
      )}
    >
      <WysiwygModeSwitch
        wysiwyg={visual}
        onToggle={STAYS}
        secondLabel={bib ? t(($) => $.editor.bibList.library) : t(($) => $.editor.toolbar.preview)}
        mode={mode}
        splitLayout={splitLayout}
        onModeChange={STAYS}
        collapsible={bib}
      />
      {bib ? (
        <Suspense fallback={null}>
          <BibViewBar path={path} />
        </Suspense>
      ) : null}
    </div>
  );
}

export function PassiveChrome({ path }: Readonly<{ path: string }>) {
  const engine = useFilesStore((s) => s.engine);
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  const diagramMain = useFilesStore((s) => s.projectKind === "diagram" && s.mainDoc === path);
  const zen = useZenStore((s) => s.active);
  const mode = useFileMode(path);
  const readOnly = useReadOnlyFileKind(path);
  const profile = formattingProfileForPath(engine, engineLoaded, path);
  const visual = mode === "visual";
  const crumbs = !zen && !diagramMain && /\.(?:tex|latex|ltx|typ)$/iu.test(path);
  return (
    <>
      <div inert data-passive-chrome={path} className="flex shrink-0 flex-col">
        {profile === "latex" ? <EditorToolbar wysiwyg={visual} onToggleWysiwyg={STAYS} path={path} /> : null}
        {profile === "markdown" ? <PassiveMarkdownToolbar path={path} visual={visual} mode={mode} /> : null}
        {zen ? null : <PassivePreviewRow path={path} visual={visual} mode={mode} />}
        {profile === "typst" ? (
          <TypstToolbar wysiwyg={visual} onToggleWysiwyg={/\.typ$/iu.test(path) ? STAYS : undefined} />
        ) : null}
      </div>
      {readOnly ? <ReadOnlyFileNotice kind={readOnly} path={path} /> : null}
      {crumbs ? (
        <div inert className="shrink-0">
          <Breadcrumbs visual={visual} path={path} />
        </div>
      ) : null}
    </>
  );
}

export function PassiveStatusLine({ path }: Readonly<{ path: string }>) {
  const previewOnly = useFileMode(path) === "visual" && sourcePreviewKind(path) !== null;
  if (previewOnly) return null;
  return <StatusLineSpacer />;
}
