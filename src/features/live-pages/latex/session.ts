import type { FolderChangePayload } from "@/lib/external-file-changes";
import { logError } from "@/lib/log";
import { isBinaryProjectPath } from "@/lib/project-paths";
import { readFileContent } from "@/lib/tauri";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import type { LiveFrame, LiveProblem, LiveView } from "../frame";
import type { FilesState, LiveSession, StartLiveSession } from "../session";
import { startLatexLive } from "./backend";
import { useTexyonStore } from "./install";
import { LiveLoop } from "./loop";
import { LiveSources } from "./sources";
import { LatexText } from "./text";

const INDEX_WAIT_MS = 1500;
/** TeXyoN takes files of up to 16 MiB. */
const MAX_SOURCE_LENGTH = 4 * 1024 * 1024;
const LATEX_SOURCE = /\.(?:tex|ltx|latex|sty|cls|clo|def|cfg|tikz|pgf)$/i;
const UNDEFINED_CITATION = /citation.*undefined|undefined citations/i;

/** The unknown citations the last PDF build was asked for, by document. */
let builtForCitations: string | null = null;

const isSource = (path: string, text: string) =>
  text.length <= MAX_SOURCE_LENGTH && !isBinaryProjectPath(path) && !/\.(?:bib|json|md)$/i.test(path);

/** The project's sources as the index has them, once it has read this project. */
function indexedTexts(projectId: string): Record<string, string> | null {
  const { intelligenceState, texts } = useIndexStore.getState();
  return intelligenceState.identity?.projectId === projectId ? texts : null;
}

function indexRead(projectId: string): Promise<void> {
  if (indexedTexts(projectId)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(done, INDEX_WAIT_MS);
    const stop = useIndexStore.subscribe(() => {
      if (indexedTexts(projectId)) done();
    });
  });
}

function takeFiles(sources: LiveSources, state: FilesState, previous: FilesState["files"]): "page" | "document" | null {
  let reach: "page" | "document" | null = null;
  for (const [path, file] of Object.entries(state.files)) {
    if (previous[path] === file || !isSource(path, file.content)) continue;
    const changed = sources.set(path, file.content);
    if (changed && reach !== "document") reach = changed;
  }
  return reach;
}

/**
 * The engine typesets from the top when it first gets a text it had only read
 * from disk. Getting the project's sources before the first run spares the
 * first edit in each file that wait.
 */
function projectSources(projectId: string): LiveSources {
  const sources = new LiveSources();
  for (const [path, text] of Object.entries(indexedTexts(projectId) ?? {})) {
    if (LATEX_SOURCE.test(path) && isSource(path, text)) sources.set(path, text);
  }
  takeFiles(sources, useFilesStore.getState(), {});
  return sources;
}

const unknownCitations = (problems: readonly LiveProblem[]) =>
  problems
    .filter(({ message }) => UNDEFINED_CITATION.test(message))
    .map(({ message }) => message)
    .join("\n");

export const startLatexSession: StartLiveSession = async (target, host): Promise<LiveSession> => {
  const { projectId } = target;
  host.stage("engine");
  await useTexyonStore.getState().ensure();
  const started = startLatexLive(projectId, target.mainDoc, target.offline);
  const [{ engine }] = await Promise.all([
    started.then((result) => {
      host.stage("files");
      return result;
    }),
    indexRead(projectId),
  ]);
  const sources = projectSources(projectId);
  host.clear();
  host.stage("pages");

  let problems: readonly LiveProblem[] = [];
  let whole = false;
  let textWanted = false;
  const text = new LatexText(engine.text, host.textChanged);

  /** The live engine doesn't run BibTeX or Biber, so the first unknown citation asks for a PDF build. */
  const buildBibliography = () => {
    const unknown = unknownCitations(problems);
    const key = `${target.key}\n${unknown}`;
    if (!unknown || builtForCitations === key) return;
    builtForCitations = key;
    void useCompileStore.getState().recompile({ origin: "automatic" });
  };

  const show = (frame: LiveFrame, view: LiveView) => {
    problems = frame.problems ?? problems;
    if (frame.published && !frame.tailPending) whole = true;
    text.follow(frame);
    host.frame(frame, view, frame.tailPending && !whole);
    if (frame.rerun === false) buildBibliography();
  };

  const loop = new LiveLoop(
    engine,
    sources,
    host.view,
    { frame: show, lost: host.lost, busy: host.busy },
    {
      wanted: () => textWanted && whole && text.stale,
      read: async () => {
        try {
          await text.refresh();
        } catch (error) {
          void logError("read the text of the live pages", error);
        }
      },
    },
  );
  loop.changed("document");

  return {
    filesChanged(state, previous) {
      const reach = takeFiles(sources, state, previous);
      if (reach) loop.changed(reach);
    },
    async folderChanged({ paths, rescan }: FolderChangePayload) {
      const open = useFilesStore.getState().files;
      const stale = sources.paths().filter((path) => !open[path] && (rescan || paths.includes(path)));
      for (const path of stale) {
        try {
          sources.set(path, await readFileContent(projectId, path));
        } catch (error) {
          void logError("read a changed file for the live pages", error);
        }
      }
      loop.changed("document");
    },
    compiled: () => loop.settleAgain(unknownCitations(problems) !== ""),
    draw(pages, scale) {
      loop.makeWay();
      return engine.draw(pages, scale);
    },
    wantText(wanted) {
      if (wanted === textWanted) return;
      textWanted = wanted;
      loop.textAsked();
    },
    drawsSlowly: true,
    text,
    pageOf: (path, line) => engine.pageOf(path, line),
    sourceOf: (page, x, y) => engine.sourceOf(page, x, y),
    stop() {
      loop.stop();
      text.close();
      engine.stop().catch((error: unknown) => logError("stop live LaTeX pages", error));
    },
  };
};
