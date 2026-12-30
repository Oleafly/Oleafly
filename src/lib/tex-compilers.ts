import type { CompilerId } from "@/lib/tauri";

export const COMPILER_NAMES: Readonly<Record<CompilerId, string>> = {
  tectonic: "Tectonic",
  pdflatex: "pdfLaTeX",
  xelatex: "XeLaTeX",
  lualatex: "LuaLaTeX",
  uplatex: "upLaTeX",
  platex: "pLaTeX",
  latexmk: "latexmk",
};

export const COMPILER_IDS = Object.keys(COMPILER_NAMES) as readonly CompilerId[];
