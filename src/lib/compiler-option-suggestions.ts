import type { CompilerId } from "@/lib/tauri";

export type OptionBenefit =
  | "a4Pages"
  | "fileAndLine"
  | "installPackages"
  | "keepTabs"
  | "moreMemory"
  | "moreRuns"
  | "noBibliography"
  | "shiftJis"
  | "shortLog"
  | "stepTimes";

export interface SuggestedOption {
  readonly option: string;
  readonly benefit: OptionBenefit;
}

export function memoryOption(miktex: boolean): string {
  return miktex ? "-extra-mem-top=12000000" : "-cnf-line=extra_mem_top=12000000";
}

export function suggestedOptions(compiler: CompilerId, miktex: boolean): readonly SuggestedOption[] {
  if (compiler === "tectonic") {
    return [
      { option: "-Zpaper-size=a4", benefit: "a4Pages" },
      { option: "--reruns=3", benefit: "moreRuns" },
    ];
  }
  if (compiler === "latexmk") {
    return [
      { option: "-silent", benefit: "shortLog" },
      { option: "-time", benefit: "stepTimes" },
      { option: "-nobibtex", benefit: "noBibliography" },
    ];
  }
  const suggestions: SuggestedOption[] = [{ option: "-file-line-error", benefit: "fileAndLine" }];
  if (compiler !== "lualatex") suggestions.push({ option: memoryOption(miktex), benefit: "moreMemory" });
  if (compiler === "xelatex") suggestions.push({ option: "-8bit", benefit: "keepTabs" });
  if (compiler === "uplatex") suggestions.push({ option: "-kanji=sjis", benefit: "shiftJis" });
  if (miktex) suggestions.push({ option: "-enable-installer", benefit: "installPackages" });
  return suggestions;
}

const joined = (line: string) => line.replaceAll(/(^|\s)-Z\s+/g, "$1-Z");

const comparable = (line: string) => joined(line).split(/\s+/).map((word) => word.replace(/^--/, "-")).join(" ").trim();

export function hasOption(line: string, option: string): boolean {
  return ` ${comparable(line)} `.includes(` ${comparable(option)} `);
}

export const addOption = (line: string, option: string): string => (hasOption(line, option) ? line : toggleOption(line, option));

export function toggleOption(line: string, option: string): string {
  const kept = hasOption(line, option)
    ? joined(line).split(/(\s+)/).filter((part) => comparable(part) !== comparable(option)).join("")
    : `${line} ${option}`;
  return kept.trim().replaceAll(/ {2,}/g, " ");
}
