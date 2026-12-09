import type { DelegationTarget } from "@/lib/agent-mentions";
import { normalizeMentionPath } from "@/lib/composer-tokens";
import { basename } from "@/lib/path-utils";
import { isSubsequence } from "./composer/composer-input";

export interface MentionEntry {
  path: string;
  isDir: boolean;
}

interface FileMentionSelection extends MentionEntry {
  kind: "file";
  text: string;
}

export interface MentionAgent {
  id: string;
  label: string;
  detail: string;
}

interface AgentMentionSelection {
  kind: "agent";
  target: MentionAgent;
  text: string;
}

export type MentionSelection = FileMentionSelection | AgentMentionSelection;

const MENTION_MENU_LIMIT = 12;
const AGENT_MENTION_LIMIT = 8;

const SKIPPED_SEGMENTS = new Set([".git", ".oleafly", "node_modules", ".DS_Store"]);

export function buildMentionEntries(
  tree: readonly { path: string; is_dir: boolean }[],
): MentionEntry[] {
  const entries: MentionEntry[] = [];
  for (const entry of tree) {
    const path = normalizeMentionPath(entry.path);
    if (!path) continue;
    if (path.split("/").some((segment) => SKIPPED_SEGMENTS.has(segment))) continue;
    entries.push({ path, isDir: entry.is_dir });
  }
  entries.sort((left, right) => left.path.localeCompare(right.path));
  return entries;
}

export function filterMentionEntries(
  entries: readonly MentionEntry[],
  query: string,
  limit = MENTION_MENU_LIMIT,
): MentionEntry[] {
  const needle = query.trim().toLocaleLowerCase();
  const ranked: { entry: MentionEntry; rank: number }[] = [];
  for (const entry of entries) {
    const path = entry.path.toLocaleLowerCase();
    if (needle) {
      if (!isSubsequence(path, needle)) continue;
      ranked.push({
        entry,
        rank: basename(path).startsWith(needle) ? 0 : 1,
      });
      continue;
    }
    ranked.push({ entry, rank: 0 });
  }
  ranked.sort((left, right) => {
    if (left.rank !== right.rank) return left.rank - right.rank;
    if (left.entry.path.length !== right.entry.path.length) {
      return left.entry.path.length - right.entry.path.length;
    }
    return left.entry.path.localeCompare(right.entry.path);
  });
  return ranked.slice(0, limit).map((item) => item.entry);
}

export function filterAgentTargets<T extends MentionAgent = DelegationTarget>(
  targets: readonly T[],
  query: string,
  limit = AGENT_MENTION_LIMIT,
): T[] {
  const needle = query.trim().toLocaleLowerCase();
  const matches = needle
    ? targets.filter((target) =>
        `${target.id} ${target.label} ${target.detail}`.toLocaleLowerCase().includes(needle),
      )
    : [...targets];
  return matches.slice(0, limit);
}
