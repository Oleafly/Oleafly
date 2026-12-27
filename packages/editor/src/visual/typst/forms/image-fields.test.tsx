// @vitest-environment jsdom

import { history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { fireEvent, within } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { installEnglishEditorMessages } from "../../../test-messages";
import { stubRangeGeometry } from "../../../test-geometry";
import { loadTypstParser, typstLanguage } from "../../../typst";
import { staticTypstForms } from "../../../typst-forms";
import { typstFormsGolden } from "../../../typst-forms-test-support";
import { parsedView } from "../../test-document";
import { typstVisualMode } from "../index";

const ACME = '#import "@local/acme-report:0.1.0": *\n\n';
let view: EditorView | null = null;
let answer: (paths: readonly string[]) => void = () => undefined;

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  installEnglishEditorMessages();
  await loadTypstParser();
  stubRangeGeometry();
});

afterEach(async () => {
  await act(async () => view?.destroy());
  view = null;
  document.body.replaceChildren();
});

async function mount(body: string): Promise<EditorView> {
  const ports = {
    resolveImage: async () => null,
    pickImages: () => new Promise<readonly string[]>((resolve) => (answer = resolve)),
    typstForms: staticTypstForms(typstFormsGolden()),
  };
  const editor = await act(async () =>
    parsedView(
      new EditorView({
        state: EditorState.create({
          doc: ACME + body,
          selection: EditorSelection.cursor(0),
          extensions: [history(), typstLanguage(), typstVisualMode(ports, "report.typ")],
        }),
        parent: document.body,
      }),
    ),
  );
  await act(async () => editor.dispatch({}));
  view = editor;
  return editor;
}

const source = (editor: EditorView) => editor.state.doc.toString().slice(ACME.length);
const ui = () => within(document.body);
const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 5)));

async function pick(name: string, paths: readonly string[]): Promise<void> {
  await act(async () => fireEvent.click(ui().getByRole("button", { name })));
  await act(async () => answer(paths));
  await settle();
}

describe("image fields in the editor", () => {
  it("forgets an image whose argument was undone", async () => {
    const editor = await mount('#site-visit(area: "A")');
    await pick("Photos: Add images", ["/a.jpg"]);
    expect(source(editor)).toBe('#site-visit(area: "A", photos: ((image: image("/a.jpg"), caption: none),))');
    expect(document.activeElement).toBe(ui().getByRole("button", { name: "Photos: Add images" }));
    await act(async () => {
      undo(editor);
    });
    expect(source(editor)).toBe('#site-visit(area: "A")');
    expect(ui().queryByRole("button", { name: "Remove a.jpg" })).toBeNull();
    await pick("Photos: Add images", ["/b.jpg"]);
    expect(source(editor)).toBe('#site-visit(area: "A", photos: ((image: image("/b.jpg"), caption: none),))');
  });

  it("keeps a caption that pressing the mouse for a drag has just saved", async () => {
    const editor = await mount(
      '#site-visit(photos: ((image: image("a.jpg"), caption: none), (image: image("b.jpg"), caption: none)))',
    );
    const caption = ui().getByLabelText("Caption for a.jpg");
    const tiles = Array.from(document.querySelectorAll<HTMLElement>(".ofl-visual-form-tiles > li"));
    for (const [index, tile] of tiles.entries()) tile.getBoundingClientRect = () => new DOMRect(index * 100, 0, 100, 80);
    const tile = ui().getByRole("button", { name: /^a\.jpg\. Drag/ });
    await act(async () => {
      caption.focus();
      fireEvent.change(caption, { target: { value: "Front gate" } });
    });
    await act(async () => fireEvent.pointerDown(tile, { button: 0, clientX: 50, clientY: 40 }));
    await act(async () => caption.blur());
    await act(async () => fireEvent.pointerMove(window, { clientX: 150, clientY: 40 }));
    await act(async () => fireEvent.pointerUp(window, { clientX: 150, clientY: 40 }));
    expect(source(editor)).toBe(
      '#site-visit(photos: ((image: image("b.jpg"), caption: none), (image: image("a.jpg"), caption: [Front gate])))',
    );
  });

  it("doesn't hand an unsaved caption to the other copy of a file", async () => {
    const editor = await mount(
      '#site-visit(photos: ((image: image("a.jpg"), caption: none), (image: image("a.jpg"), caption: [Rear gate])))',
    );
    const [first] = ui().getAllByLabelText("Caption for a.jpg");
    await act(async () => {
      first.focus();
      fireEvent.change(first, { target: { value: "Front *gate" } });
    });
    await act(async () => first.blur());
    await act(async () => fireEvent.click(ui().getAllByRole("button", { name: "Remove a.jpg" })[0]));
    expect(source(editor)).toBe('#site-visit(photos: ((image: image("a.jpg"), caption: [Rear gate]),))');
    expect((ui().getByLabelText("Caption for a.jpg") as HTMLTextAreaElement).value).toBe("Rear gate");
  });

  it("keeps a chip's popover open, and behind, while an image is picked", async () => {
    const editor = await mount('The visit to #site-visit(area: "A") went well.');
    await act(async () => fireEvent.click(document.querySelector(".ofl-visual-form-chip-button") as HTMLElement));
    const popover = () => document.querySelector<HTMLElement>(".ofl-visual-form-popover");
    await act(async () => fireEvent.click(ui().getByRole("button", { name: "Main photo: Choose image" })));
    expect(popover()?.style.zIndex).toBe("40");
    await act(async () => fireEvent.mouseDown(document.body));
    expect(popover()).not.toBeNull();
    await act(async () => answer(["/a.jpg"]));
    await settle();
    expect(source(editor)).toContain('cover: image("/a.jpg")');
    expect(popover()?.style.zIndex).toBe("");
    await act(async () => fireEvent.mouseDown(document.body));
    await settle();
    expect(popover()).toBeNull();
  });

  it("moves focus to the next image after a removal, then to the button that adds one", async () => {
    await mount('#site-visit(photos: ((image: image("a.jpg"), caption: none), (image: image("b.jpg"), caption: none)))');
    const remove = async (name: string) => {
      const button = ui().getByRole("button", { name: `Remove ${name}` });
      await act(async () => {
        button.focus();
        fireEvent.click(button);
      });
      await settle();
    };
    await remove("b.jpg");
    expect(document.activeElement).toBe(ui().getByRole("button", { name: /^a\.jpg\. Drag/ }));
    await remove("a.jpg");
    expect(document.activeElement).toBe(ui().getByRole("button", { name: "Photos: Add images" }));
  });

  it("keeps focus in a chip's popover after a removal, so Escape goes back to the chip", async () => {
    const editor = await mount('The visit to #site-visit(cover: image("/a.jpg")) went well.');
    const chip = () => document.querySelector<HTMLElement>(".ofl-visual-form-chip-button") as HTMLElement;
    await act(async () => fireEvent.click(chip()));
    const button = ui().getByRole("button", { name: "Remove a.jpg" });
    await act(async () => {
      button.focus();
      fireEvent.click(button);
    });
    await settle();
    expect(source(editor)).toBe("The visit to #site-visit() went well.");
    expect(document.activeElement).toBe(ui().getByRole("button", { name: "Main photo: Choose image" }));
    await act(async () => fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" }));
    await settle();
    expect(document.querySelector(".ofl-visual-form-popover")).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it("writes the alt text into the image call and takes it away again", async () => {
    const editor = await mount('#site-visit(cover: image("/a.jpg", width: 50%))');
    const alt = ui().getByLabelText("Alt text for a.jpg") as HTMLInputElement;
    await act(async () => {
      alt.focus();
      fireEvent.change(alt, { target: { value: "The front gate" } });
    });
    await act(async () => alt.blur());
    expect(source(editor)).toBe('#site-visit(cover: image("/a.jpg", width: 50%, alt: "The front gate"))');
    await act(async () => {
      alt.focus();
      fireEvent.change(alt, { target: { value: "" } });
    });
    await act(async () => alt.blur());
    expect(source(editor)).toBe('#site-visit(cover: image("/a.jpg", width: 50%))');
  });
});
