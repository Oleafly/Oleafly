import { expect, test } from "@playwright/test";

const BASE_URL = process.env.OLEAFLY_BROWSER_TEST_URL ?? "http://localhost:1420";

type Placement = { visible: boolean; offset: number; clamped: boolean; drift: number };
type Jump = Placement & { line: number };
type Journey = { rowHeight: number; jumps: Jump[]; warnings: string[] };
type WordJump = Placement & {
  word: string;
  found: boolean;
  selected: string;
  moved: boolean;
  paragraphHeight: number;
  editorHeight: number;
};
type WordJourney = { rowHeight: number; jumps: WordJump[]; warnings: string[] };
type Match = Placement & { at: number; selected: string; moved: boolean };
type SearchJourney = { rowHeight: number; matches: Match[]; warnings: string[] };
type Harness = {
  jumpThrough(width: number, lines: number[]): Promise<Journey>;
  wordsInLongParagraphs(width: number, words: string[]): Promise<WordJourney>;
  searchLongParagraphs(width: number, steps: number): Promise<SearchJourney>;
};

const BOOK_JUMPS = [1_100, 3_100, 5_100, 3_165, 4_700, 420, 432, 3_480];
const EDITOR_WIDTHS = [360, 480, 600, 720];
const PARAGRAPH_WORDS = ["p1w5", "p1w380", "p1w200", "p3w400", "p3w3", "p2w250", "p4w300"];

function harness(page: import("@playwright/test").Page) {
  return {
    jumpThrough: (width: number, lines: number[]) =>
      page.evaluate(
        ([editorWidth, targets]) =>
          (window as unknown as { __editorJump: Harness }).__editorJump.jumpThrough(editorWidth, targets),
        [width, lines] as const,
      ),
    words: (width: number, words: string[]) =>
      page.evaluate(
        ([editorWidth, targets]) =>
          (window as unknown as { __editorJump: Harness }).__editorJump.wordsInLongParagraphs(editorWidth, targets),
        [width, words] as const,
      ),
    search: (width: number, steps: number) =>
      page.evaluate(
        ([editorWidth, count]) =>
          (window as unknown as { __editorJump: Harness }).__editorJump.searchLongParagraphs(editorWidth, count),
        [width, steps] as const,
      ),
  };
}

function settled(warnings: string[]) {
  return warnings.filter((warning) => /stabilize|restarted/.test(warning));
}

test.describe("go to line in a long book", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`${BASE_URL}/e2e/editor-jump-harness.html`);
    await page.waitForFunction(() => "__editorJump" in window, null, { timeout: 60_000 });
  });

  for (const width of EDITOR_WIDTHS) {
    test(`centers each target line and keeps the gutter aligned at ${width}px`, async ({ page }) => {
      const journey = await harness(page).jumpThrough(width, BOOK_JUMPS);

      expect(settled(journey.warnings)).toEqual([]);
      for (const jump of journey.jumps) {
        expect(Math.abs(jump.offset), `line ${jump.line} lands near the middle`).toBeLessThanOrEqual(
          journey.rowHeight * 2,
        );
        expect(jump.drift, `line ${jump.line} keeps its number beside it`).toBeLessThanOrEqual(1.5);
      }
    });
  }
});

test.describe("jumps into paragraphs taller than the editor", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`${BASE_URL}/e2e/editor-jump-harness.html`);
    await page.waitForFunction(() => "__editorJump" in window, null, { timeout: 60_000 });
  });

  for (const width of [360, 600]) {
    test(`shows the clicked word in the middle of the editor at ${width}px`, async ({ page }) => {
      const journey = await harness(page).words(width, PARAGRAPH_WORDS);

      expect(settled(journey.warnings)).toEqual([]);
      expect(journey.jumps.some((jump) => jump.paragraphHeight > jump.editorHeight)).toBe(true);
      for (const jump of journey.jumps) {
        expect(jump.found, `${jump.word} is found`).toBe(true);
        expect(jump.selected).toBe(jump.word);
        expect(jump.visible, `${jump.word} is on screen`).toBe(true);
        if (!jump.clamped) {
          expect(Math.abs(jump.offset), `${jump.word} lands near the middle`).toBeLessThanOrEqual(journey.rowHeight * 2);
        }
        expect(jump.drift, `${jump.word} keeps the line numbers aligned`).toBeLessThanOrEqual(1.5);
      }
    });

    test(`find next shows every match in a long paragraph at ${width}px`, async ({ page }) => {
      const journey = await harness(page).search(width, 5);

      expect(settled(journey.warnings)).toEqual([]);
      expect(journey.matches.map((match) => match.selected)).toEqual(Array(5).fill("needle"));
      expect(new Set(journey.matches.map((match) => match.at)).size).toBe(4);
      for (const match of journey.matches) {
        expect(match.visible, `the match at ${match.at} is clear of the search box and pinned rows`).toBe(true);
        if (match.moved && !match.clamped) {
          expect(Math.abs(match.offset), `the match at ${match.at} lands near the middle`).toBeLessThanOrEqual(
            journey.rowHeight * 2,
          );
        }
        expect(match.drift).toBeLessThanOrEqual(1.5);
      }
    });
  }
});
