import type { ToolDefinition } from "@/lib/tool-catalog";
import { countUse, trackEvent } from "@/lib/app-usage";
import { logError } from "@/lib/log";
import { toast } from "@/lib/toast";
import { useDiagramComposerStore, type DiagramComposerLanguage } from "@/store/diagram-composer";
import { useFilesStore } from "@/store/files";
import { useHomeViewStore, type HomePage } from "@/store/home-view";
import { useNotesViewStore } from "@/store/notes-view";
import { useSettingsStore } from "@/store/settings";
import { i18n } from "@/i18n";

const OVERLAY_PAGES: ReadonlySet<HomePage> = new Set(["generators", "symbols", "diagram-composer", "notes"]);

export async function openHomePage(page: HomePage): Promise<void> {
  const files = useFilesStore.getState();
  const home = useHomeViewStore.getState();
  if (!files.projectId || OVERLAY_PAGES.has(page)) {
    home.goTo(page);
    return;
  }

  await closeProjectInto(page);
}

export async function closeProjectInto(page: HomePage): Promise<boolean> {
  useHomeViewStore.getState().queuePageAfterProjectClose(page);
  await useFilesStore.getState().closeProject();
  const left = useFilesStore.getState().projectId === null;
  if (!left) useHomeViewStore.getState().clearQueuedPageAfterProjectClose();
  return left;
}

export function openToolsGallery(): Promise<void> {
  return openHomePage("tools");
}

export function openNotes(noteId: string | null = null, fragment: string | null = null): Promise<void> {
  useNotesViewStore.getState().request(noteId, fragment);
  return openHomePage("notes");
}

export function openDiagramComposerChooser(): void {
  useDiagramComposerStore.getState().setChooserOpen(true);
}

export function openDiagramComposer(language: DiagramComposerLanguage): Promise<void> {
  countUse(`tool.diagram.${language}`);
  trackEvent("tool.diagram", "tool", { props: { language } });
  const composer = useDiagramComposerStore.getState();
  composer.setChooserOpen(false);
  composer.requestLanguage(language);
  return openHomePage("diagram-composer");
}

type TypstMode = Extract<ToolDefinition["destination"], { kind: "typst-project" }>["mode"];

let typstStart: Promise<void> | null = null;

async function createTypstDocument(mode: TypstMode): Promise<void> {
  const previousProjectId = useFilesStore.getState().projectId;
  try {
    await useFilesStore
      .getState()
      .createTypstProject(i18n.t(($) => $.researchTools.tools.typstDefaultName));
  } catch (error) {
    void logError("open typst editor", error);
    toast.errorUnique(
      "typst-start-failed",
      i18n.t(($) => $.researchTools.tools.typstStartFailed),
    );
    return;
  }
  const projectId = useFilesStore.getState().projectId;
  if (!projectId || projectId === previousProjectId) return;
  useSettingsStore.getState().setViewMode(mode === "visual" ? "split" : "editor");
}

function startTypstDocument(mode: TypstMode): Promise<void> {
  typstStart ??= createTypstDocument(mode).finally(() => {
    typstStart = null;
  });
  return typstStart;
}

export async function openTool(tool: ToolDefinition): Promise<void> {
  switch (tool.destination.kind) {
    case "page":
      await openHomePage(tool.destination.page);
      return;
    case "converter":
      useHomeViewStore.setState({ activeConverter: tool.destination.converter });
      await openHomePage("converter");
      return;
    case "reference":
      useHomeViewStore.setState({ activeReferenceTool: tool.destination.tool });
      await openHomePage("reference");
      return;
    case "typst-project":
      countUse(`tool.${tool.id}`);
      trackEvent("tool.open", "tool", { props: { tool: tool.id, mode: tool.destination.mode } });
      await startTypstDocument(tool.destination.mode);
  }
}
