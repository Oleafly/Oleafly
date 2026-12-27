import { Node, mergeAttributes } from "@tiptap/core";
import type { MarkdownNodeSpec } from "tiptap-markdown";
import { setupLineSensitiveBlocks } from "./markdown/line-sensitive-blocks";
import { keepsBlockHtml } from "./markdown/raw-html";
import { wysiwygMessage } from "./messages";
import { rawBlockPresentation } from "./raw-presentation";
import { keepTypedText } from "./source-editing";

const withRawHtml = new WeakSet<object>();

export function rawBlockMarkup(source: string, escapeHtml: (text: string) => string): string {
  return `<div data-type="raw-block" source="${escapeHtml(source)}"></div>`;
}

export const RawBlock = Node.create({
  name: "rawBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      source: { default: "" },
    };
  },

  addStorage() {
    const markdown: MarkdownNodeSpec = {
      serialize(state, node) {
        const source = String(node.attrs.source ?? "");
        const written = state as unknown as { out: string };
        state.write();
        const start = written.out.length;
        state.text(source, false);
        const lines = source.split("\n");
        written.out =
          written.out.slice(0, start) +
          written.out
            .slice(start)
            .split("\n")
            .map((line, index) => (index > 0 && lines[index] === "" ? line.trimEnd() : line))
            .join("\n");
        state.closeBlock(node);
      },
      parse: {
        setup(markdownit) {
          if (withRawHtml.has(markdownit)) return;
          withRawHtml.add(markdownit);
          setupLineSensitiveBlocks(markdownit, (source) => rawBlockMarkup(source, markdownit.utils.escapeHtml));
          const render = markdownit.renderer.rules.html_block;
          if (!render) return;
          markdownit.renderer.rules.html_block = (tokens, index, options, env, self) => {
            const html = tokens[index].content;
            if (keepsBlockHtml(html)) return render(tokens, index, options, env, self);
            return rawBlockMarkup(html.replace(/\n$/u, ""), markdownit.utils.escapeHtml);
          };
        },
      },
    };
    return { markdown };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="raw-block"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const presentation = rawBlockPresentation(
      String(node.attrs.source ?? ""),
    );
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "raw-block",
        contenteditable: "false",
      }),
      ["span", { class: "raw-block-label" }, presentation.label],
      ["span", { class: "raw-block-preview" }, presentation.preview],
    ];
  },

  addNodeView() {
    return ({ node: initialNode, view, getPos }) => {
      let currentNode = initialNode;
      let editing = false;

      const dom = document.createElement("div");
      dom.dataset.type = "raw-block";
      dom.contentEditable = "false";

      const summary = document.createElement("div");
      summary.className = "raw-block-summary";

      const copy = document.createElement("div");
      copy.className = "raw-block-copy";
      const label = document.createElement("span");
      label.className = "raw-block-label";
      const preview = document.createElement("span");
      preview.className = "raw-block-preview";
      copy.append(label, preview);

      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "raw-block-edit";
      edit.textContent = wysiwygMessage("block.editSource");
      summary.append(copy, edit);
      dom.append(summary);

      const updatePresentation = () => {
        const presentation = rawBlockPresentation(
          String(currentNode.attrs.source ?? ""),
        );
        label.textContent = presentation.label;
        preview.textContent = presentation.preview;
        dom.setAttribute(
          "aria-label",
          wysiwygMessage("block.summaryLabel", { label: presentation.label }),
        );
      };
      updatePresentation();

      const updateNodeSource = (nextSource: string) => {
        const position = getPos();
        if (typeof position !== "number") return;
        const liveNode = view.state.doc.nodeAt(position);
        if (!liveNode || liveNode.type !== currentNode.type) return;
        if (String(liveNode.attrs.source ?? "") === nextSource) return;
        view.dispatch(
          view.state.tr.setNodeMarkup(position, undefined, {
            ...liveNode.attrs,
            source: nextSource,
          }),
        );
      };

      const showSummary = () => {
        editing = false;
        updatePresentation();
        summary.hidden = false;
        dom.querySelector<HTMLTextAreaElement>(".raw-block-input")?.remove();
      };

      const beginEditing = () => {
        if (editing) return;
        editing = true;
        summary.hidden = true;

        const input = document.createElement("textarea");
        input.className = "raw-block-input";
        input.value = String(currentNode.attrs.source ?? "");
        input.rows = Math.min(
          Math.max(input.value.split(/\r?\n/u).length, 3),
          14,
        );
        keepTypedText(input);
        input.setAttribute("aria-label", wysiwygMessage("block.inputLabel"));

        let composing = false;
        input.addEventListener("compositionstart", () => {
          composing = true;
        });
        input.addEventListener("compositionend", () => {
          composing = false;
        });
        input.addEventListener("keydown", (event) => {
          if (event.key === "Escape" && !composing) {
            event.preventDefault();
            showSummary();
            view.dom.focus({ preventScroll: true });
            return;
          }
          if (
            event.key === "Enter" &&
            (event.metaKey || event.ctrlKey) &&
            !composing
          ) {
            event.preventDefault();
            updateNodeSource(input.value);
            showSummary();
            view.dom.focus({ preventScroll: true });
          }
        });
        input.addEventListener(
          "blur",
          () => {
            if (!editing) return;
            updateNodeSource(input.value);
            showSummary();
          },
          { once: true },
        );
        dom.append(input);
        input.focus({ preventScroll: true });
        input.select();
      };

      edit.addEventListener("click", beginEditing);

      return {
        dom,
        update(nextNode) {
          if (nextNode.type !== currentNode.type) return false;
          currentNode = nextNode;
          if (!editing) updatePresentation();
          return true;
        },
        selectNode() {
          dom.classList.add("ProseMirror-selectednode");
        },
        deselectNode() {
          dom.classList.remove("ProseMirror-selectednode");
        },
        stopEvent(event) {
          const target = event.target;
          return (
            target instanceof Element &&
            !!target.closest(".raw-block-edit, .raw-block-input")
          );
        },
        ignoreMutation(mutation) {
          return dom.contains(mutation.target);
        },
        destroy() {
          edit.removeEventListener("click", beginEditing);
        },
      };
    };
  },
});
