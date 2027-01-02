import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

type Args = Record<string, unknown>;
type Side = "before" | "after";
type Scenario = "turn" | "task" | "typst";

interface Listener {
  frame: string;
  event: string;
  handler: number;
}

interface Delivered {
  to: string;
  event: string;
  payload: unknown;
}

interface Router {
  register: (label: string, win: Window) => void;
  invoke: (label: string, cmd: string, args: unknown, options?: { headers?: Record<string, string> }) => Promise<unknown>;
  releaseAi: () => void;
  emit: (to: string | null, event: string, payload: unknown) => void;
  state: Backend;
}

interface Backend {
  scenario: Scenario;
  compiled: Uint8Array;
  stored: Uint8Array;
  kept: Uint8Array | null;
  decisions: Record<string, { decision: string; at: number }>;
  undone: Set<string>;
  annotations: Args[];
  focused: string[];
  closed: string[];
  calls: { frame: string; cmd: string }[];
  delivered: Delivered[];
  sources: Record<Side, string>;
  current: string;
  titles: string[];
  exported: Args[];
  ai: { hold: boolean; release: (() => void) | null; cancel: (() => void) | null; streams: number; cancelled: number };
  forwardDelayMs: number;
  refused: string[];
  pageUrl: string | null;
  zoomed: { frame: string; value: number }[];
  covered: { frame: string; covered: boolean }[];
  assistant: { page: number; asked: string[]; toolOutput: string | null; answer: ((output: string) => void) | null };
  taskApplied: string[];
}

type HarnessWindow = Window & {
  __twoWindow?: Router;
  __TAURI_INTERNALS__?: { invoke: unknown; runCallback: (id: number, data: unknown) => void };
  isTauri?: boolean;
};

const MAIN = "project-1";
const PREVIEW = "preview-project-1";
const PROJECT = "two-window-fixture";
const query = new URLSearchParams(location.search);
const role = query.get("role");
const scenario: Scenario = query.get("scenario") === "task" ? "task" : query.get("scenario") === "typst" ? "typst" : "turn";
const MAIN_DOC = scenario === "typst" ? "main.typ" : "main.tex";
const partialSync = query.get("sync") === "partial";
const docked = query.get("pane") === "1";
const parity = query.get("parity") === "1";
const kept = query.get("keep") === "1";
const start = query.get("start") ?? "pdf";
const pageCount = Number(query.get("pages") ?? "2");

const ROWS: { before: string | null; after: string | null; page: number }[] = [
  {
    before: "Angiogenesis was once a rare word for new vessels.",
    after: "Angiogenesis is the growth of new blood vessels from vessels that already exist.",
    page: 1,
  },
  { before: null, after: "It is the body's general purpose repair kit: the same program that rebuilds", page: 1 },
  {
    before: "capillaries in a healing wound also lets a tumor feed itself.",
    after: "capillaries in a healing wound also lets a tumor feed itself.",
    page: 1,
  },
  {
    before: "Start writing here.",
    after: "This draft sketches the field in a few passes, from the founding 1971 hypothesis",
    page: 1,
  },
  {
    before: "through VEGF biology and current therapy, to the questions that remain open.",
    after: "through VEGF biology and current therapy, to the questions that remain open.",
    page: 1,
  },
  {
    before: "Oxygen diffuses only a short distance through tissue.",
    after: "Oxygen diffuses only a short distance through tissue, so nearly every cell",
    page: 1,
  },
  { before: "in the body sits close to a capillary.", after: "in the body sits close to a capillary.", page: 1 },
  {
    before: "Tumors recruit their own supply once they grow past a millimetre or two.",
    after: "Tumors recruit their own supply once they grow past a millimetre or two.",
    page: 2,
  },
  { before: "Blocking the signal starves them.", after: "Blocking the signal can starve them, though tumors adapt quickly.", page: 2 },
  { before: "Resistance remains the main open problem.", after: "Resistance remains the main open problem.", page: 2 },
];
const HEADER = scenario === "typst" ? ["#set page(paper: \"us-letter\")", "= Angiogenesis"] : ["\\documentclass{article}", "\\begin{document}"];
const FOOTER = scenario === "typst" ? [] : ["\\end{document}"];
const FIRST_LINE = HEADER.length + 1;
const HEADINGS = new Map(
  query.get("notes") === "sections"
    ? [
        [ROWS[0].after, "\\section{Introduction}"],
        [ROWS[2].after, "\\subsection{Repair}"],
        [ROWS[8].after, "\\section{Outlook}"],
      ]
    : [],
);

function rows(side: Side): string[] {
  return ROWS.flatMap((row) => (row[side] === null ? [] : [row[side] as string]));
}

function sourceOf(side: Side): string {
  const body = rows(side).flatMap((row) => [HEADINGS.get(row) ?? [], row].flat());
  return `${[...HEADER, ...body, ...FOOTER].join("\n")}\n`;
}

function placed(side: Side): { text: string; page: number; slot: number }[] {
  const slots = new Map<number, number>();
  return ROWS.flatMap((row) => {
    const text = row[side];
    if (text === null) return [];
    const slot = slots.get(row.page) ?? 0;
    slots.set(row.page, slot + 1);
    return [{ text, page: row.page, slot }];
  });
}

function lineRect(page: number, slot: number) {
  return { page, x: 72, y: 792 - (680 - slot * 18) - 10, width: 440, height: 14 };
}

function units(undone: ReadonlySet<string>) {
  const turn = scenario !== "task";
  let fromA = sourceOf("before").indexOf(rows("before")[0]);
  let fromB = sourceOf("after").indexOf(rows("after")[0]);
  let lineA = FIRST_LINE;
  let lineB = FIRST_LINE;
  const list: Args[] = [];
  ROWS.forEach((row, index) => {
    const before = row.before ?? "";
    const after = row.after ?? "";
    if (row.before !== row.after) {
      const id = `u${index}`;
      const beforeLines: [number, number] = row.before === null ? [lineA, lineA - 1] : [lineA, lineA];
      const afterLines: [number, number] = row.after === null ? [lineB, lineB - 1] : [lineB, lineB];
      const state = undone.has(id) ? "undone" : "applied";
      list.push({
        id,
        kind: "lines",
        fromA,
        toA: fromA + before.length,
        fromB,
        toB: fromB + after.length,
        line: lineB,
        beforeLines,
        afterLines,
        currentLines: turn ? (state === "undone" ? null : afterLines) : beforeLines,
        state,
      });
    }
    if (row.before !== null) {
      fromA += before.length + 1;
      lineA += 1;
    }
    if (row.after !== null) {
      fromB += after.length + 1;
      lineB += 1;
    }
  });
  return list;
}

const CHANGED_FILE = { index: 0, path: "main.tex", change: "modified", beforeSize: 1, afterSize: 1, added: 5, removed: 4, alsoEditedHere: false, build: false };

const TASK_RECORD = "research/task-1";
const TASK_FILES: { path: string; text: string | null; size: number }[] = [
  { path: "main.tex", text: null, size: 0 },
  { path: `${TASK_RECORD}/ledger.tsv`, text: "source\tverdict\nsmith-2024\trejected\nlee-2023\tkept\n", size: 0 },
  { path: `${TASK_RECORD}/handoff.md`, text: "# Handoff\n\nTightened the introduction and the therapy paragraph.\n", size: 0 },
  { path: `${TASK_RECORD}/papers/smith-2024.pdf`, text: null, size: 4_400_000 },
  { path: `${TASK_RECORD}/papers/smith-2024.txt`, text: "Smith 2024, full text of the rejected source.\n".repeat(60), size: 0 },
];

function taskSide(text: string | null, size: number, sha256: string | null) {
  const exists = sha256 !== null;
  return {
    exists,
    text: exists ? text : null,
    base64: null,
    mediaType: null,
    binary: exists && text === null,
    truncated: false,
    size: exists ? (text?.length ?? size) : null,
    sha256,
  };
}

function taskPreview(path: string, sources: Record<Side, string>, applied: readonly string[]) {
  const written = applied.includes(path);
  const lines = (text: string) => text.split("\n").length - 1;
  if (path === "main.tex") {
    return {
      path,
      change: "modified",
      before: taskSide(sources.before, 0, "before-main"),
      after: taskSide(sources.after, 0, "after-main"),
      projectSha256: written ? "after-main" : "before-main",
      baseIsCurrent: !written,
      mergesWithShared: false,
      units: units(new Set()),
      added: 5,
      removed: 4,
    };
  }
  const file = TASK_FILES.find((entry) => entry.path === path);
  if (!file) throw new Error(`${path} is not part of the harness task`);
  return {
    path,
    change: "added",
    before: taskSide(null, 0, null),
    after: taskSide(file.text, file.size, `after-${path}`),
    projectSha256: written ? `after-${path}` : null,
    baseIsCurrent: !written,
    mergesWithShared: false,
    units: [],
    added: file.text === null ? null : lines(file.text),
    removed: file.text === null ? null : 0,
  };
}

async function makePdf(side: Side, marker: string): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const document = await PDFDocument.create({ updateMetadata: false });
  const font = await document.embedFont(StandardFonts.TimesRoman);
  const lines = placed(side);
  for (let number = 1; number <= pageCount; number += 1) {
    const page = document.addPage([612, 792]);
    page.drawText(`Angiogenesis, page ${number}${marker}`, { x: 72, y: 720, size: 20, font });
    for (const line of lines.filter((entry) => entry.page === number)) {
      page.drawText(line.text, { x: 72, y: 680 - line.slot * 18, size: 12, font });
    }
  }
  return document.save({ useObjectStreams: false });
}

function bytesOf(value: unknown): Uint8Array | null {
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  if (Object.prototype.toString.call(value) === "[object ArrayBuffer]") return new Uint8Array((value as ArrayBuffer).slice(0));
  return null;
}

function lineOfSource(text: string, line: number): string {
  return text.split("\n")[line - 1] ?? "";
}

function mapLine(from: string, to: string, line: number): number | null {
  const wanted = lineOfSource(from, line);
  const index = to.split("\n").indexOf(wanted);
  return index >= 0 ? index + 1 : null;
}

function forwardHit(line: number) {
  const text = lineOfSource(sourceOf("after"), line);
  const found = placed("after").find((entry) => entry.text === text) ?? placed("after")[0];
  const rect = lineRect(found.page, found.slot);
  return { ...rect, lines: [rect] };
}

function partialHits(side: Side, lines: readonly number[]) {
  const text = sourceOf(side).split("\n");
  return lines.map((line) => {
    const found = placed(side).find((entry) => entry.text === text[line - 1]);
    if (!found) return null;
    const rect = { ...lineRect(found.page, found.slot), width: 120 };
    return { ...rect, lines: [rect] };
  });
}

function inverseHit(page: number, y: number) {
  const slot = Math.max(0, Math.round((y - lineRect(page, 0).y - 7) / 18));
  const found = placed("after").find((entry) => entry.page === page && entry.slot === slot) ?? placed("after")[0];
  const line = sourceOf("after").split("\n").indexOf(found.text) + 1;
  return { file: MAIN_DOC, line, column: 0 };
}

function seededNotes(): Args[] {
  const notes = query.get("notes");
  if (notes === "sections") return sectionNotes();
  if (notes !== "1" && notes !== "sent") return [];
  const box = (slot: number) => ({ ...lineRect(1, slot), page: 1 });
  const seeded = [
    { kind: "comment", comment: "Say which vessels, capillaries or arterioles.", quote: { text: "new blood vessels", before: "", after: "" }, page: 1, source: null, boxes: [box(0)], build: null, origin: "pdf" },
    { kind: "replace", comment: "the general repair kit", quote: { text: "general purpose repair kit", before: "", after: "" }, page: 1, source: null, boxes: [box(1)], build: null, origin: "pdf" },
    { kind: "comment", comment: "Cite the 1971 paper here.", quote: { text: "founding 1971 hypothesis", before: "", after: "" }, page: 1, source: null, boxes: [box(3)], build: null, origin: "pdf" },
    { kind: "comment", comment: "This sentence was cut.", quote: { text: "a sentence that is no longer there", before: "", after: "" }, page: 1, source: null, boxes: [], build: null, origin: "pdf" },
  ].map((input, index) => annotation(input, index + 1));
  if (notes !== "sent") return seeded;
  const answered = annotation(
    {
      kind: "comment",
      comment: "Define angiogenesis in one plain sentence.",
      quote: { text: "Angiogenesis is the growth", before: "", after: "" },
      page: 1,
      source: { path: MAIN_DOC, startLine: FIRST_LINE, endLine: FIRST_LINE, excerpt: ROWS[0].after },
      boxes: [box(0)],
      build: null,
      origin: "pdf",
    },
    seeded.length + 1,
  );
  return [...seeded, { ...answered, status: "sent" }];
}

function sectionNotes(): Args[] {
  const texts = sourceOf("after").split("\n");
  const seeded = [
    { row: 0, comment: "Say which vessels.", status: "draft" },
    { row: 2, comment: "Cite a source for this.", status: "sent" },
    { row: 9, comment: "Name one open problem.", status: "draft" },
  ];
  return seeded.map(({ row, comment, status }, index) => {
    const text = ROWS[row].after ?? "";
    const line = texts.indexOf(text) + 1;
    const found = placed("after").find((entry) => entry.text === text) ?? placed("after")[0];
    const note = annotation(
      {
        kind: "comment",
        comment,
        quote: { text: text.split(" ").slice(0, 4).join(" "), before: "", after: "" },
        page: found.page,
        source: { path: MAIN_DOC, startLine: line, endLine: line, excerpt: text },
        boxes: [lineRect(found.page, found.slot)],
        build: null,
        origin: "pdf",
      },
      index + 1,
    );
    return { ...note, status };
  });
}

function annotation(input: Args, number: number): Args {
  return {
    id: `a${number}`,
    number,
    status: "draft",
    placement: "placed",
    createdAt: number,
    updatedAt: number,
    ...input,
  };
}

function commandList(source: string, name: string): string[] {
  const body = new RegExp(`const ${name}: &\\[&str\\] = &\\[([^\\]]*)\\]`).exec(source)?.[1];
  if (!body) throw new Error(`window_commands.rs has no ${name} list`);
  return [...body.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
}

async function parentPage() {
  const theme = query.get("theme") === "dark" ? "dark" : "light";
  const width = Number(query.get("w") ?? "1000");
  const { default: rules } = await import("/src-tauri/src/window_commands.rs?raw");
  const previewCommands = new Set([...commandList(rules, "EVERY_WINDOW"), ...commandList(rules, "PREVIEW")]);
  const page = `${location.origin}/e2e/preview-two-window-harness.html?role=page&built=`;
  localStorage.setItem("oleafly.pdfReview", "1");
  localStorage.setItem("oleafly.theme", theme);
  if (query.get("tree") === "1") localStorage.setItem("oleafly.diff.tree", "1");
  const [{ fingerprintCompileOutput }] = await Promise.all([import("/src/lib/compile-checkpoint")]);
  const after = await makePdf("after", "");
  const before = await makePdf("before", "");
  const frames = new Map<string, Window>();
  const listeners: Listener[] = [];
  const state: Backend = {
    scenario,
    compiled: scenario === "task" ? before : after,
    stored: scenario === "task" ? after : before,
    kept: null,
    decisions: {},
    undone: new Set(),
    annotations: seededNotes(),
    focused: [],
    closed: [],
    calls: [],
    delivered: [],
    sources: { before: sourceOf("before"), after: sourceOf("after") },
    current: scenario === "task" ? sourceOf("before") : sourceOf("after"),
    titles: [],
    exported: [],
    ai: { hold: false, release: null, cancel: null, streams: 0, cancelled: 0 },
    forwardDelayMs: 0,
    refused: [],
    pageUrl: page,
    zoomed: [],
    covered: [],
    assistant: { page: 2, asked: [], toolOutput: null, answer: null },
    taskApplied: [],
  };
  const intoRealm = (win: Window, value: unknown): unknown => {
    const bytes = bytesOf(value);
    if (bytes) return new (win as unknown as typeof globalThis).Uint8Array(bytes).buffer;
    if (value === undefined) return null;
    return (win as unknown as typeof globalThis).JSON.parse(JSON.stringify(value));
  };
  const deliver = (event: string, payload: unknown, to: string | null) => {
    for (const listener of [...listeners]) {
      if (listener.event !== event || (to !== null && listener.frame !== to)) continue;
      const win = frames.get(listener.frame) as HarnessWindow | undefined;
      if (!win) continue;
      state.delivered.push({ to: listener.frame, event, payload });
      const copy = intoRealm(win, payload);
      setTimeout(() => win.__TAURI_INTERNALS__?.runCallback(listener.handler, { event, id: listener.handler, payload: copy }), 0);
    }
  };
  let revision = 0;
  const announceAnnotations = () => {
    revision += 1;
    deliver("pdf-annotations-changed", { projectId: PROJECT, revision }, null);
    return revision;
  };

  const turnFile = () => {
    const list = units(state.undone);
    const undoneCount = list.filter((unit) => unit.state === "undone").length;
    const fileState = undoneCount === 0 ? "applied" : undoneCount === list.length ? "undone" : "partial";
    return { list, fileState };
  };
  const backend = (frame: string, cmd: string, args: Args, raw: unknown): unknown => {
    switch (cmd) {
      case "plugin:window|set_title":
        state.titles.push(String(args.value));
        return null;
      case "plugin:webview|set_webview_zoom":
        state.zoomed.push({ frame, value: Number(args.value) });
        return null;
      case "get_config":
        return { ai_provider: "openai", ai_model: "gpt-4.1", ai_keys: { openai: "sk-harness" } };
      case "agent_stream":
        return aiStream(frame, args);
      case "agent_run":
        return assistantTurn(frame, args);
      case "agent_tool_result":
        state.assistant.answer?.(String((args.output as Args | undefined)?.output ?? ""));
        return null;
      case "preview_owner_covered":
        state.covered.push({ frame, covered: args.covered === true });
        return null;
      case "agent_cancel":
        state.ai.cancel?.();
        return null;
      case "pick_save_path":
        return "/exports/angiogenesis-annotated.pdf";
      case "pdf_annotations_export":
        state.exported.push(args);
        return null;
      case "plugin:window|get_all_windows":
        return [MAIN, PREVIEW];
      case "plugin:window|set_focus":
        state.focused.push(String(args.label ?? frame));
        return null;
      case "plugin:window|close":
      case "plugin:window|destroy":
        state.closed.push(String(args.label ?? frame));
        return null;
      case "plugin:window|title":
        return "Angiogenesis";
      case "read_compiled_pdf":
        return state.compiled;
      case "compiled_html_preview_url":
        return state.pageUrl;
      case "list_font_components":
        return [];
      case "read_file":
        return state.current;
      case "agent_turn_status": {
        const { fileState } = turnFile();
        return { expired: false, files: [{ index: 0, state: fileState }] };
      }
      case "agent_turn_preview": {
        const { list, fileState } = turnFile();
        return {
          index: 0,
          path: "main.tex",
          change: "modified",
          before: state.sources.before,
          after: state.sources.after,
          binary: false,
          tooLarge: false,
          state: fileState,
          units: list,
        };
      }
      case "agent_turn_revert_units":
      case "agent_turn_redo_units": {
        const ids = (args.ids as string[]) ?? [];
        for (const id of ids) {
          if (cmd === "agent_turn_revert_units") state.undone.add(id);
          else state.undone.delete(id);
        }
        return { done: ids, skipped: [], projectState: { projectId: PROJECT, revision: 2 } };
      }
      case "pdf_review_decisions":
        return { version: 1, decisions: state.decisions };
      case "pdf_review_decide": {
        for (const change of (args.changes as { id: string; decision: string | null }[]) ?? []) {
          if (change.decision) state.decisions[change.id] = { decision: change.decision, at: Date.now() };
          else delete state.decisions[change.id];
        }
        return { version: 1, decisions: state.decisions };
      }
      case "pdf_review_stored":
        return {
          side: scenario === "task" ? "after" : "before",
          origin: "pinned",
          mainDocument: MAIN_DOC,
          roots: [],
          synctex: partialSync,
          size: state.stored.byteLength,
        };
      case "pdf_review_read_stored":
        return state.stored;
      case "pdf_review_keep_before":
        state.kept = bytesOf(raw);
        return null;
      case "pdf_review_read_before":
        if (!state.kept) throw new Error("no kept PDF");
        return state.kept;
      case "synctex_forward_lines":
        if (partialSync) return partialHits(scenario === "task" ? "before" : "after", (args.lines as number[]) ?? []);
        throw new Error("this harness has no SyncTeX for reviews, so the text mapper runs");
      case "pdf_review_forward":
        return partialHits(scenario === "task" ? "after" : "before", (args.lines as number[]) ?? []);
      case "synctex_forward":
        return state.forwardDelayMs > 0
          ? new Promise((resolve) => setTimeout(() => resolve(forwardHit(Number(args.line))), state.forwardDelayMs))
          : forwardHit(Number(args.line));
      case "synctex_inverse":
        return inverseHit(Number(args.page), Number(args.y));
      case "typst_sync_forward": {
        const request = args.request as Args;
        const { lines: _lines, ...rect } = forwardHit(Number(request.line));
        return rect;
      }
      case "typst_sync_forward_lines": {
        const request = args.request as Args;
        return (request.lines as number[]).map((line) => {
          const { lines: _lines, ...rect } = forwardHit(line);
          return rect;
        });
      }
      case "typst_sync_inverse": {
        const request = args.request as Args;
        return inverseHit(Number(request.page), Number(request.y));
      }
      case "synctex_map_line":
        return args.currentToCompiled
          ? mapLine(String(args.currentSource), String(args.compiledSource), Number(args.line))
          : mapLine(String(args.compiledSource), String(args.currentSource), Number(args.line));
      case "research_task_file_preview":
        return taskPreview(String(args.path), state.sources, state.taskApplied);
      case "pdf_review_build":
        return { ok: true, stored: backend(frame, "pdf_review_stored", args, raw), log: "" };
      case "pdf_annotations_list":
        return { items: state.annotations, readOnly: false, setAside: false, revision };
      case "pdf_annotations_add": {
        const inputs = (args.annotations as Args[]) ?? [];
        const base = state.annotations.length;
        const added = inputs.map(({ restore: _restore, ...input }, index) => annotation(input, base + index + 1));
        state.annotations = [...state.annotations, ...added];
        return { added, items: state.annotations, revision: announceAnnotations() };
      }
      case "pdf_annotations_update": {
        const updates = (args.updates as Args[]) ?? [];
        state.annotations = state.annotations.map((item) => {
          const update = updates.find((entry) => entry.id === item.id);
          if (!update) return item;
          const merged: Args = { ...item, ...update };
          for (const key of ["intent", "rationale", "category", "model", "decision", "applied"]) {
            if (merged[key] === null) delete merged[key];
          }
          return merged;
        });
        return { items: state.annotations, revision: announceAnnotations() };
      }
      case "pdf_annotations_delete": {
        const ids = (args.ids as string[]) ?? [];
        state.annotations = state.annotations.filter((item) => !ids.includes(String(item.id)));
        return { items: state.annotations, revision: announceAnnotations() };
      }
      default:
        return null;
    }
  };
  const findings = JSON.stringify([
    { path: MAIN_DOC, line: FIRST_LINE + 5, quote: "Oxygen diffuses only a short distance through tissue", comment: "Say how short.", replacement: "" },
    { path: MAIN_DOC, line: FIRST_LINE + 8, quote: "Blocking the signal can starve them", comment: "Cite a trial for this.", replacement: "" },
  ]);
  function aiStream(frame: string, args: Args): Promise<null> {
    const channel = args.onEvent as { id: number };
    const win = frames.get(frame) as HarnessWindow;
    const send = (index: number, message: Args) => win.__TAURI_INTERNALS__?.runCallback(channel.id, { index, message });
    state.ai.streams += 1;
    return new Promise((resolve) => {
      const settle = () => {
        state.ai.release = null;
        state.ai.cancel = null;
      };
      state.ai.release = () => {
        settle();
        send(0, { kind: "textDelta", text: findings });
        send(1, { kind: "runEnd" });
        resolve(null);
      };
      state.ai.cancel = () => {
        settle();
        state.ai.cancelled += 1;
        send(0, { kind: "runEnd" });
        resolve(null);
      };
      if (!state.ai.hold) setTimeout(() => state.ai.release?.(), 300);
    });
  }
  function assistantTurn(frame: string, args: Args): Promise<unknown> {
    const channel = args.onEvent as { id: number };
    const win = frames.get(frame) as HarnessWindow;
    let index = 0;
    const send = (message: Args) => win.__TAURI_INTERNALS__?.runCallback(channel.id, { index: index++, message });
    const { page } = state.assistant;
    const request = args.request as { messages?: { content?: unknown }[] };
    state.assistant.asked.push(JSON.stringify(request?.messages?.at(-1)?.content ?? ""));
    const usage = { input: 12, output: 8 };
    return new Promise((resolve) => {
      state.assistant.answer = (output) => {
        state.assistant.answer = null;
        state.assistant.toolOutput = output;
        let said = output;
        try {
          const parsed = JSON.parse(output) as { note?: string; error?: string };
          said = parsed.note ?? parsed.error ?? output;
        } catch {
          said = output;
        }
        const text = `I asked for page ${page}. ${said}`;
        send({ kind: "stepStart", step: 2 });
        send({ kind: "textDelta", text });
        send({ kind: "usage", usage });
        send({ kind: "done", stopReason: "end_turn" });
        send({ kind: "runEnd" });
        resolve({ text, usage, steps: 2, stopped_at_cap: false, error: null });
      };
      const call = JSON.stringify({ page });
      send({ kind: "stepStart", step: 1 });
      send({ kind: "toolCallStart", id: "reveal", name: "show_location" });
      send({ kind: "toolCallEnd", id: "reveal", arguments: call });
      send({ kind: "toolRequest", id: "tool-1-1-reveal", name: "show_location", arguments: call });
    });
  }
  const router: Router = {
    state,
    releaseAi: () => state.ai.release?.(),
    emit: (to, event, payload) => deliver(event, payload, to),
    register: (label, win) => {
      frames.set(label, win);
    },
    invoke: async (frame, cmd, rawArgs, _options) => {
      const args = (rawArgs && typeof rawArgs === "object" && !bytesOf(rawArgs) ? rawArgs : {}) as Args;
      state.calls.push({ frame, cmd });
      if (frame === PREVIEW && !cmd.startsWith("plugin:") && !previewCommands.has(cmd)) {
        state.refused.push(cmd);
        throw new Error(`${cmd} isn't available in the ${PREVIEW} window.`);
      }
      const win = frames.get(frame) as Window;
      switch (cmd) {
        case "plugin:event|listen":
          listeners.push({ frame, event: String(args.event), handler: Number(args.handler) });
          return args.handler;
        case "plugin:event|unlisten": {
          const index = listeners.findIndex((entry) => entry.frame === frame && entry.handler === Number(args.eventId));
          if (index >= 0) listeners.splice(index, 1);
          return null;
        }
        case "plugin:event|emit":
          deliver(String(args.event), args.payload, null);
          return null;
        case "plugin:event|emit_to":
          deliver(String(args.event), args.payload, String((args.target as Args).label));
          return null;
      }
      return intoRealm(win, await backend(frame, cmd, args, rawArgs));
    },
  };
  (window as HarnessWindow).__twoWindow = router;
  let recompiles = 0;
  Object.assign(window, {
    __recompiled: async () => {
      recompiles += 1;
      const next = await makePdf("after", recompiles === 1 ? " (recompiled)" : ` (recompiled) #${recompiles}`);
      state.compiled = next;
      return { bytes: Array.from(next), outputId: fingerprintCompileOutput(next), revision: recompiles + 1 };
    },
  });
  const checkpoint = {
    version: 1,
    projectId: PROJECT,
    mainDocument: MAIN_DOC,
    projectRevision: 2,
    requestGeneration: 1,
    outputKind: "standard",
    producerId: "two-window-harness",
    outputRevision: 1,
    outputId: fingerprintCompileOutput(state.compiled),
    completedAt: 1,
  };
  const previewState = {
    projectStateRevision: 0,
    identity: { projectId: PROJECT, mainDocument: MAIN_DOC, projectRevision: 2, requestGeneration: 1 },
    status: "success",
    checkpoint,
  };
  const root = document.getElementById("root");
  if (!root) throw new Error("harness root is missing");
  root.style.cssText = "display:flex;gap:8px;align-items:flex-start;padding:8px;background:#888";
  const frame = (name: string, src: string, frameWidth: number) => {
    const element = document.createElement("iframe");
    element.name = name;
    element.dataset.frame = name;
    element.src = src;
    element.style.cssText = `width:${frameWidth}px;height:860px;border:0;background:white;flex:none`;
    root.appendChild(element);
    return element;
  };
  const shared = `scenario=${scenario}&theme=${theme}&sync=${partialSync ? "partial" : "full"}&pane=${docked ? "1" : "0"}&parity=${parity ? "1" : "0"}&keep=${kept ? "1" : "0"}&start=${start}`;
  frame("main", `/e2e/preview-two-window-harness.html?role=main&${shared}&checkpoint=${encodeURIComponent(JSON.stringify(checkpoint))}`, Number(query.get("mw") ?? "620"));
  const previewQuery = new URLSearchParams({
    role: "preview",
    view: "preview",
    project: PROJECT,
    owner: MAIN,
    scenario,
    theme,
    ...(start === "pdf" || start === "image" ? { state: JSON.stringify(previewState) } : {}),
  });
  frame("preview", `/e2e/preview-two-window-harness.html?${previewQuery.toString()}`, width);
  document.body.dataset.fixtureState = "mounted";
}

function bootFrame(label: string): Router {
  mockWindows(label);
  const win = window as HarnessWindow;
  win.isTauri = true;
  mockIPC(() => null);
  const router = (window.parent as HarnessWindow).__twoWindow;
  if (!router) throw new Error("the harness page has no router");
  router.register(label, window);
  const internals = win.__TAURI_INTERNALS__;
  if (!internals) throw new Error("the Tauri mocks did not install");
  internals.invoke = (cmd: string, args: unknown, options?: { headers?: Record<string, string> }) =>
    router.invoke(label, cmd, args, options);
  if (query.get("theme") === "dark") document.documentElement.classList.add("dark");
  Object.assign(window, { confirm: async () => false });
  // Chromium clears a frame's focused element when a sibling frame takes the keyboard. Each real window keeps its own.
  let kept: Element | null = null;
  document.addEventListener("focusout", (event) => { kept = event.target as Element; }, true);
  const active = Object.getOwnPropertyDescriptor(Document.prototype, "activeElement");
  Object.defineProperty(document, "activeElement", {
    get: () => (kept?.isConnected && !document.hasFocus() ? kept : active?.get?.call(document)),
  });
  return router;
}

async function mainFrame() {
  const router = bootFrame(MAIN);
  await import("/packages/preview/src/polyfills");
  await import("/src/styles/globals.css");
  const { prepareHarnessI18n } = await import("./harness-i18n");
  await prepareHarnessI18n();
  const [
    React,
    { createRoot },
    { EditorState },
    { EditorView },
    { setEditorView },
    { LATEX_ENGINE },
    { useFilesStore },
    { useCompileStore },
    { useProjectAnalysisStore },
    { usePreviewDetachedStore },
    { useChatsStore },
    { useResearchTasksStore },
    { useAgentHandoffStore },
    { useShortcutStore, matchesShortcut },
    { startPreviewWorkspaceBridge },
    { openPdfReview },
    { forwardFromCursor, goToSyncTex },
    { PreviewPane },
    { EditorContextMenu },
    { useCommentsRail },
    { useSettingsStore },
    { Toaster },
    { AppZoom },
    { installStorageSync },
    { openZenCompileLog },
    { ThemeProvider },
    { CommandPalette },
    { ConfirmHost },
    { askInApp },
    { TaskReviewTab },
    { useTaskReview },
    { loadNamespace },
  ] = await Promise.all([
    import("react"),
    import("react-dom/client"),
    import("@codemirror/state"),
    import("@codemirror/view"),
    import("/src/components/editor/cm/controller"),
    import("/src/lib/document-engine"),
    import("/src/store/files"),
    import("/src/store/compile"),
    import("/src/store/project-analysis"),
    import("/src/store/preview-detached"),
    import("/src/store/chats"),
    import("/src/store/research-tasks"),
    import("/src/store/agent-handoff"),
    import("/src/store/shortcuts"),
    import("/src/lib/preview-workspace"),
    import("/src/features/pdf-review/open"),
    import("/src/features/synctex"),
    import("/src/components/preview/PreviewPane"),
    import("/src/components/editor/EditorContextMenu"),
    import("/src/components/collab/comments-rail"),
    import("/src/store/settings"),
    import("/src/components/ui/sonner"),
    import("/src/lib/app-zoom"),
    import("/src/lib/storage-sync"),
    import("/src/lib/zen-mode"),
    import("/src/lib/theme"),
    import("/src/components/layout/CommandPalette"),
    import("/src/components/ui/confirm-host"),
    import("/src/store/confirm-dialog"),
    import("/src/components/research/tasks/review/TaskReviewTab"),
    import("/src/components/research/tasks/review/use-task-review"),
    import("/src/i18n"),
  ]);
  await Promise.all([loadNamespace("researchTools"), loadNamespace("annotations")]);
  installStorageSync();
  const checkpoint = JSON.parse(query.get("checkpoint") ?? "{}");
  const engine =
    scenario === "typst"
      ? {
          ...LATEX_ENGINE,
          id: "typst",
          label: "Typst",
          source_format: "typst",
          main_document: "main.typ",
          source_extensions: ["typ"],
        }
      : LATEX_ENGINE;
  const compiledText = router.state.current;
  const openFile = (content: string) => ({
    [MAIN_DOC]: { path: MAIN_DOC, content, savedContent: content, dirty: false },
  });
  useProjectAnalysisStore.getState().activateProject({ projectId: PROJECT, projectRevision: 2, languageServiceGeneration: 0 });
  useFilesStore.setState({
    projectId: PROJECT,
    projectName: "Angiogenesis",
    projectKind: "",
    mainDoc: MAIN_DOC,
    engine: engine as never,
    engineLoaded: true,
    activePath: MAIN_DOC,
    tree: [{ path: MAIN_DOC, name: MAIN_DOC, is_dir: false, children: [] }] as never,
    files: openFile(compiledText) as never,
    runExternalProjectMutation: (async (_projectId: string, action: (generation: number) => Promise<unknown>) => action(1)) as never,
  });
  const bytes = new Uint8Array(router.state.compiled);
  useCompileStore.setState({
    status: "success",
    phase: "idle",
    pdfBytes: bytes,
    errors: [],
    log: "",
    failureReason: null,
    lastAttemptIdentity: null,
    lastCompileCheckpoint: checkpoint,
    compiledSources: { fsEpoch: 0, texts: { [MAIN_DOC]: compiledText } },
  });
  usePreviewDetachedStore.setState({ projectId: docked ? null : PROJECT });
  if (start === "image") useFilesStore.setState({ projectKind: "image" });
  if (start === "compiling") {
    useCompileStore.setState({ status: "compiling", phase: "building", pdfBytes: null, lastCompileCheckpoint: null, compiledSources: null });
  }
  if (start === "failed") {
    useCompileStore.setState({
      status: "error",
      pdfBytes: null,
      lastCompileCheckpoint: null,
      compiledSources: null,
      failureReason: "The compile stopped at line 4: Undefined control sequence.",
      log: "! Undefined control sequence.\nl.4 \\foo",
      errors: [{ kind: "error", message: "Undefined control sequence.", file: MAIN_DOC, line: 4, explanation: "LaTeX does not recognize this command.", log_excerpt: "! Undefined control sequence.\nl.4 \\foo" } as never],
      offer: { kind: "engine-gap", projectId: PROJECT, findings: [] },
    });
  }
  if (start === "partial") {
    useCompileStore.setState({
      status: "error",
      pdfBytes: null,
      lastCompileCheckpoint: null,
      compiledSources: null,
      lastAttemptIdentity: { projectId: PROJECT, mainDocument: MAIN_DOC, projectRevision: 2, requestGeneration: 1 },
      partialOutput: {
        bytes,
        checkpoint: { ...checkpoint, outputKind: "partial", outputRevision: 0 },
        sources: { fsEpoch: 0, texts: { [MAIN_DOC]: compiledText } } as never,
      },
      failureReason: "The compile finished with errors.",
      log: "! LaTeX Error: Unicode character \u0627 (U+0627)\n               not set up for use with LaTeX.",
      errors: [{ kind: "error", message: "Unicode character \u0627 (U+0627) not set up for use with LaTeX.", file: MAIN_DOC, line: 4 } as never],
    });
  }
  if (start === "html") {
    useFilesStore.setState({
      mainDoc: "report.qmd",
      activePath: "report.qmd",
      engine: { ...LATEX_ENGINE, id: "quarto", label: "Quarto", notebook_output: "html", allow_shell_escape: false } as never,
      tree: [{ path: "report.qmd", name: "report.qmd", is_dir: false, children: [] }] as never,
    });
    useCompileStore.setState({
      pdfBytes: null,
      lastCompileCheckpoint: null,
      compiledSources: null,
      htmlOutput: { projectId: PROJECT, mainDocument: "report.qmd", path: "report.html", builtAt: 7 },
    });
  }
  useCommentsRail.setState({ visible: true, canCompose: true, request: null });
  const turnChanges = (snapshotId: string) => ({
    snapshotId,
    files: [CHANGED_FILE],
    moreFiles: 0,
    skipped: [],
    overlapped: false,
    unavailable: null,
  });
  useChatsStore.setState((current) => ({
    live: {
      ...current.live,
      "chat-1": [
        { role: "user", content: "Draft the introduction", createdAt: 1 },
        { role: "assistant", content: "Drafted it.", createdAt: 2, turnChanges: turnChanges("snap-0") },
        { role: "user", content: "Tighten it", createdAt: 3 },
        { role: "assistant", content: "Tightened.", createdAt: 4, turnChanges: turnChanges("snap-1") },
      ],
    },
  }) as never);
  const applied: unknown[] = [];
  const finished = new Set<(paths: string[]) => void>();
  useResearchTasksStore.setState({
    projectId: PROJECT,
    applyTask: (async (taskId: string, paths: string[], chosen?: Record<string, string[]>) => {
      applied.push({ taskId, paths, units: chosen ?? {} });
      router.state.taskApplied = paths;
      for (const finish of finished) finish(paths);
      return { id: taskId } as never;
    }) as never,
  });
  let recompileCalls = 0;
  if (parity) {
    useCompileStore.setState({
      recompile: (async () => {
        recompileCalls += 1;
      }) as never,
    });
  }
  await startPreviewWorkspaceBridge();
  const task = {
    id: "task-1",
    projectId: PROJECT,
    title: "Tighten the introduction",
    status: "awaiting_review",
    executionGeneration: 2,
    recordDir: TASK_RECORD,
    sourceRevision: null,
    isolation: null,
    review: null as { selectedPaths: string[]; appliedAt: number; projectMutationGeneration: number } | null,
    result: {
      summary: "Tightened the introduction.",
      changedFiles: TASK_FILES.map((file) => ({
        path: file.path,
        kind: file.path === "main.tex" ? "modified" : "added",
        beforeSha256: file.path === "main.tex" ? "before-main" : null,
        afterSha256: file.path === "main.tex" ? "after-main" : `after-${file.path}`,
        beforeSize: null,
        afterSize: file.text?.length ?? file.size,
      })),
      artifacts: [],
      nativeSessionId: null,
      inputTokens: null,
      outputTokens: null,
    },
  };
  let view: InstanceType<typeof EditorView> | null = null;
  const setText = (text: string) => {
    if (!view) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    useFilesStore.setState({ files: openFile(text) as never });
  };
  const harness = {
    openTurn: (snapshotId = "snap-1") =>
      openPdfReview({ kind: "turn", projectId: PROJECT, snapshotId, files: [CHANGED_FILE as never], conversation: { kind: "chat", chatId: "chat-1" } }),
    openTask: () => openPdfReview({ kind: "task", task: task as never }),
    review: async () => (await import("/src/features/pdf-review/store")).usePdfReviewStore.getState().session,
    patchReview: async (patch: Record<string, unknown>, changePatch?: Record<string, unknown>) => {
      const { usePdfReviewStore } = await import("/src/features/pdf-review/store");
      usePdfReviewStore.getState().patch((current) => ({
        ...patch,
        changes: changePatch ? current.changes.map((change) => (change.key === current.activeKey ? { ...change, ...changePatch } : change)) : current.changes,
      }));
    },
    handoff: () => useAgentHandoffStore.getState().pendingPrompt,
    enginePickerOpen: async () => (await import("/src/store/engine-picker")).useEnginePickerStore.getState().open,
    recompiles: () => recompileCalls,
    handoffContext: () => useAgentHandoffStore.getState().pendingContext.map((item) => item.label),
    commentRequest: () => useCommentsRail.getState().request,
    setCommentColor: (color: string) => useSettingsStore.getState().setCommentColor(color as never),
    setPreset: (mode: "light" | "dark", id: string) => useSettingsStore.getState().setAppTheme(mode, id),
    annotationsHere: async () => (await import("/src/store/pdf-annotations")).usePdfAnnotationsStore.getState().items.length,
    applied: () => applied,
    detached: () => usePreviewDetachedStore.getState().projectId,
    dockBack: () => usePreviewDetachedStore.setState({ projectId: null }),
    detach: () => usePreviewDetachedStore.setState({ projectId: PROJECT }),
    caret: () => {
      if (!view) return null;
      const head = view.state.selection.main;
      const line = view.state.doc.lineAt(head.head);
      return { line: line.number, selected: view.state.sliceDoc(head.from, head.to) };
    },
    placeCaret: (line: number, word: string) => {
      if (!view) return;
      const target = view.state.doc.line(line);
      const at = target.from + Math.max(0, target.text.indexOf(word));
      view.dispatch({ selection: { anchor: at } });
      view.focus();
    },
    forward: () => forwardFromCursor(),
    goToPdf: () => goToSyncTex(),
    recompile: async () => {
      const next = await (
        window.parent as unknown as { __recompiled: () => Promise<{ bytes: number[]; outputId: string; revision: number }> }
      ).__recompiled();
      const nextCheckpoint = {
        ...checkpoint,
        requestGeneration: next.revision,
        outputRevision: next.revision,
        outputId: next.outputId,
        completedAt: next.revision,
      };
      useCompileStore.setState({ status: "success", pdfBytes: new Uint8Array(next.bytes), lastCompileCheckpoint: nextCheckpoint });
      return nextCheckpoint;
    },
    compiling: () => useCompileStore.setState({ status: "compiling", errors: [] }),
    settled: () => useCompileStore.setState({ status: "success", compileTimeMs: 1234, errors: [{ kind: "warning", message: "Overfull \\hbox", file: MAIN_DOC, line: 4 } as never] }),
    appendLog: (text: string) => useCompileStore.setState((current) => ({ log: `${current.log}${text}` })),
    resetLog: (text: string) => useCompileStore.setState({ log: text }),
    flags: () => {
      const settings = useSettingsStore.getState();
      return {
        paletteOpen: settings.paletteOpen,
        searchOpen: settings.searchOpen,
        hotkeysOpen: settings.hotkeysOpen,
        showTree: settings.showTree,
        appZoom: settings.appZoom,
      };
    },
    zenLog: () => openZenCompileLog(),
    ask: async (page: number) => {
      router.state.assistant.page = page;
      const [{ runAgentHarness }, { createOleaflyTools }] = await Promise.all([
        import("/src/components/ai/agent-turn"),
        import("/src/lib/ai-tools"),
      ]);
      let reply = "";
      const results: unknown[] = [];
      const quiet = () => {};
      await runAgentHarness({
        system: "You are the research assistant.",
        messages: [{ role: "user", content: `Show me page ${page} of the PDF.` }],
        tools: createOleaflyTools() as never,
        signal: new AbortController().signal,
        projectId: PROJECT,
        handlers: {
          onThinking: quiet,
          onText: (chunk: string) => {
            reply += chunk;
          },
          onReasoningStart: quiet,
          onReasoningDelta: quiet,
          onReasoningEnd: quiet,
          onToolCall: quiet,
          onToolResult: (result: { output: unknown }) => results.push(result.output),
          onUsage: quiet,
          onStep: quiet,
          onRetry: quiet,
          onSubagentUpdate: quiet,
        },
      });
      return { reply, results, toolOutput: router.state.assistant.toolOutput };
    },
    confirm: () => {
      void askInApp({ message: "Discard the draft?" });
    },
    forwardDelay: (ms: number) => {
      router.state.forwardDelayMs = ms;
    },
    makeStale: () => {
      setText(`% a note added after the compile\n${compiledText}`);
      useProjectAnalysisStore.getState().activateProject({ projectId: PROJECT, projectRevision: 3, languageServiceGeneration: 0 });
    },
  };
  Object.assign(window, { __main: harness });

  function TaskReview({ current }: Readonly<{ current: typeof task }>) {
    const review = useTaskReview({
      task: current as never,
      open: true,
      onApply: async (paths, chosen) => {
        await useResearchTasksStore.getState().applyTask(current.id, paths, chosen);
      },
    });
    return (
      <div data-testid="task-review" className="flex h-[30rem] shrink-0 flex-col overflow-hidden border-b">
        <TaskReviewTab
          task={current as never}
          review={review}
          busy={false}
          onAccept={async () => {}}
          onCancelPlan={() => {}}
          onDiscard={() => {}}
          onReviewPdf={() => void openPdfReview({ kind: "task", task: current as never })}
          evidence={null}
        />
      </div>
    );
  }

  function TaskPanel() {
    const [current, setCurrent] = React.useState(task);
    React.useEffect(() => {
      const finish = (paths: string[]) =>
        setCurrent((value) => ({ ...value, status: "completed", review: { selectedPaths: paths, appliedAt: 2, projectMutationGeneration: 3 } }));
      finished.add(finish);
      return () => {
        finished.delete(finish);
      };
    }, []);
    return <TaskReview key={current.status} current={current} />;
  }

  function MainHarness() {
    const host = React.useRef<HTMLDivElement>(null);
    const detached = usePreviewDetachedStore((current) => current.projectId === PROJECT);
    React.useEffect(() => {
      if (!host.current) return;
      const created = new EditorView({ state: EditorState.create({ doc: compiledText }), parent: host.current });
      view = created;
      setEditorView(created);
      return () => {
        created.destroy();
        view = null;
      };
    }, []);
    React.useEffect(() => {
      const onKey = (event: KeyboardEvent) => {
        if (!matchesShortcut(event, useShortcutStore.getState().bindings.forwardSync)) return;
        event.preventDefault();
        void forwardFromCursor();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, []);
    return (
      <div className="flex h-screen flex-col bg-background text-foreground" data-testid="main-window">
        <div className="flex gap-2 border-b p-2 text-xs">
          <button type="button" className="rounded border px-2 py-1" data-testid="open-turn-review" onClick={() => void harness.openTurn()}>
            Review on PDF
          </button>
          <button type="button" className="rounded border px-2 py-1" data-testid="open-task-review" onClick={() => void harness.openTask()}>
            Review task
          </button>
          <button type="button" className="rounded border px-2 py-1" data-testid="go-to-pdf" onClick={() => goToSyncTex()}>
            Go to PDF
          </button>
        </div>
        {scenario === "task" ? <TaskPanel /> : null}
        <div className={`${docked || parity || kept ? "h-24 shrink-0" : "min-h-0 flex-1"} border-b`}>
          <EditorContextMenu>
            <div ref={host} data-testid="main-editor" className="h-full overflow-auto font-mono text-xs" />
          </EditorContextMenu>
        </div>
        {detached && !parity ? (
          <p data-testid="main-detached-note" className="p-2 text-xs text-muted-foreground">
            The PDF is in its own window.
          </p>
        ) : null}
        {kept && !parity ? (
          <div className="min-h-0 flex-1" hidden={detached}>
            <PreviewPane active={!detached} />
          </div>
        ) : null}
        {(!detached || parity) && !kept ? (
          <div className={docked || parity ? "min-h-0 flex-1" : "h-96"}>
            <PreviewPane />
          </div>
        ) : null}
        <Toaster />
        <AppZoom />
        <ThemeProvider>
          <CommandPalette />
        </ThemeProvider>
        <ConfirmHost />
      </div>
    );
  }

  const root = document.getElementById("root");
  if (!root) throw new Error("main frame root is missing");
  createRoot(root).render(<MainHarness />);
  document.body.dataset.fixtureState = "mounted";
}

async function previewFrame() {
  bootFrame(PREVIEW);
  await import("/packages/preview/src/polyfills");
  await import("/src/styles/globals.css");
  const { prepareHarnessI18n } = await import("./harness-i18n");
  await prepareHarnessI18n();
  const [
    { createRoot },
    { PreviewWindow },
    { Toaster },
    { Announcer },
    { ConfirmHost },
    { ThemeProvider },
    { AppAppearance },
    { installStorageSync },
    { AppZoom },
  ] = await Promise.all([
    import("react-dom/client"),
    import("/src/components/preview/PreviewWindow"),
    import("/src/components/ui/sonner"),
    import("/src/components/ui/announcer"),
    import("/src/components/ui/confirm-host"),
    import("/src/lib/theme"),
    import("/src/lib/app-appearance"),
    import("/src/lib/storage-sync"),
    import("/src/lib/app-zoom"),
  ]);
  installStorageSync();
  const root = document.getElementById("root");
  if (!root) throw new Error("preview frame root is missing");
  createRoot(root).render(
    <ThemeProvider>
      <AppZoom />
      <AppAppearance />
      <PreviewWindow />
      <Toaster />
      <Announcer />
      <ConfirmHost />
    </ThemeProvider>,
  );
  document.body.dataset.fixtureState = "mounted";
}

try {
  if (role === "main") await mainFrame();
  else if (role === "preview") await previewFrame();
  else if (role === "page") {
    document.body.style.cssText = "font:16px system-ui;padding:24px;margin:0;background:#fff;color:#111";
    document.body.innerHTML = "<h1>Angiogenesis report</h1><p>Built as a web page from report.qmd.</p>";
  }
  else await parentPage();
} catch (error) {
  document.body.dataset.fixtureState = "error";
  document.body.dataset.fixtureError = String(error instanceof Error ? (error.stack ?? error.message) : error);
  throw error;
}
