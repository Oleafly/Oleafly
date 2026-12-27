import { getEditorView } from "@/components/editor/cm/controller";
import { pdfClientRect, pdfPointAt, pdfScroller } from "@/components/pdf/pdfController";
import { engineSyncsPath } from "@/lib/document-engine";
import { logError } from "@/lib/log";
import { synctexForward, type SynctexRect } from "@/lib/tauri";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { compileIsBusy } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { currentSyncTexContext, mapStaleLine, sourceLineAt, typstForward } from "./synctex";

type Side = "editor" | "pdf";

const READING_LINE = 0.3;
const MARGIN_PROBES = [0, 0.08, -0.08, 0.18, -0.18, 0.3] as const;
const PARAGRAPH_ABOVE = 0.75;
const SLACK_BELOW = 0.12;
const HOLD_MS = 1200;
const SETTLE_MS = 40;
const INPUTS = ["wheel", "pointerdown", "keydown", "touchstart", "touchmove"] as const;

export function editorLineAt(share: number): number | null {
  const view = getEditorView();
  if (!view) return null;
  const top = view.scrollDOM.getBoundingClientRect().top + view.scrollDOM.clientHeight * share;
  const block = view.elementAtHeight(top - view.documentTop);
  return view.state.doc.lineAt(block.from).number;
}

async function rectOfLine(line: number): Promise<SynctexRect | null> {
  const { projectId, activePath, engine, engineLoaded } = useFilesStore.getState();
  if (!projectId || !activePath || !engineLoaded || !engineSyncsPath(engine, activePath)) return null;
  const context = currentSyncTexContext();
  if (!context) return null;
  let path = activePath;
  let compiled = line;
  if (context[1]) {
    const mapped = await mapStaleLine(context[1], activePath, line, true);
    if (!mapped) return null;
    [path, , compiled] = mapped;
  }
  const { mainDoc } = resolveEffectiveMainDoc();
  return engine.id === "typst"
    ? typstForward(projectId, mainDoc, path, compiled, null)
    : synctexForward(projectId, mainDoc, path, compiled);
}

function atEdge(scroller: HTMLElement): "top" | "bottom" | null {
  if (scroller.scrollTop <= 1) return "top";
  return scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 ? "bottom" : null;
}

function followEdge(from: HTMLElement, to: HTMLElement): boolean {
  const edge = atEdge(from);
  if (!edge) return false;
  to.scrollTop = edge === "top" ? 0 : to.scrollHeight;
  return true;
}

async function pdfFollows(wanted: () => boolean): Promise<void> {
  const view = getEditorView();
  const pdf = pdfScroller();
  const line = editorLineAt(READING_LINE);
  if (!view || !pdf || line === null || followEdge(view.scrollDOM, pdf)) return;
  const rect = await rectOfLine(line);
  const box = rect && wanted() ? pdfClientRect(rect) : null;
  if (box) pdf.scrollTop += box.top - pdf.getBoundingClientRect().top - pdf.clientHeight * READING_LINE;
}

/** SyncTeX answers a click in a page's margin with the line that ended the page, so each answer is checked. */
async function lineShownIn(pdf: HTMLElement, wanted: () => boolean): Promise<number | null> {
  const { activePath } = useFilesStore.getState();
  for (const offset of MARGIN_PROBES) {
    const pane = pdf.getBoundingClientRect();
    const y = pane.top + pane.height * (READING_LINE + offset);
    const point = pdfPointAt(pane.left + pane.width / 2, y);
    const target = point && (await sourceLineAt(point.page, point.x, point.y));
    if (!target || !wanted()) return null;
    if (target.path !== null && target.path !== activePath) continue;
    const rect = await rectOfLine(target.line);
    const box = rect && wanted() ? pdfClientRect(rect) : null;
    if (!box || (box.top > y - pane.height * PARAGRAPH_ABOVE && box.top < y + pane.height * SLACK_BELOW)) return target.line;
  }
  return null;
}

async function editorFollows(wanted: () => boolean): Promise<void> {
  const view = getEditorView();
  const pdf = pdfScroller();
  if (!view || !pdf || followEdge(pdf, view.scrollDOM)) return;
  const shown = await lineShownIn(pdf, wanted);
  if (shown === null || !wanted() || getEditorView() !== view) return;
  const line = view.state.doc.line(Math.min(Math.max(1, shown), view.state.doc.lines));
  const block = view.lineBlockAt(line.from);
  const { scrollDOM } = view;
  scrollDOM.scrollTop +=
    view.documentTop + block.top - scrollDOM.getBoundingClientRect().top - scrollDOM.clientHeight * READING_LINE;
}

export function startScrollSync(): () => void {
  let driver: Side | null = null;
  let drivenAt = 0;
  let turn = 0;
  let running = false;
  let again: Side | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const sideOf = (target: EventTarget | null): Side | null => {
    if (!(target instanceof Node)) return null;
    if (getEditorView()?.dom.contains(target)) return "editor";
    return pdfScroller()?.contains(target) ? "pdf" : null;
  };

  const run = async (side: Side) => {
    if (running) {
      again = side;
      return;
    }
    running = true;
    const own = ++turn;
    try {
      if (!compileIsBusy()) await (side === "editor" ? pdfFollows : editorFollows)(() => own === turn && driver === side);
    } catch (error) {
      void logError("scroll sync", error);
    } finally {
      running = false;
      const next = again;
      again = null;
      if (next && next === driver) void run(next);
    }
  };

  const onInput = (event: Event) => {
    const side = sideOf(event.target);
    if (!side) return;
    driver = side;
    drivenAt = performance.now();
  };

  const onScroll = (event: Event) => {
    const { target } = event;
    const side = target === getEditorView()?.scrollDOM ? "editor" : target === pdfScroller() ? "pdf" : null;
    if (!side || side !== driver) return;
    const now = performance.now();
    if (now - drivenAt > HOLD_MS) return;
    drivenAt = now;
    clearTimeout(timer);
    timer = setTimeout(() => void run(side), SETTLE_MS);
  };

  for (const name of INPUTS) document.addEventListener(name, onInput, { capture: true, passive: true });
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  return () => {
    turn += 1;
    clearTimeout(timer);
    for (const name of INPUTS) document.removeEventListener(name, onInput, { capture: true });
    document.removeEventListener("scroll", onScroll, { capture: true });
  };
}
