import type { PathResolver, PathTarget } from "@/components/ui/path-resolver";
import type { ResearchChatActions } from "@/lib/chat-activity";
import { displayPath } from "@/lib/display-path";
import { basename, trimTrailingSeparators, withoutVerbatimPrefix } from "@/lib/path-utils";
import type { FileEntry } from "@/lib/tauri";

export interface ChatPathResolverInput {
  readonly tree: readonly FileEntry[];
  readonly projectRoot: string | null;
  readonly openFile?: ResearchChatActions["openArtifact"];
  readonly revealFolder?: (path: string) => void;
}

interface TreeIndex {
  readonly byPath: ReadonlyMap<string, FileEntry>;
  readonly byName: ReadonlyMap<string, FileEntry | null>;
}

const ABSOLUTE = /^(?:[\\/]|[A-Za-z]:[\\/]|~(?:[\\/]|$))/;

function slashed(path: string): string {
  return path.replaceAll("\\", "/");
}

function indexTree(tree: readonly FileEntry[]): TreeIndex {
  const byPath = new Map<string, FileEntry>();
  const byName = new Map<string, FileEntry | null>();
  for (const entry of tree) {
    const path = trimTrailingSeparators(slashed(entry.path));
    if (!path) continue;
    byPath.set(path, entry);
    if (entry.is_dir) continue;
    const name = basename(path);
    byName.set(name, byName.has(name) ? null : entry);
  }
  return { byPath, byName };
}

function insideRoot(path: string, root: string): string | null {
  const base = trimTrailingSeparators(slashed(withoutVerbatimPrefix(root)));
  if (!base) return null;
  const windows = /^[A-Za-z]:/.test(base);
  const head = path.slice(0, base.length);
  const same = windows ? head.toLowerCase() === base.toLowerCase() : head === base;
  if (!same || path.charAt(base.length) !== "/") return null;
  return path.slice(base.length + 1);
}

function relativeOf(text: string, projectRoot: string | null): string | null {
  const path = trimTrailingSeparators(slashed(text.trim()));
  if (!path) return null;
  if (!ABSOLUTE.test(path)) return path.replace(/^(?:\.\/)+/, "");
  if (!projectRoot) return null;
  return insideRoot(path, projectRoot) ?? insideRoot(path, displayPath(projectRoot));
}

function absoluteOf(path: string, projectRoot: string | null): string | undefined {
  if (!projectRoot) return undefined;
  const root = trimTrailingSeparators(projectRoot, { keepRoot: true });
  const separator = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  const tail = separator === "\\" ? path.replaceAll("/", "\\") : path;
  return root.endsWith(separator) ? `${root}${tail}` : `${root}${separator}${tail}`;
}

export function createChatPathResolver({
  tree,
  projectRoot,
  openFile,
  revealFolder,
}: ChatPathResolverInput): PathResolver {
  let index: TreeIndex | null = null;
  return {
    resolve(text) {
      const relative = relativeOf(text, projectRoot);
      if (!relative) return null;
      index ??= indexTree(tree);
      const entry =
        index.byPath.get(relative) ?? (relative.includes("/") ? undefined : index.byName.get(relative)) ?? null;
      if (!entry) return null;
      const path = trimTrailingSeparators(slashed(entry.path));
      return {
        path,
        kind: entry.is_dir ? "folder" : "file",
        absolutePath: absoluteOf(path, projectRoot),
      } satisfies PathTarget;
    },
    open(target) {
      if (target.kind === "folder") {
        revealFolder?.(target.path);
        return;
      }
      void Promise.resolve(openFile?.({ scope: "project", path: target.path })).catch(() => undefined);
    },
  };
}
