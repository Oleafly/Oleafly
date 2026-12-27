// @vitest-environment jsdom

import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadTypstParser, typstLanguage } from "../../../typst";
import { staticTypstForms, type TypstFieldKind, type TypstFormCatalog } from "../../../typst-forms";
import { parsedView } from "../../test-document";
import { typstVisualMode } from "../index";
import { commitFieldEdit, formCallAt } from "./commit";
import { captioned, type FormImage, matchTiles, moveItem, newFormImage, newTile, withAlt, withFile } from "./images";
import type { FieldEdit } from "./model";

const IMPORT = '#import "@local/site:1.0.0": *\n';
const ID = "pkg:@local/site:1.0.0#visit";
const image = (multiple: boolean, caption: boolean): TypstFieldKind => ({ type: "image", multiple, caption, minItems: null, maxItems: null });
const field = (arg: string, kind: TypstFieldKind) => ({
  arg: { named: arg },
  label: arg,
  help: null,
  placeholder: null,
  required: false,
  kind,
});
const COVER = 0;
const PHOTOS = 1;
const GALLERY = 2;
const HERO = 3;
const CATALOG: TypstFormCatalog = {
  version: "images",
  watch: [],
  diagnostics: [],
  forms: [
    {
      id: ID,
      function: "visit",
      binding: { kind: "package", spec: "@local/site:1.0.0" },
      label: "Visit",
      summary: null,
      fields: [
        field("cover", image(false, false)),
        field("photos", image(true, false)),
        field("gallery", image(true, true)),
        field("hero", image(false, true)),
      ],
    },
  ],
};
const views: EditorView[] = [];

beforeAll(async () => {
  await loadTypstParser();
});

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

function viewOf(body: string): EditorView {
  const ports = { resolveImage: async () => null, typstForms: staticTypstForms(CATALOG) };
  const view = new EditorView({
    state: EditorState.create({ doc: IMPORT + body, extensions: [typstLanguage(), typstVisualMode(ports, "a.typ")] }),
  });
  views.push(view);
  return parsedView(view);
}

function fieldOf(view: EditorView, index: number) {
  const state = formCallAt(view.state, IMPORT.length)?.model.fields[index];
  if (!state) throw new Error("no field");
  return state;
}

function imagesOf(body: string, index: number): readonly FormImage[] {
  const state = fieldOf(viewOf(body), index);
  if (state.status !== "value" || state.value.type !== "image") throw new Error("no images");
  return state.value.value;
}

function edited(body: string, index: number, change: (images: readonly FormImage[]) => FieldEdit): string {
  const view = viewOf(body);
  const state = fieldOf(view, index);
  const images = state.status === "value" && state.value.type === "image" ? state.value.value : [];
  expect(commitFieldEdit(view, IMPORT.length, ID, index, change(images))).toEqual({ ok: true });
  return view.state.doc.toString().slice(IMPORT.length);
}

const set = (value: readonly FormImage[]): FieldEdit => ({ set: { type: "image", value } });

describe("one image", () => {
  it("writes, swaps and removes it, and keeps what else its call says", () => {
    expect(edited("#visit()", COVER, () => set([newFormImage('/a "b".jpg')]))).toBe('#visit(cover: image("/a \\"b\\".jpg"))');
    const swap = (all: readonly FormImage[]) => set([withFile(all[0], "/b.jpg")]);
    expect(edited('#visit(cover: image("a.jpg", width: 4cm))', COVER, swap)).toBe('#visit(cover: image("/b.jpg", width: 4cm))');
    expect(edited('#visit(cover: image("a.jpg"))', COVER, () => set([]))).toBe("#visit(cover: none)");
    expect(edited('#visit(cover: image("a.jpg"))', COVER, () => ({ clear: true }))).toBe("#visit()");
    expect(imagesOf("#visit(cover: none)", COVER)).toEqual([]);
  });

  it("refuses more than one image", () => {
    const view = viewOf("#visit()");
    const result = commitFieldEdit(view, IMPORT.length, ID, COVER, set([newFormImage("a.jpg"), newFormImage("b.jpg")]));
    expect(result).toEqual({ ok: false, reason: "invalid" });
  });

  it.each([
    ['image("a.png", format: "png", width: 4cm, alt: "Plan")', 'image("/b.jpg", width: 4cm)'],
    ['image(page: 2, fit: "cover", "a.pdf")', 'image(fit: "cover", "/b.jpg")'],
  ])("drops what described the old file when %s gets another one", (before, after) => {
    expect(edited(`#visit(cover: ${before})`, COVER, (all) => set([withFile(all[0], "/b.jpg")]))).toBe(`#visit(cover: ${after})`);
  });

  it("reads, writes and removes the alt text, and leaves an untouched call as it is", () => {
    const body = '#visit(cover: image("a.jpg", alt: "Old plan", width: 4cm))';
    expect(imagesOf(body, COVER)[0].alt).toBe("Old plan");
    expect(edited(body, COVER, (all) => set([withAlt(all[0], 'The "new" plan')]))).toBe(
      '#visit(cover: image("a.jpg", width: 4cm, alt: "The \\"new\\" plan"))',
    );
    expect(edited(body, COVER, (all) => set([withAlt(all[0], " ")]))).toBe('#visit(cover: image("a.jpg", width: 4cm))');
    expect(edited("#visit()", COVER, () => set([withAlt(newFormImage("/a.jpg"), "Gate")]))).toBe(
      '#visit(cover: image("/a.jpg", alt: "Gate"))',
    );
  });

  it("reads alt: none as no alt text", () => {
    expect(imagesOf('#visit(cover: image("a.jpg", alt: none))', COVER)[0].alt).toBeNull();
    expect(edited('#visit(cover: image("a.jpg", alt: none))', COVER, (all) => set([withAlt(all[0], "Gate")]))).toBe(
      '#visit(cover: image("a.jpg", alt: "Gate"))',
    );
  });

  it("writes a captioned image as a dictionary", () => {
    expect(edited("#visit()", HERO, () => set([captioned(newFormImage("/a.jpg"), "Front *gate*")]))).toBe(
      '#visit(hero: (image: image("/a.jpg"), caption: [Front *gate*]))',
    );
    expect(edited("#visit()", HERO, () => set([newFormImage("/a.jpg")]))).toBe('#visit(hero: (image: image("/a.jpg"), caption: none))');
    const body = '#visit(hero: (caption: "Gate", image: image("a.jpg")))';
    expect(imagesOf(body, HERO)[0].caption).toEqual({ text: "Gate", source: '"Gate"' });
  });
});

describe("a list of images", () => {
  it("writes one image with the comma an array needs", () => {
    expect(edited("#visit()", PHOTOS, () => set([newFormImage("/a.jpg")]))).toBe('#visit(photos: (image("/a.jpg"),))');
    expect(edited("#visit(photos: ())", PHOTOS, (all) => set([...all, newFormImage("/a.jpg"), newFormImage("/b.jpg")]))).toBe(
      '#visit(photos: (image("/a.jpg"), image("/b.jpg")))',
    );
    expect(edited('#visit(photos: (image("a.jpg"),))', PHOTOS, () => set([]))).toBe("#visit(photos: ())");
  });

  it("keeps one image per line and each call's own arguments when the order changes", () => {
    const body = '#visit(\n  photos: (\n    image("a.jpg", width: 50%),\n    image("b.jpg"),\n  ),\n)';
    expect(edited(body, PHOTOS, (all) => set(moveItem(all, 0, 1)))).toBe(
      '#visit(\n  photos: (\n    image("b.jpg"),\n    image("a.jpg", width: 50%),\n  ),\n)',
    );
  });

  it("keeps each copy of one file apart when the other is removed", () => {
    const rear = captioned(newFormImage("a.jpg"), "Rear gate");
    const first = newTile([], newFormImage("a.jpg"));
    const second = newTile([first], rear);
    expect([first.key, second.key]).toEqual(["a.jpg#0", "a.jpg#1"]);
    expect(matchTiles([first, second], [rear])).toEqual([second]);
    expect(matchTiles([second], [newFormImage("a.jpg"), rear]).map((tile) => tile.key)).toEqual(["a.jpg#0", "a.jpg#1"]);
  });

  it("adds, changes and clears captions, and keeps each with its image", () => {
    const caption = (index: number, text: string) => (all: readonly FormImage[]) =>
      set(all.map((item, at) => (at === index ? captioned(item, text) : item)));
    const plain = '#visit(gallery: ((image: image("a.jpg"), caption: none), (image: image("b.jpg"), caption: none)))';
    const written = '#visit(gallery: ((image: image("a.jpg"), caption: [Front *gate*]), (image: image("b.jpg"), caption: none)))';
    expect(edited(plain, GALLERY, caption(0, "Front *gate*"))).toBe(written);
    expect(edited(written, GALLERY, caption(0, " "))).toBe(plain);
    expect(edited(written, GALLERY, (all) => set(moveItem(all, 0, 1)))).toBe(
      '#visit(gallery: ((image: image("b.jpg"), caption: none), (image: image("a.jpg"), caption: [Front *gate*])))',
    );
  });

  it("keeps a caption that was written as a string a string", () => {
    const body = '#visit(gallery: ((image: image("a.jpg"), caption: "Gate"),))';
    expect(edited(body, GALLERY, (all) => set([captioned(all[0], 'The "old" gate')]))).toBe(
      '#visit(gallery: ((image: image("a.jpg"), caption: "The \\"old\\" gate"),))',
    );
  });

  it("can't be broken out of by a bracket in a caption", () => {
    const body = edited("#visit()", GALLERY, () => set([captioned(newFormImage("a.jpg"), "a ] b")]));
    expect(fieldOf(viewOf(body), GALLERY)).toMatchObject({ status: "value" });
  });
});

describe("what stays in the source", () => {
  it.each([
    ["#visit(photos: shots)", PHOTOS, "expression"],
    ['#visit(photos: (image("a.jpg")))', PHOTOS, "expression"],
    ['#visit(photos: (..shots, image("a.jpg")))', PHOTOS, "expression"],
    ['#visit(photos: (image("a.jpg"), /* keep */ image("b.jpg")))', PHOTOS, "expression"],
    ['#visit(photos: (rotate(image("a.jpg")),))', PHOTOS, "expression"],
    ['#visit(photos: "a.jpg")', PHOTOS, "kind"],
    ['#visit(cover: image("a.jpg", alt: label))', COVER, "expression"],
    ['#visit(cover: image("a.jpg", /* old */ width: 4cm))', COVER, "expression"],
    ['#visit(photos: ((image: image("a.jpg"), caption: [Gate]),))', PHOTOS, "expression"],
    ['#visit(gallery: (image("a.jpg"),))', GALLERY, "expression"],
    ['#visit(gallery: ((image: image("a.jpg"), caption: [Gate], credit: [Me]),))', GALLERY, "expression"],
    ['#visit(gallery: ((image: image("a.jpg"), caption: gate),))', GALLERY, "expression"],
    ['#visit(hero: image("a.jpg"))', HERO, "expression"],
  ])("leaves %s to the source", (body, index, reason) => {
    expect(fieldOf(viewOf(body), index)).toMatchObject({ status: "readonly", reason });
  });
});
