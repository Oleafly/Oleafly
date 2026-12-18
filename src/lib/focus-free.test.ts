// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { focusIsFree } from "./focus-free";

afterEach(() => {
  document.body.replaceChildren();
});

describe("focusIsFree", () => {
  it("is true while nothing holds focus", () => {
    expect(focusIsFree()).toBe(true);
  });

  it("is false while a control holds focus, and true again once that control is gone", () => {
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    expect(focusIsFree()).toBe(false);

    field.remove();
    expect(focusIsFree()).toBe(true);
  });
});
