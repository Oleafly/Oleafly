import { type MathMacro, type MathMacroEvent, MathMacros, mathMacroEvents, NO_MATH_MACROS } from "@oleafly/editor/math-macros";
import { dirname } from "@/lib/path-utils";
import { engineForPath, resolveProjectPathFrom } from "@/lib/project-intelligence/source";
import type { LatexUnits } from "@/lib/project-intelligence/types";
import { rootsReaching } from "@/lib/tex-root";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";

type Texts = Readonly<Record<string, string>>;

interface Scan {
  readonly text: string;
  readonly events: readonly MathMacroEvent[];
}

interface Collected {
  readonly projectId: string | null;
  readonly texts: Texts;
  readonly root: string | null;
  readonly macros: MathMacros;
}

const MAX_MACROS = 5_000;
const MAX_REMEMBERED = 500;

const scans = new Map<string, Scan>();
const collected = new Map<string, Collected>();

function remember<T>(store: Map<string, T>, key: string, value: T): T {
  store.delete(key);
  store.set(key, value);
  if (store.size > MAX_REMEMBERED) store.delete(store.keys().next().value as string);
  return value;
}

function eventsIn(path: string, text: string): readonly MathMacroEvent[] {
  const known = scans.get(path);
  if (known?.text === text) return known.events;
  return remember(scans, path, { text, events: mathMacroEvents(text) }).events;
}

class MacroCollector {
  readonly macros: MathMacro[] = [];
  private readonly names = new Set<string>();
  private readonly visited = new Set<string>();

  constructor(
    private readonly texts: Texts,
    private readonly folder: string,
  ) {}

  visit(path: string): void {
    const text = this.texts[path];
    if (text === undefined || this.visited.has(path)) return;
    this.visited.add(path);
    for (const event of eventsIn(path, text)) {
      if (this.macros.length >= MAX_MACROS) return;
      if (event.kind === "file") {
        const target = this.resolve(dirname(path), event.target, event.extension);
        if (target) this.visit(target);
      } else if (!event.provide || !this.names.has(event.macro.name)) {
        this.names.add(event.macro.name);
        this.macros.push(event.macro);
      }
    }
  }

  private resolve(from: string, target: string, extension: string): string | null {
    for (const folder of [this.folder, from, ""]) {
      const path = resolveProjectPathFrom(folder, target, extension);
      if (path !== null && this.texts[path] !== undefined) return path;
    }
    return null;
  }
}

function rootFor(path: string, units: LatexUnits | undefined, main: string): string {
  const roots = units ? rootsReaching(units, path) : [];
  return roots.length === 0 || roots.includes(main) ? main : roots[0];
}

export function mathMacrosForPath(path: string | null): MathMacros {
  const engine = path === null ? null : engineForPath(path);
  if (path === null || (engine !== "latex" && engine !== "markdown")) return NO_MATH_MACROS;
  const { projectId, mainDoc } = useFilesStore.getState();
  const { texts, intelligenceState } = useIndexStore.getState();
  const root = engine === "latex" ? rootFor(path, intelligenceState.data?.latexUnits, mainDoc || "main.tex") : null;
  const known = collected.get(path);
  if (known?.projectId === projectId && known.texts === texts && known.root === root) return known.macros;
  const collector = new MacroCollector(texts, dirname(root ?? path));
  if (root !== null) collector.visit(root);
  collector.visit(path);
  const found = new MathMacros(collector.macros);
  const macros = known?.macros.key === found.key ? known.macros : found;
  return remember(collected, path, { projectId, texts, root, macros }).macros;
}
