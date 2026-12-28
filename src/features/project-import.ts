import { ensurePandoc } from "@/features/pandoc";
import { countUse, trackEvent } from "@/lib/app-usage";
import {
  forgeImportRepo,
  gitCloneProject,
  importArxivEprint,
  importDocument,
  listArchiveProjects,
  type ArchiveContents,
  type ForgeRepo,
  type ImportTarget,
} from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { toast } from "@/lib/toast";
import { i18n } from "@/i18n";
import { importRoutes, type SourceFormat } from "@oleafly/conversion-registry";

const CONVERSION_NOTICE_KEY = "import-conversion";

const CONVERSION_FORMATS: Record<ImportTarget, string> = {
  latex: "LaTeX",
  markdown: "Markdown",
  typst: "Typst",
};

export const IMPORT_FILE_SOURCES = [
  { kind: "project", extensions: ["zip"] },
  { kind: "word", extensions: ["docx"] },
  { kind: "markdown", extensions: ["md", "markdown"] },
  { kind: "html", extensions: ["html", "htm"] },
  { kind: "typst", extensions: ["typ"] },
] as const;

export function importPickerOptions(kind: ProjectImportFileKind) {
  const source = IMPORT_FILE_SOURCES.find((item) => item.kind === kind);
  if (!source) throw new Error(i18n.t(($) => $.core.import.supportedDocumentTypes));
  const copy = {
    project: {
      filter: i18n.t(($) => $.library.import.picker.projectFilter),
      title: i18n.t(($) => $.library.import.picker.projectTitle),
    },
    word: {
      filter: i18n.t(($) => $.library.import.picker.wordFilter),
      title: i18n.t(($) => $.library.import.picker.wordTitle),
    },
    markdown: {
      filter: i18n.t(($) => $.library.import.picker.markdownFilter),
      title: i18n.t(($) => $.library.import.picker.markdownTitle),
    },
    html: {
      filter: i18n.t(($) => $.library.import.picker.htmlFilter),
      title: i18n.t(($) => $.library.import.picker.htmlTitle),
    },
    typst: {
      filter: i18n.t(($) => $.library.import.picker.typstFilter),
      title: i18n.t(($) => $.library.import.picker.typstTitle),
    },
  }[kind];
  return {
    multiple: false as const,
    filters: [{ name: copy.filter, extensions: [...source.extensions] }],
    title: copy.title,
  };
}

export type ProjectImportFileKind =
  | "project"
  | "word"
  | "markdown"
  | "html"
  | "typst";

export function importFileKind(path: string): ProjectImportFileKind | null {
  const normalized = path.toLowerCase();
  if (normalized.endsWith(".zip")) return "project";
  if (normalized.endsWith(".docx")) return "word";
  if (normalized.endsWith(".md") || normalized.endsWith(".markdown")) return "markdown";
  if (normalized.endsWith(".html") || normalized.endsWith(".htm")) return "html";
  if (normalized.endsWith(".typ")) return "typst";
  return null;
}

export function importTargetsForKind(
  kind: ProjectImportFileKind,
): { target: ImportTarget; label: string; recommended?: boolean }[] {
  if (kind === "project") return [];
  const source: SourceFormat = kind === "word" ? "docx" : kind;
  const labels = {
    latex: i18n.t(($) => $.library.import.targets.latex),
    markdown: i18n.t(($) => $.library.import.targets.markdown),
    typst: i18n.t(($) => $.library.import.targets.typst),
  };
  return importRoutes().filter((route) => route.source === source && route.pandoc)
    .flatMap((route) => {
      const target = route.target;
      return target === "latex" || target === "markdown" || target === "typst"
        ? [{ target, label: labels[target], recommended: target === "latex" }]
        : [];
    });
}

export interface ProjectArchive extends ArchiveContents {
  path: string;
}

export async function projectsInArchive(path: string): Promise<ProjectArchive | null> {
  if (importFileKind(path) !== "project") return null;
  const contents = await listArchiveProjects(path);
  return contents.arrangement || contents.projects.length > 1 ? { path, ...contents } : null;
}

export async function importSelectedFile(
  path: string,
  target?: ImportTarget,
): Promise<boolean> {
  const kind = importFileKind(path);
  if (!kind) throw new Error(i18n.t(($) => $.core.import.unsupportedFile));

  const files = useFilesStore.getState();
  if (kind === "project") {
    await files.importProject(path);
    countUse("doc.import.archive");
    trackEvent("doc.import", "doc", { ok: true, props: { source: "archive" } });
    return true;
  }

  const selectedTarget = target ?? "latex";
  if (!importTargetsForKind(kind).some((option) => option.target === selectedTarget)) {
    throw new Error(i18n.t(($) => $.core.import.chooseOfferedProjectType));
  }
  if (!(await ensurePandoc({ notify: true }))) return false;
  const projectId = await importDocument(path, selectedTarget);
  countUse(`doc.import.${kind}`);
  trackEvent("doc.import", "doc", { ok: true, props: { source: kind, target: selectedTarget } });
  await files.refreshProjects();
  await files.openProject(projectId);
  showConversionNotice(projectId, selectedTarget);
  return true;
}

export function showConversionNotice(projectId: string, target: ImportTarget): void {
  if (useFilesStore.getState().projectId !== projectId) return;
  toast.infoUnique(
    CONVERSION_NOTICE_KEY,
    i18n.t(($) => $.core.import.conversionNotice, { format: CONVERSION_FORMATS[target] }),
  );
}

export function normalizeArxivImportId(input: string): string {
  let id = input.trim().replace(/^arxiv:\s*/i, "");
  if (/^https?:\/\//i.test(id)) {
    try {
      const url = new URL(id);
      if (url.hostname !== "arxiv.org" && url.hostname !== "www.arxiv.org" && url.hostname !== "export.arxiv.org") throw new Error();
      id = url.pathname.replace(/^\/(?:abs|pdf|src|e-print)\//, "").replace(/\.pdf$/, "");
    } catch {
      throw new Error(i18n.t(($) => $.core.import.invalidArxivId));
    }
  }
  if (!/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v[1-9]\d*)?$/i.test(id)) {
    throw new Error(i18n.t(($) => $.core.import.invalidArxivId));
  }
  return id;
}

export async function importArxivPaper(arxivId: string): Promise<boolean> {
  const id = normalizeArxivImportId(arxivId);
  const projectId = await importArxivEprint(id);
  countUse("doc.import.arxiv");
  trackEvent("doc.import", "doc", { ok: true, props: { source: "arxiv" } });
  const files = useFilesStore.getState();
  await files.refreshProjects();
  await files.openProject(projectId);
  return true;
}

async function openImported(projectId: string): Promise<void> {
  const files = useFilesStore.getState();
  await files.refreshProjects();
  await files.openProject(projectId);
}

export async function importForgeRepository(
  base: string,
  repository: Pick<ForgeRepo, "fullName">,
): Promise<void> {
  await openImported(await forgeImportRepo(base, repository.fullName));
  countUse("doc.import.forge");
  trackEvent("doc.import", "doc", { ok: true, props: { source: "forge" } });
}

export async function cloneRepository(url: string): Promise<void> {
  await openImported(await gitCloneProject(url.trim()));
  countUse("doc.import.git");
  trackEvent("doc.import", "doc", { ok: true, props: { source: "git" } });
}
