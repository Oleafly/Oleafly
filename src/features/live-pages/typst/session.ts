import { i18n, loadNamespace } from "@/i18n";
import type { FolderChangePayload } from "@/lib/external-file-changes";
import { logError } from "@/lib/log";
import { isBinaryProjectPath } from "@/lib/project-paths";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import type { LiveCanvas, LiveFrame, LivePageInfo, LiveProblem } from "../frame";
import type { FilesState, LiveSession, StartLiveSession } from "../session";
import type { LivePageText, LiveText } from "../text";
import { startTypstLive, type TypstLiveEngine, type TypstNotice, type TypstPageData } from "./backend";
import { typstProblems, watchTypstProblems } from "./problems";
import { type PageSize, TypstPages } from "./renderer";
import { outlineOf, readSemantics, searchable } from "./text";

const MAX_SOURCE_LENGTH = 4 * 1024 * 1024;
/** Words are read once typing rests, so they never hold a page up. */
export const TEXT_REST_MS = 200;
/** When the engine starts again after an error that nothing explains. */
const RETRY_MS = [500, 1500];
const RETRY_WITH_PAGES_MS = 1500;
/** How long after the PDF build the first page may still take. */
const FIRST_PAGE_MS = 3000;

/** Two canvases per page: one on screen, one to draw the next picture on. */
interface Slot {
  key: string;
  scale: number;
  shown: HTMLCanvasElement;
  spare: HTMLCanvasElement | null;
}

const EMPTY: LiveFrame = {
  published: true,
  pageCount: 0,
  changed: [],
  pages: [],
  rasters: [],
  aborted: null,
  tailPending: false,
  rerun: null,
  problems: null,
  texMs: 0,
};

const isSource = (path: string, text: string) => text.length <= MAX_SOURCE_LENGTH && !isBinaryProjectPath(path);

/** The texts the engine should hold instead of the files on disk. */
class Shadows {
  private readonly sent = new Map<string, string>();
  private readonly fresh = new Map<string, string>();
  private readonly gone = new Set<string>();

  take(state: FilesState, previous: FilesState["files"], dirtyOnly = false): boolean {
    for (const [path, { content, dirty }] of Object.entries(state.files)) {
      if (previous[path]?.content === content || (dirtyOnly && !dirty) || !isSource(path, content)) continue;
      if (this.fresh.get(path) === content || (!this.fresh.has(path) && this.sent.get(path) === content)) continue;
      this.gone.delete(path);
      this.fresh.set(path, content);
    }
    for (const path of this.sent.keys()) {
      if (!state.files[path]) this.forget(path);
    }
    return this.pending;
  }

  /** The engine reads this file from disk again. */
  forget(path: string): void {
    this.fresh.delete(path);
    this.sent.delete(path);
    this.gone.add(path);
  }

  get pending(): boolean {
    return this.fresh.size > 0 || this.gone.size > 0;
  }

  next(): { files: Record<string, string>; removed: string[] } {
    const files = Object.fromEntries(this.fresh);
    const removed = [...this.gone];
    for (const [path, text] of this.fresh) this.sent.set(path, text);
    this.fresh.clear();
    this.gone.clear();
    return { files, removed };
  }
}

function canvasFor(spare: HTMLCanvasElement | null, { width, height }: PageSize, scale: number): HTMLCanvasElement {
  const canvas = spare ?? document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  return canvas;
}

/** Characters from the start of a line as the editor counts them, in UTF-16. */
function columnOf(path: string, line: number, character: number): number | undefined {
  const text = useFilesStore.getState().files[path]?.content ?? useIndexStore.getState().texts[path];
  const found = text?.split("\n")[line - 1];
  return found === undefined ? undefined : [...found].slice(0, character).join("").length;
}

export const startTypstSession: StartLiveSession = async (target, host): Promise<LiveSession> => {
  const { projectId, mainDoc, offline, variant } = target;
  let shadows = new Shadows();
  const slots = new Map<number, Slot>();
  const texts = new Map<number, { key: string; text: LivePageText }>();
  let pages: TypstPages | null = null;
  let engine: TypstLiveEngine | null = null;
  let sizes: readonly PageSize[] = [];
  let infos: readonly LivePageInfo[] = [];
  let waiting: TypstPageData[] = [];
  let outline: LiveOutlineSource = [];
  let failing = false;
  let editing = false;
  let launches = 0;
  let retries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Of the error on screen: the editor said what it is, and a PDF build was asked for. */
  let explained = false;
  let built = false;
  let stopped = false;
  let restTimer: ReturnType<typeof setTimeout> | null = null;
  /** Goes up with every document, so a slow reader can tell it is late. */
  let version = 0;
  let rested = false;

  const fail = (error: unknown) => {
    if (!stopped) host.lost(error);
  };

  const settleText = () => {
    rested = false;
    if (restTimer !== null) clearTimeout(restTimer);
    restTimer = setTimeout(() => {
      restTimer = null;
      rested = true;
      host.textChanged();
      checkPages().catch(fail);
    }, TEXT_REST_MS);
  };

  /** Draws a page if it looks different at this scale. */
  const drawPage = async (index: number, scale: number, forced = false, whole = false): Promise<LiveCanvas | null> => {
    const size = sizes[index];
    if (!pages || !size) return null;
    const slot = slots.get(index);
    const known = slot?.scale === scale && !forced ? slot.key : undefined;
    const canvas = canvasFor(slot?.spare ?? null, size, scale);
    const key = await pages.draw(index, canvas, scale, known, whole);
    if (known !== undefined && key === known) {
      if (slot) slot.spare = canvas;
      return null;
    }
    slots.set(index, { key, scale, shown: canvas, spare: slot?.shown ?? null });
    return { index, canvas };
  };

  /** A page that got something its quick picture leaves out shows it once typing rests. */
  const checkPages = async () => {
    const at = version;
    for (const [index, { key, scale }] of slots) {
      if (at !== version || stopped || !pages) return;
      if (!(await pages.needsMore(index, key))) continue;
      const drawn = await drawPage(index, scale, true, true);
      if (drawn) host.frame({ ...EMPTY, pageCount: sizes.length, rasters: [drawn] }, { ...host.view(), scale }, false);
    }
  };

  const pagesWithSizes = (next: readonly PageSize[]): LivePageInfo[] =>
    next.flatMap((size, index) => {
      const known = infos[index];
      if (known && known.width === size.width && known.height === size.height) return [];
      return [{ index, ...size, links: [], destinations: [] }];
    });

  let updating = false;
  /** Takes the page data that came in, and draws what it changed on screen. */
  const update = async () => {
    if (updating || !pages) return;
    updating = true;
    try {
      while (waiting.length > 0 && !stopped) {
        const parts = waiting;
        waiting = [];
        sizes = await pages.merge(parts);
        version += 1;
        const view = host.view();
        for (const index of slots.keys()) {
          if (index >= sizes.length || !host.holds(index, slots.get(index)?.scale ?? 0)) slots.delete(index);
        }
        const inView = Array.from({ length: Math.max(0, view.last - view.first + 1) }, (_, at) => view.first + at);
        const around = host.heldPages().filter((index) => index < view.first || index > view.last);
        const rasters: LiveCanvas[] = [];
        for (const index of inView) {
          const drawn = await drawPage(index, view.scale);
          if (drawn) rasters.push(drawn);
        }
        const changed = pagesWithSizes(sizes);
        host.frame(
          { ...EMPTY, pageCount: sizes.length, pages: changed, rasters, problems: failing ? null : [] },
          view,
          false,
        );
        if (changed.length > 0 || infos.length !== sizes.length) {
          infos = sizes.map((size, index) => infos[index] ?? { index, ...size, links: [], destinations: [] });
        }
        settleText();
        if (waiting.length > 0) continue;
        const late: LiveCanvas[] = [];
        for (const index of around) {
          const drawn = slots.has(index) ? await drawPage(index, view.scale) : null;
          if (drawn) late.push(drawn);
        }
        if (late.length > 0) host.frame({ ...EMPTY, pageCount: sizes.length, rasters: late }, view, false);
      }
    } catch (error) {
      fail(error);
    } finally {
      updating = false;
    }
  };

  const dropRetry = () => {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
  };

  const tell = (problems: readonly LiveProblem[]) =>
    host.frame({ ...EMPTY, published: false, aborted: "error", problems }, host.view(), false);

  /** Asks for a PDF build, once for each error. */
  const buildOnce = (): boolean => {
    if (built) return false;
    built = true;
    void useCompileStore.getState().recompile({ origin: "automatic" });
    return true;
  };

  /**
   * This engine never fetches packages (see live.rs), and sees one that the
   * editor or a PDF build fetched only after a new start. So an error that
   * nothing explains is tried again, then left to a PDF build, before it shows.
   */
  const showProblems = () => {
    if (!failing || stopped) return;
    const found = typstProblems();
    const { status } = useCompileStore.getState();
    if (found) {
      dropRetry();
      explained = true;
      tell(found);
      // The editor couldn't fetch a package, so the PDF build tries it once.
      if (status !== "compiling" && found.some(({ message }) => /\bpackage\b/i.test(message))) buildOnce();
      return;
    }
    const delay = RETRY_MS[retries];
    if (retryTimer === null && delay !== undefined) {
      retryTimer = setTimeout(retry, sizes.length > 0 ? RETRY_WITH_PAGES_MS : delay);
    }
    if (retryTimer !== null || status === "compiling" || buildOnce() || explained) return;
    tell([{ severity: "error", path: null, line: null, message: i18n.t(($) => $.errors.live_pages.typst_error) }]);
  };

  const retry = () => {
    retryTimer = null;
    if (!pages) {
      retryTimer = setTimeout(retry, RETRY_MS[0]);
      return;
    }
    retries += 1;
    again().catch(fail);
  };

  const notice = (message: TypstNotice) => {
    if (message.kind === "idle") host.rested();
    else if (message.kind === "outline") {
      outline = message.items;
      settleText();
    } else if (message.kind === "compileStatus") {
      if (message.status === "Compiling") return;
      const recovered = failing && message.status === "CompileSuccess";
      failing = message.status === "CompileError";
      if (failing) {
        showProblems();
        return;
      }
      dropRetry();
      retries = 0;
      explained = false;
      built = false;
      if (recovered && sizes.length > 0) {
        host.frame({ ...EMPTY, pageCount: sizes.length, problems: [] }, host.view(), false);
      }
    }
  };

  const launch = async (): Promise<TypstLiveEngine> => {
    launches += 1;
    const mine = launches;
    const started = await startTypstLive(
      { projectId, mainDoc, offline, typstVariant: variant },
      {
        pages: (data) => {
          if (mine !== launches) return;
          waiting.push(data);
          void update();
        },
        notice: (message) => {
          if (mine === launches) notice(message);
        },
      },
    );
    engine = started;
    return started;
  };

  const again = async () => {
    if (stopped || !pages || !engine) return;
    const last = engine;
    engine = null;
    failing = false;
    launches += 1;
    await last.stop().catch(() => undefined);
    const started = await launch();
    if (stopped) {
      await started.stop();
      return;
    }
    shadows = new Shadows();
    if (shadows.take(useFilesStore.getState(), {}, true)) void edit();
  };

  host.stage("engine");
  await loadNamespace("errors");
  const started = await launch();
  host.stage("files");
  try {
    pages = await TypstPages.open(started.tinymist);
  } catch (error) {
    void started.stop().catch(() => undefined);
    throw error;
  }
  host.stage("pages");

  const edit = async () => {
    if (editing || stopped || !engine) return;
    editing = true;
    const current = engine;
    try {
      while (shadows.pending && !stopped && current === engine) {
        const { files, removed } = shadows.next();
        host.busy(true);
        await current.edit(files, removed);
      }
    } catch (error) {
      if (current === engine) fail(error);
    } finally {
      editing = false;
      host.busy(false);
    }
    if (engine !== current) void edit();
  };

  const unwatch = [
    watchTypstProblems(() => {
      // The editor has just looked again, so what was missing may be there.
      if (!typstProblems()) retries = Math.min(retries, RETRY_MS.length - 1);
      showProblems();
    }),
    useCompileStore.subscribe(({ status }, previous) => {
      if (status === previous.status || status === "compiling") return;
      if (!failing) {
        // Tinymist can hang on a package that was being unpacked when it started.
        if (sizes.length === 0 && retryTimer === null) retryTimer = setTimeout(retry, FIRST_PAGE_MS);
        return;
      }
      if (status !== "success") {
        showProblems();
        return;
      }
      dropRetry();
      again().catch(fail);
    }),
  ];
  if (shadows.take(useFilesStore.getState(), {}, true)) void edit();
  void update();

  const read = async (index: number): Promise<LivePageText> => {
    const size = sizes[index];
    if (!pages || !size) throw new Error(`there is no page ${index}`);
    const { key, html } = await pages.semantics(index);
    const known = texts.get(index);
    if (known?.key === key) return known.text;
    const text = readSemantics(html, size);
    texts.set(index, { key, text });
    return text;
  };

  const text: LiveText = {
    keyOf: (index) => (rested && index < sizes.length ? (slots.get(index)?.key ?? null) : null),
    read,
    document: () => (rested ? searchable(sizes.length, read) : null),
    unreadable: false,
    outline: async () => outlineOf(outline),
  };

  return {
    filesChanged(state, previous) {
      if (shadows.take(state, previous)) void edit();
    },
    async folderChanged({ paths }: FolderChangePayload) {
      // Tinymist watches the disk too, but can miss a change right after another.
      const { files } = useFilesStore.getState();
      for (const path of paths) {
        if (!files[path] && !isBinaryProjectPath(path)) shadows.forget(path);
      }
      if (shadows.pending) await edit();
    },
    compiled: () => undefined,
    drawsSlowly: false,
    async draw(wanted, scale) {
      const drawn: LiveCanvas[] = [];
      const at = version;
      for (const index of wanted) {
        const page = await drawPage(index, scale, !host.holds(index, scale));
        if (page) drawn.push(page);
        if (at !== version) break;
      }
      // Pages that scrolled into view have words to read too.
      if (rested && drawn.length > 0) host.textChanged();
      return drawn;
    },
    wantText: () => undefined,
    text,
    pageOf(path, line, column) {
      const source = useFilesStore.getState().files[path]?.content ?? useIndexStore.getState().texts[path];
      return source === undefined || !engine ? Promise.resolve(null) : engine.pageOf(path, source, line, column);
    },
    async sourceOf(page, x, y) {
      const spot = await engine?.sourceOf(page, x, y);
      return spot ? { path: spot.path, line: spot.line, column: columnOf(spot.path, spot.line, spot.character) } : null;
    },
    stop() {
      stopped = true;
      dropRetry();
      if (restTimer !== null) clearTimeout(restTimer);
      for (const stop of unwatch) stop();
      pages?.close();
      engine?.stop().catch((error: unknown) => logError("stop live Typst pages", error));
    },
  };
};

type LiveOutlineSource = Parameters<typeof outlineOf>[0];
