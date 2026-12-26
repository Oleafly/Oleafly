import { setBookmarkHost } from "@oleafly/editor";
import { create } from "zustand";
import { getEditorView } from "@/components/editor/cm/controller";
import { isRecord } from "@/lib/is-record";
import { readJson, writeJson } from "@/lib/local-storage";
import { openProjectLocation } from "@/lib/open-location";
import { useFilesStore } from "@/store/files";

type Bookmarks = Readonly<Record<string, readonly number[]>>;

const PREFIX = "oleafly.bookmarks.";
const MAX_LINES = 500;

function cleaned(raw: unknown): Bookmarks {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).flatMap(([path, lines]) => {
      if (!Array.isArray(lines)) return [];
      const valid = lines.filter((line): line is number => Number.isInteger(line) && line > 0).slice(0, MAX_LINES);
      return valid.length > 0 ? [[path, valid]] : [];
    }),
  );
}

interface BookmarkState {
  projectId: string | null;
  marks: Bookmarks;
}

export const useBookmarks = create<BookmarkState>(() => ({ projectId: null, marks: {} }));

function current(): Bookmarks {
  const { projectId } = useFilesStore.getState();
  const state = useBookmarks.getState();
  if (state.projectId === projectId) return state.marks;
  const marks = projectId ? readJson<Bookmarks>(PREFIX + projectId, {}, cleaned) : {};
  useBookmarks.setState({ projectId, marks });
  return marks;
}

function store(marks: Bookmarks): void {
  const { projectId } = useFilesStore.getState();
  if (!projectId) return;
  useBookmarks.setState({ projectId, marks });
  writeJson(PREFIX + projectId, marks);
}

function save(path: string, lines: readonly number[]): void {
  const { [path]: _, ...others } = current();
  store(lines.length > 0 ? { ...others, [path]: lines.slice(0, MAX_LINES) } : others);
}

function otherFile(path: string, direction: 1 | -1): boolean {
  const marks = current();
  const exists = new Set(useFilesStore.getState().tree.map((entry) => entry.path));
  const paths = Object.keys(marks).filter((other) => other === path || exists.has(other)).sort((left, right) => left.localeCompare(right));
  const others = paths.filter((other) => other !== path);
  if (others.length === 0) return false;
  const after = direction === 1 ? others.find((other) => other > path) : others.filter((other) => other < path).at(-1);
  const target = after ?? (direction === 1 ? others[0] : others[others.length - 1]);
  const line = direction === 1 ? marks[target][0] : marks[target][marks[target].length - 1];
  void openProjectLocation({ path: target, line });
  return true;
}

export function hasBookmarks(): boolean {
  return Object.keys(current()).length > 0;
}

export function removeAllBookmarks(): void {
  store({});
  const view = getEditorView();
  if (view) void import("@oleafly/editor").then(({ showBookmarkAgain }) => showBookmarkAgain(view));
}

setBookmarkHost({
  path: () => useFilesStore.getState().activePath,
  lines: (path) => current()[path] ?? [],
  save,
  otherFile,
});
