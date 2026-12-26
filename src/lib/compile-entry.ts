export const ENTRY_STEM = "_oleafly_entry";

const LATEX_EXTENSIONS = new Set(["tex", "ltx", "latex"]);

export function mainJobName(mainDocument: string): string | null {
  const name = mainDocument.slice(Math.max(mainDocument.lastIndexOf("/"), mainDocument.lastIndexOf("\\")) + 1);
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || !LATEX_EXTENSIONS.has(name.slice(dot + 1).toLowerCase())) return null;
  return name.slice(0, dot);
}
