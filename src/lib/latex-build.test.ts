import { describe, expect, it } from "vitest";
import { buildOf, draftOf, freeRecipeName, recipeOf, runsPrograms } from "./latex-build";

describe("build recipe drafts", () => {
  it("round-trips a recipe and tidies what the user typed", () => {
    const draft = draftOf({ name: "Mine", use_steps: true, steps: ["a", "b"], pdf: "out/x.pdf" });
    expect(draft.steps).toBe("a\nb");
    expect(recipeOf({ ...draft, name: " Mine ", steps: " a \n\n b\n", pdf: " " })).toMatchObject({
      name: "Mine",
      steps: ["a", "b"],
      pdf: null,
      use_steps: true,
    });
  });

  it("keeps fields a newer version wrote", () => {
    const newer = { name: "Mine", later: 1 } as Parameters<typeof draftOf>[0];
    expect(recipeOf(draftOf(newer))).toMatchObject({ later: 1 });
  });

  it("follows a renamed active recipe", () => {
    const [first, second] = [draftOf({ name: "a" }), draftOf({ name: "b" })];
    expect(buildOf([first, { ...second, name: "Final" }], second.id).active).toBe("Final");
    expect(buildOf([first], second.id).active).toBeNull();
    expect(buildOf([first], null).active).toBeNull();
  });

  it("only calls TeX code safe", () => {
    const plain = draftOf({ name: "a", run_first: "\\def\\draft{1}" });
    expect(runsPrograms(plain)).toBe(false);
    expect(runsPrograms({ ...plain, arguments: " -silent " })).toBe(true);
    expect(runsPrograms({ ...plain, useLatexmkrc: true })).toBe(true);
    expect(runsPrograms({ ...plain, useSteps: true })).toBe(true);
  });

  it("numbers a new recipe with a free name", () => {
    const name = (number: number) => `Recipe ${number}`;
    expect(freeRecipeName([], name)).toBe("Recipe 1");
    expect(freeRecipeName([draftOf({ name: "Recipe 2" })], name)).toBe("Recipe 3");
  });
});
