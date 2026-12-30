import { basename } from "@/lib/path-utils";
import type { ProjectIndex, Sym } from "./types";

export interface OutlineItem {
  level: number;
  title: string;
  line: number;
  file: string;
  kind: "section" | "file";
  from: number;
  to: number;
}

export type SectionHeading = Pick<OutlineItem, "level" | "title" | "line">;

export function ancestorsAtLine<Heading extends Pick<OutlineItem, "level" | "line">>(
  headings: readonly Heading[],
  line: number,
): Heading[] {
  const stack: Heading[] = [];
  for (const heading of headings) {
    if (heading.line > line) break;
    let top = stack.at(-1);
    while (top && top.level >= heading.level) {
      stack.pop();
      top = stack.at(-1);
    }
    stack.push(heading);
  }
  return stack;
}

export interface ExtraOutlineSection {
  readonly level: number;
  readonly title: string;
  readonly line: number;
  readonly from: number;
  readonly to: number;
}

/**
 * The files whose macros reach a viewer's headings. Two revisions can define
 * the same macro differently, and one must not render with the other's.
 */
export function outlineSources(
  texts: Readonly<Record<string, string>>,
  index: ProjectIndex,
  viewer: string | null | undefined,
): Readonly<Record<string, string>> {
  const scope = index.unitScope;
  if (!scope || !viewer) return texts;
  const entries = Object.entries(texts).filter(([file]) => scope.reaches(viewer, file));
  // The last definition wins, so the viewer's own document goes last.
  return Object.fromEntries([
    ...entries.filter(([file]) => !scope.sharesScope(viewer, file)),
    ...entries.filter(([file]) => scope.sharesScope(viewer, file)),
  ]);
}

export interface IncludeStep {
  readonly file: string;
  readonly from: number;
}

export interface OutlineWalk {
  readonly items: OutlineItem[];
  readonly trails: (readonly IncludeStep[])[];
}

export function outlineWalk(
  index: ProjectIndex,
  rootFile: string,
  extraSections?: (file: string) => readonly ExtraOutlineSection[],
): OutlineWalk {
  const items: OutlineItem[] = [];
  const trails: (readonly IncludeStep[])[] = [];
  const visited = new Set<string>();

  const walk = (file: string, trail: readonly IncludeStep[]) => {
    if (trail.length > 8 || visited.has(file)) return;
    visited.add(file);

    const extra: Sym[] = (extraSections?.(file) ?? []).map((section) => ({
      kind: "section",
      name: section.title,
      file,
      line: section.line,
      from: section.from,
      to: section.to,
      nameFrom: section.from,
      nameTo: section.to,
      level: section.level,
    }));
    const syms: Sym[] = [
      ...index.defs.filter((d) => d.kind === "section" && d.file === file && d.name.trim() !== ""),
      ...extra,
      ...index.uses.filter((u) => u.kind === "inputedge" && u.file === file),
    ].sort((a, b) => a.from - b.from);

    for (const s of syms) {
      if (s.kind === "section") {
        items.push({
          level: s.level ?? 2,
          title: s.name,
          line: s.line,
          file,
          kind: "section",
          from: s.from,
          to: s.to,
        });
        trails.push(trail);
      } else {
        const target = s.target ?? s.name;
        const before = items.length;
        const inner = [...trail, { file, from: s.from }];
        walk(target, inner);
        if (items.length === before) {
          items.push({
            level: 2,
            title: basename(target),
            line: s.line,
            file: target,
            kind: "file",
            from: 0,
            to: 0,
          });
          trails.push(inner);
        }
      }
    }
  };

  walk(rootFile, []);
  return { items, trails };
}

export function outlineFromIndex(
  index: ProjectIndex,
  activeFile: string,
  extraSections?: (file: string) => readonly ExtraOutlineSection[],
): OutlineItem[] {
  return outlineWalk(index, activeFile, extraSections).items;
}

function headingBefore(headings: readonly { from: number; title: string }[], offset: number): string | undefined {
  let owner: string | undefined;
  for (const heading of headings) {
    if (heading.from > offset) break;
    owner = heading.title;
  }
  return owner;
}

function headingsByFile(
  index: ProjectIndex,
  labels: readonly Sym[],
  extraSections?: (file: string) => readonly ExtraOutlineSection[],
): Map<string, { from: number; title: string }[]> {
  const headings = new Map<string, { from: number; title: string }[]>();
  const add = (file: string, from: number, title: string) => {
    if (title.trim() === "") return;
    const list = headings.get(file) ?? [];
    list.push({ from, title });
    headings.set(file, list);
  };
  for (const section of index.defs) {
    if (section.kind === "section") add(section.file, section.from, section.name);
  }
  for (const file of new Set(labels.map((label) => label.file))) {
    for (const section of extraSections?.(file) ?? []) add(file, section.from, section.title);
  }
  for (const list of headings.values()) list.sort((left, right) => left.from - right.from);
  return headings;
}

export function headingTitlesByLabel(
  index: ProjectIndex,
  extraSections?: (file: string) => readonly ExtraOutlineSection[],
  viewer?: string,
): ReadonlyMap<string, string> {
  const labels = index.defs.filter((definition) => definition.kind === "label");
  const headings = headingsByFile(index, labels, extraSections);
  const sameName = new Map<string, Sym[]>();
  for (const label of labels) {
    const named = sameName.get(label.name);
    if (named) named.push(label);
    else sameName.set(label.name, [label]);
  }
  const titles = new Map<string, string>();
  const { unitScope } = index;
  for (const [name, named] of sameName) {
    // Another document's copy of the label sits under another heading.
    const visible =
      unitScope && viewer !== undefined
        ? unitScope.select(viewer, named, (label) => label.file).items
        : named;
    const title = firstHeadingTitle(visible, headings);
    if (title !== undefined) titles.set(name, title);
  }
  return titles;
}

function firstHeadingTitle(
  labels: readonly Sym[],
  headings: ReadonlyMap<string, readonly { from: number; title: string }[]>,
): string | undefined {
  for (const label of labels) {
    const owner = headingBefore(headings.get(label.file) ?? [], label.from);
    if (owner !== undefined) return owner;
  }
  return undefined;
}
