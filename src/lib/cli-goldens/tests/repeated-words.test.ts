import path from "node:path";
import { describe, it } from "vitest";
import {
  findRepeatedWords,
  markdownSpellcheckRanges,
  spellcheckRanges,
  typstSpellcheckRanges,
} from "@oleafly/editor/prose";
import { expectGolden, LINT_FIXTURES, normalizeEndings, readCases } from "./support";

const WORDS = {
  latex: spellcheckRanges,
  markdown: markdownSpellcheckRanges,
  typst: typstSpellcheckRanges,
} as const;

type RepeatCase = { name: string; format: keyof typeof WORDS; text: string };

describe("repeated words golden", () => {
  it("matches the committed golden", () => {
    const cases = readCases<RepeatCase>(path.join(LINT_FIXTURES, "cases", "repeated-words.json"));
    expectGolden(
      path.join(LINT_FIXTURES, "expected", "repeated-words.json"),
      Object.fromEntries(
        cases.map(({ name, format, text: raw }) => {
          const text = normalizeEndings(raw);
          return [name, findRepeatedWords(text, WORDS[format](text), format)];
        }),
      ),
    );
  });
});
