import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { embeddedBibliographiesIn } from "./filecontents";

interface Case {
  readonly name: string;
  readonly text: string;
  readonly found: readonly { readonly name: string; readonly body: string }[];
}

const { cases } = JSON.parse(
  readFileSync(join(process.cwd(), "crates/oleafly-core/tests/fixtures/filecontents.json"), "utf8"),
) as { cases: Case[] };

describe("bibliographies a document writes with filecontents", () => {
  it.each(cases)("reads $name", ({ text, found }) => {
    expect(embeddedBibliographiesIn(text).map(({ name, from, to }) => ({ name, body: text.slice(from, to) }))).toEqual(
      found,
    );
  });

  it("does not slow down on options that never close", () => {
    const start = performance.now();
    expect(embeddedBibliographiesIn("\\begin{filecontents}[".repeat(20_000))).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});
