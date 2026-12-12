import { present } from "@/features/presentation/launch";
import { loadNamespace } from "@/i18n";
import type { sourcePreviewKind } from "@/lib/wysiwyg-mode";
import { lazy } from "@/lib/preloadable";
import { SheetFilePreview } from "./file-views";

const HtmlFilePreview = lazy(() => import("./HtmlFilePreview").then((module) => ({ default: module.HtmlFilePreview })));
const BibReferenceList = lazy(() => import("./BibReferenceList").then((module) => ({ default: module.BibReferenceList })));
const DeckView = lazy(() =>
  Promise.all([loadNamespace("notes"), import("./deck/DeckView")]).then(([, module]) => ({
    default: module.DeckView,
  })),
);

export default function SourcePreview({
  kind,
  projectId,
  path,
  onReveal,
}: Readonly<{
  kind: ReturnType<typeof sourcePreviewKind>;
  projectId: string;
  path: string;
  onReveal: (from: number) => void;
}>) {
  if (kind === "html") return <HtmlFilePreview projectId={projectId} path={path} />;
  if (kind === "bib") return <BibReferenceList path={path} onReveal={onReveal} />;
  if (kind === "deck") {
    return (
      <DeckView
        key={path}
        projectId={projectId}
        path={path}
        onPresent={(mode, page) =>
          void present({
            projectId,
            mode,
            page: page + 1,
            mainDoc: null,
            typst: false,
            source: { kind: "deck", path },
          })
        }
      />
    );
  }
  return <SheetFilePreview projectId={projectId} path={path} />;
}
