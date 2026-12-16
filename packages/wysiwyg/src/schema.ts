import { StarterKit } from "@tiptap/starter-kit";
import { TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Markdown } from "tiptap-markdown";
import type { AnyExtension } from "@tiptap/core";
import { ColorBox, TextColor } from "./color";
import { Figure, FigureCaption } from "./figure";
import { Footnote } from "./footnote";
import { FunctionKeyTextGuard } from "./function-key-guard";
import { Highlight } from "./highlight";
import { LatexHeadingAttributes } from "./heading";
import { MarkdownCodeBlock } from "./markdown/code-block";
import { MarkdownFootnotes } from "./markdown/footnote-reference";
import { MarkdownHorizontalRule } from "./markdown/horizontal-rule";
import { MarkdownImage } from "./markdown/image";
import { MarkdownLink } from "./markdown/link";
import { MarkdownTable } from "./markdown/table";
import { MarkdownText } from "./markdown/text";
import { MarkdownUnderline, PandocInline } from "./markdown/pandoc-inline";
import { MarkdownHeading, MarkdownParagraph, TextAlignment } from "./markdown/text-align";
import { MathDisplay, MathInline } from "./math/nodes";
import type { WysiwygExtensionOptions } from "./options";
import { RawBlock } from "./raw-block";
import { RawInline } from "./raw-inline";
import { Subscript, Superscript } from "./script-marks";
import { LatexTableAttributes, TableCaption, TableFloat } from "./table-float";
import { BlockDirection } from "./text-direction";
import { Theorem } from "./theorem";

const APP_ITEM_LINK = /^oleafly:\/\/(?:note|project)\/[\w-]+\/?(?:#[^\s#]*)?$/iu;

export function createWysiwygExtensions(options: WysiwygExtensionOptions = {}): AnyExtension[] {
  const renderMath = options.renderMath ?? null;
  const localizeHref = options.localizeLinkHref ?? null;
  return [
    FunctionKeyTextGuard,
    StarterKit.configure({
      codeBlock: false,
      heading: false,
      horizontalRule: false,
      link: false,
      paragraph: false,
      text: false,
      underline: false,
    }),
    MarkdownUnderline,
    MarkdownParagraph,
    MarkdownHeading,
    TextAlignment,
    MarkdownCodeBlock.configure({ enableTabIndentation: true }),
    MarkdownText,
    MarkdownHorizontalRule.configure({ typedRule: options.markdownTyping ?? false }),
    MarkdownLink.configure({
      localizeHref,
      openHref: options.openLinkHref ?? null,
      // A link copied out of the preview carries the app's own address. On
      // macOS and Linux that is `tauri://localhost`, a scheme Tiptap refuses,
      // so the link was dropped before it could be made relative.
      isAllowedUri: (url, context) =>
        context.defaultValidate(url) || APP_ITEM_LINK.test(url) || (localizeHref !== null && localizeHref(url) !== null),
    }),
    LatexHeadingAttributes,
    MarkdownImage.configure({ inline: false, resolveAssetUrl: options.resolveAssetUrl ?? null }),
    MarkdownTable.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    LatexTableAttributes,
    Markdown,
    RawBlock,
    RawInline,
    MarkdownFootnotes,
    Superscript,
    Subscript,
    Highlight,
    PandocInline,
    MathInline.configure({ renderMath }),
    MathDisplay.configure({ renderMath }),
    Footnote,
    Theorem,
    TextColor,
    ColorBox,
    FigureCaption,
    Figure.configure({ resolveAssetUrl: options.resolveAssetUrl ?? null }),
    TableCaption,
    TableFloat,
    BlockDirection,
  ];
}

export const WYSIWYG_EXTENSIONS: AnyExtension[] = createWysiwygExtensions();
