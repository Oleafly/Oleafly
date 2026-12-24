export const ENTRY_STEM = "_oleafly_entry";

const LATEX_MAIN = /([^/\\]+)\.(?:tex|ltx|latex)$/i;

export function mainJobName(mainDocument: string): string | null {
  return LATEX_MAIN.exec(mainDocument)?.[1] ?? null;
}
