import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sourceFilesUnder } from "@/lib/test-utils";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE_DIRS = ["src", "packages"];
const STRIPE_UTILITY = /(?:^|[\s"'`:])(border-[ls]-(?!(?:0|border|transparent)(?![\w-]))[^\s"'`]+)/gm;
const CSS_STRIPE = /border-(?:left|inline-start)(?:-color)?\s*:\s*(?!0[\s;]|none)/g;
const STYLE_STRIPE = /\bborder(?:Left|InlineStart)(?:Color)?\s*:\s*["'`]/g;
const ALLOWED: Record<string, { count: number; reason: string }> = {
  "src/components/notes/notes.css": { count: 1, reason: "the task checkbox tick is two borders of a rotated box" },
  "src/styles/globals.css": {
    count: 2,
    reason: "the proofreading tick is two borders of a rotated box, and High Contrast marks the current item with a Highlight bar",
  },
  "src/lib/peer-colors.ts": { count: 1, reason: "a collaborator's caret is a thin line" },
  "packages/editor/src/theme.ts": { count: 1, reason: "the editor caret is a thin line" },
  "packages/editor/src/visual/table/theme.ts": { count: 1, reason: "a table's vertical rule between columns" },
};

function cssFilesIn(directory: string): string[] {
  return readdirSync(join(ROOT, directory), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".css") && !path.includes("node_modules"))
    .map((path) => join(ROOT, directory, path));
}

function findStripeUtilities(text: string): string[] {
  return [...text.matchAll(STRIPE_UTILITY)].map((match) => match[1]);
}

function stripeCount(file: string): number {
  const text = readFileSync(file, "utf8");
  if (file.endsWith(".css")) return text.match(CSS_STRIPE)?.length ?? 0;
  return findStripeUtilities(text).length + (text.match(STYLE_STRIPE)?.length ?? 0);
}

describe("no coloured stripe down one side", () => {
  it("recognises a leading-edge stripe utility with any variant", () => {
    expect(
      findStripeUtilities(
        '"border-l-2 border-l-primary hover:border-l-primary/50 border-s-4 border-l-[3px] dark:border-l-amber-500"',
      ),
    ).toEqual([
      "border-l-2",
      "border-l-primary",
      "border-l-primary/50",
      "border-s-4",
      "border-l-[3px]",
      "border-l-amber-500",
    ]);
  });

  it("leaves dividers and full borders alone", () => {
    expect(
      findStripeUtilities('"border-l border-l-border border-l-0 border-s border-l-transparent rounded-l-md border-border"'),
    ).toEqual([]);
  });

  it("finds no stripe on cards, quotes, callouts, code blocks or rows", { timeout: 60_000 }, () => {
    const files = [...sourceFilesUnder(ROOT, SOURCE_DIRS), ...SOURCE_DIRS.flatMap((directory) => cssFilesIn(directory))];
    expect(files.length).toBeGreaterThan(500);
    const counts = files
      .map((file) => [relative(ROOT, file).replaceAll("\\", "/"), stripeCount(file)] as const)
      .filter(([, count]) => count > 0);
    const allowed = Object.entries(ALLOWED).map(([file, entry]) => [file, entry.count] as const);
    expect(counts).toEqual(expect.arrayContaining(allowed));
    expect(counts.filter(([file]) => !ALLOWED[file])).toEqual([]);
    expect(counts).toHaveLength(allowed.length);
  });
});
