import type { Extension } from "@codemirror/state";
import type { EditorBlockRail } from "./block-rail";
import type { LineChangePort } from "./gutter-rail";
import { lazyExtension } from "./lazy-extension";
import type { BlockLanguage } from "./rail-blocks";

export interface VisualAids {
  indentGuides?: boolean;
  bracketColors?: boolean;
  minimap?: boolean;
}

export interface GutterRailSettings {
  blockRail?: EditorBlockRail;
  changeMarks?: boolean;
}

const indentGuides = lazyExtension(() => import("./indent-guides").then((module) => module.indentGuides));
const bracketColors = lazyExtension(() => import("./bracket-colors").then((module) => module.bracketColors));
const minimap = lazyExtension(() => import("./minimap").then((module) => module.minimap));

export function visualAids(aids: VisualAids): Extension {
  return [
    aids.indentGuides ? indentGuides() : [],
    aids.bracketColors ? bracketColors() : [],
    aids.minimap ? minimap() : [],
  ];
}

type GutterRailModule = typeof import("./gutter-rail");

let railModule: GutterRailModule | null = null;

async function loadRail(): Promise<GutterRailModule> {
  railModule = await import("./gutter-rail");
  return railModule;
}

export function gutterRail(
  language: BlockLanguage | null,
  blockRail: EditorBlockRail,
  changes?: LineChangePort,
): Extension {
  const blocks = language && blockRail !== "off" ? { language, parent: blockRail === "blockAndParent" } : undefined;
  if (!blocks && !changes) return [];
  const build = (module: GutterRailModule) => module.gutterRail({ blocks, changes });
  return railModule ? build(railModule) : lazyExtension(() => loadRail().then(build))();
}

export function preloadVisualAids(aids: VisualAids & GutterRailSettings): Promise<unknown> {
  return Promise.allSettled([
    aids.indentGuides && indentGuides.preload(),
    aids.bracketColors && bracketColors.preload(),
    aids.minimap && minimap.preload(),
    (aids.changeMarks || (aids.blockRail ?? "off") !== "off") && loadRail(),
  ]);
}
