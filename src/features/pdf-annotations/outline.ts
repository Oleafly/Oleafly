import { readableTitle } from "@/components/editor/breadcrumbs-source";
import { parseFile } from "@/lib/index/parse-file";
import type { SectionHeading } from "@/lib/index/outline";

export function sectionOutline(path: string, text: string): SectionHeading[] {
  return parseFile(path, text).defs.flatMap(({ kind, line, level = 0, name }) =>
    kind === "section" ? [{ line, level, title: readableTitle(name) }] : [],
  );
}
