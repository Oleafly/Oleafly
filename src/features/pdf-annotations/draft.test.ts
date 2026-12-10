// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { dropDraft, type KeptDraft, keepDraft, keptDraft } from "./draft";

const selection = {
  page: 2,
  rects: [{ page: 2, x: 10, y: 20, width: 100, height: 12 }],
  text: "a claim",
  before: "We make ",
  after: " here.",
  start: { page: 2, x: 11, y: 26 },
  end: { page: 2, x: 109, y: 26 },
  clientRect: { left: 40, top: 60, width: 100, height: 12 },
};

const text: KeptDraft = { from: "text", build: "b1", selection, kind: "replace", text: "a finding" };
const region: KeptDraft = {
  from: "region",
  build: "b1",
  region: { page: 1, rect: { page: 1, x: 5, y: 6, width: 70, height: 30 }, clientRect: { left: 1, top: 2, width: 3, height: 4 } },
  fractions: { left: 0.1, top: 0.2, width: 0.3, height: 0.1 },
  kind: "region",
  text: "",
};

beforeEach(() => localStorage.clear());

describe("annotation drafts kept across windows", () => {
  it("gives a kept draft back only for the PDF it was started on", () => {
    keepDraft("p", text);
    expect(keptDraft("p", "b1")).toEqual({ ...text, intent: null });
    expect(keptDraft("p", "b2")).toBeNull();
    expect(keptDraft("other", "b1")).toBeNull();
    keepDraft("p", region);
    expect(keptDraft("p", "b1")).toEqual({ ...region, intent: null });
  });

  it("keeps the requested revision and drops one it does not know", () => {
    keepDraft("p", { ...region, intent: "shorten" });
    expect(keptDraft("p", "b1")?.intent).toBe("shorten");
    localStorage.setItem("oleafly.pdf.annotationDraft.p", JSON.stringify({ ...region, intent: "shout" }));
    expect(keptDraft("p", "b1")).toEqual({ ...region, intent: null });
  });

  it("forgets a draft once it is saved or cancelled", () => {
    keepDraft("p", text);
    dropDraft("p");
    expect(keptDraft("p", "b1")).toBeNull();
  });

  it("ignores what it cannot read as a draft", () => {
    localStorage.setItem("oleafly.pdf.annotationDraft.p", "{not json");
    expect(keptDraft("p", "b1")).toBeNull();
    localStorage.setItem("oleafly.pdf.annotationDraft.p", JSON.stringify({ ...text, kind: "shout" }));
    expect(keptDraft("p", "b1")).toBeNull();
    localStorage.setItem("oleafly.pdf.annotationDraft.p", JSON.stringify({ ...text, selection: { page: "2" } }));
    expect(keptDraft("p", "b1")).toBeNull();
  });
});
