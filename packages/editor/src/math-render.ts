import katex from "katex";
import "katex/dist/katex.min.css";
import type { MathExpression } from "./math-source";
import { editorMessage } from "./messages";
import {
  MAX_EXPRESSION_INPUT,
  paintTypstMath,
  type TypstMathTheme,
} from "./typst-math-render";

export {
  cachedTypstMath,
  cssColorToHex,
  paintTypstMath,
  renderTypstMath,
  setTypstMathHost,
  typstMathSnippet,
  typstMathTheme,
  typstMathVersion,
  type PaintTypstMathOptions,
  type TypstMathHost,
  type TypstMathOutcome,
  type TypstMathTheme,
} from "./typst-math-render";

export interface MathRenderResult {
  status: "ready" | "error";
  html: string;
  message?: string;
}

export interface MountedMathPreview {
  destroy(): void;
}

export type MathPreviewErrorDisplay = "message" | "hidden";

export interface MountMathPreviewOptions {
  expression: MathExpression;
  identity: string;
  isCurrent(): boolean;
  eager?: boolean;
  errorDisplay?: MathPreviewErrorDisplay;
  onPaint?(result: MathRenderResult): void;
  typstTheme?(): TypstMathTheme;
}

const MAX_RENDERED_OUTPUT = 256_000;
const MAX_CACHE_ENTRIES = 160;
const MAX_CACHE_BYTES = 2 * 1024 * 1024;

const SAFE_KATEX_ELEMENTS = new Set([
  "annotation",
  "g",
  "line",
  "math",
  "menclose",
  "mfrac",
  "mglyph",
  "mi",
  "mn",
  "mo",
  "mover",
  "mpadded",
  "mphantom",
  "mroot",
  "mrow",
  "mspace",
  "msqrt",
  "mstyle",
  "msub",
  "msubsup",
  "msup",
  "mtable",
  "mtd",
  "mtext",
  "mtr",
  "munder",
  "munderover",
  "path",
  "polyline",
  "rect",
  "semantics",
  "span",
  "svg",
]);

const SAFE_KATEX_ATTRIBUTES = new Set([
  "accent",
  "accentunder",
  "align",
  "aria-hidden",
  "class",
  "columnalign",
  "columnlines",
  "columnspacing",
  "d",
  "depth",
  "display",
  "displaystyle",
  "encoding",
  "equalcolumns",
  "equalrows",
  "fence",
  "fill",
  "frame",
  "framespacing",
  "height",
  "largeop",
  "linebreak",
  "linethickness",
  "lspace",
  "mathbackground",
  "mathcolor",
  "mathsize",
  "mathvariant",
  "maxsize",
  "minsize",
  "notation",
  "preserveaspectratio",
  "rowalign",
  "rowlines",
  "rowspacing",
  "rspace",
  "scriptlevel",
  "separator",
  "stretchy",
  "stroke",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-width",
  "style",
  "viewbox",
  "voffset",
  "width",
  "x",
  "x1",
  "x2",
  "xmlns",
  "y",
  "y1",
  "y2",
]);

const SAFE_STYLE_PROPERTIES = new Set([
  "background-color",
  "border",
  "border-bottom-style",
  "border-bottom-width",
  "border-color",
  "border-right-style",
  "border-right-width",
  "border-style",
  "border-top-style",
  "border-top-width",
  "border-width",
  "bottom",
  "color",
  "height",
  "left",
  "margin",
  "margin-left",
  "margin-right",
  "margin-top",
  "min-width",
  "padding-left",
  "position",
  "text-shadow",
  "top",
  "transform",
  "vertical-align",
  "width",
]);

/**
 * The part of KaTeX's macro context (MacroContextInterface) that the preview
 * macros use. KaTeX types a function macro's argument as a plain object.
 */
interface MacroContext {
  future(): { text: string };
  popToken(): { text: string };
  consumeArg(delimiters?: string[]): unknown;
}

type PreviewMacro = string | ((context: object) => string);

// \label{key}, or cleveref's \label[type]{key}. Labels belong to the LaTeX
// build, so the preview reads past the label and renders nothing for it.
function dropLabel(context: object): string {
  const macro = context as MacroContext;
  if (macro.future().text === "[") {
    macro.popToken();
    macro.consumeArg(["]"]);
  }
  macro.consumeArg();
  return "";
}

// \ref{key}, \eqref{key} and the like. The preview cannot know the number, so
// it shows the placeholder LaTeX itself prints for an unresolved reference.
function unresolvedReference(placeholder: string): PreviewMacro {
  return (context) => {
    const macro = context as MacroContext;
    if (macro.future().text === "*") macro.popToken();
    macro.consumeArg();
    return String.raw`\text{${placeholder}}`;
  };
}

/**
 * Macros for LaTeX commands KaTeX lacks. Build a new map for every render:
 * KaTeX writes \gdef definitions (including the ones behind \tag and
 * \nonumber) into the map it gets, so a shared map would leak them from one
 * preview into the next.
 */
function previewMacros(document: DocumentMacros): Record<string, PreviewMacro> {
  const reference = unresolvedReference("??");
  return {
    "\\ensuremath": "#1",
    ...document,
    "\\label": dropLabel,
    "\\ref": reference,
    "\\pageref": reference,
    "\\autoref": reference,
    "\\nameref": reference,
    "\\cref": reference,
    "\\Cref": reference,
    "\\eqref": unresolvedReference("(??)"),
    "\\shoveleft": "#1",
    "\\shoveright": "#1",
  };
}

// KaTeX has no multline. gather gives each of its lines a centred row, which
// is close enough for a preview.
const MULTLINE = /\\(begin|end)\{multline(\*?)\}/gu;

function katexSource(body: string): string {
  return body.replace(MULTLINE, String.raw`\$1{gather$2}`);
}

const renderCache = new Map<
  string,
  { result: MathRenderResult; bytes: number }
>();
let renderCacheBytes = 0;
const visibilityCallbacks = new Map<Element, () => void>();
let visibilityObserver: IntersectionObserver | null = null;

export type DocumentMacros = Readonly<Record<string, string>>;

const NO_DOCUMENT_MACROS: DocumentMacros = {};
const macroSignatures = new WeakMap<DocumentMacros, string>();

function macroSignature(macros: DocumentMacros): string {
  let signature = macroSignatures.get(macros);
  if (signature === undefined) {
    signature = JSON.stringify(Object.entries(macros));
    macroSignatures.set(macros, signature);
  }
  return signature;
}

function cacheKey(body: string, display: boolean, macros: DocumentMacros): string {
  return `${display ? "display" : "inline"}\0${body}\0${macroSignature(macros)}`;
}

function readCached(key: string): MathRenderResult | null {
  const cached = renderCache.get(key);
  if (!cached) return null;
  renderCache.delete(key);
  renderCache.set(key, cached);
  return cached.result;
}

function writeCached(key: string, result: MathRenderResult) {
  const bytes =
    key.length * 2 +
    result.html.length * 2 +
    (result.message?.length ?? 0) * 2;
  const previous = renderCache.get(key);
  if (previous) renderCacheBytes -= previous.bytes;
  renderCache.delete(key);
  renderCache.set(key, { result, bytes });
  renderCacheBytes += bytes;

  while (
    renderCache.size > MAX_CACHE_ENTRIES ||
    renderCacheBytes > MAX_CACHE_BYTES
  ) {
    const oldest = renderCache.entries().next().value as
      | [string, { result: MathRenderResult; bytes: number }]
      | undefined;
    if (!oldest) break;
    renderCache.delete(oldest[0]);
    renderCacheBytes -= oldest[1].bytes;
  }
}

function conciseKatexError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return (
    raw
      .replace(/^KaTeX parse error:\s*/iu, "")
      .replace(/^ParseError:\s*/iu, "")
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, 180) || editorMessage("math.unsupported")
  );
}

function sanitizeStyle(style: string): string {
  if (/url\s*\(|expression\s*\(|@import/iu.test(style)) return "";
  return style
    .split(";")
    .map((declaration) => {
      const colon = declaration.indexOf(":");
      if (colon < 1) return "";
      const property = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration.slice(colon + 1).trim();
      if (!SAFE_STYLE_PROPERTIES.has(property)) return "";
      if (!/^[\w\s.,%()#+*/-]+$/u.test(value)) return "";
      return `${property}:${value}`;
    })
    .filter(Boolean)
    .join(";");
}

/**
 * KaTeX already emits a closed, local DOM tree when trust is disabled. This
 * second boundary retains only the tags and attributes KaTeX needs, strips all
 * URL-bearing/event attributes, and never accepts application-authored HTML.
 */
function sanitizeKatexHtml(html: string): string {
  if (typeof document === "undefined") return "";
  const template = document.createElement("template");
  template.innerHTML = html;

  for (const element of template.content.querySelectorAll("*")) {
    const tag = element.localName.toLowerCase();
    if (!SAFE_KATEX_ELEMENTS.has(tag)) {
      element.replaceWith(document.createTextNode(element.textContent ?? ""));
      continue;
    }
    sanitizeKatexAttributes(element);
  }
  return template.innerHTML;
}

function sanitizeKatexAttributes(element: Element): void {
  for (const attribute of [...element.attributes]) {
    const name = attribute.name.toLowerCase();
    if (!SAFE_KATEX_ATTRIBUTES.has(name) || name.startsWith("on")) {
      element.removeAttribute(attribute.name);
      continue;
    }
    if (name === "style") {
      const safeStyle = sanitizeStyle(attribute.value);
      if (safeStyle) element.setAttribute("style", safeStyle);
      else element.removeAttribute("style");
    }
  }
}

export function renderMathExpression(
  body: string,
  display: boolean,
  macros: DocumentMacros = NO_DOCUMENT_MACROS,
): MathRenderResult {
  if (body.length > MAX_EXPRESSION_INPUT) {
    return {
      status: "error",
      html: "",
      message: editorMessage("math.tooLong", { characters: body.length }),
    };
  }
  if (!body.trim()) {
    return {
      status: "error",
      html: "",
      message: editorMessage("math.empty"),
    };
  }

  const key = cacheKey(body, display, macros);
  const cached = readCached(key);
  if (cached) return cached;

  let result: MathRenderResult;
  try {
    const rendered = katex.renderToString(katexSource(body), {
      displayMode: display,
      output: "htmlAndMathml",
      throwOnError: true,
      strict: "error",
      trust: false,
      maxExpand: 200,
      maxSize: 10,
      globalGroup: false,
      macros: previewMacros(macros),
    });
    if (rendered.length > MAX_RENDERED_OUTPUT) {
      result = {
        status: "error",
        html: "",
        message: editorMessage("math.outputTooLarge"),
      };
    } else {
      const sanitized = sanitizeKatexHtml(rendered);
      result = sanitized
        ? { status: "ready", html: sanitized }
        : {
            status: "error",
            html: "",
            message: editorMessage("math.unsafeOutput"),
          };
    }
  } catch (error) {
    result = {
      status: "error",
      html: "",
      message: conciseKatexError(error),
    };
  }

  writeCached(key, result);
  return result;
}

const ENVIRONMENT_SOURCE = /^\\begin\{([^{}]+)\}([\s\S]*)\\end\{\1\}$/u;
const NEEDS_ALIGNMENT = /(?:^|[^\\])(?:&|\\\\)/u;
const NUMBERED_ENVIRONMENTS = new Set(["equation", "align", "gather", "alignat", "flalign", "multline", "eqnarray"]);

function unnumbered(source: string): string {
  const environment = ENVIRONMENT_SOURCE.exec(source);
  if (!environment || !NUMBERED_ENVIRONMENTS.has(environment[1])) return source;
  return String.raw`\begin{${environment[1]}*}${environment[2]}\end{${environment[1]}*}`;
}

/**
 * Renders LaTeX math source for a preview: a whole environment block such as
 * `\begin{align}...\end{align}`, or a bare body. The preview cannot know the
 * real equation numbers, so numbered environments render without them. An
 * environment KaTeX lacks (eqnarray, flalign, displaymath, math) falls back to
 * its body, wrapped in `aligned` when the body has rows or columns.
 */
export function renderMathSource(
  source: string,
  display: boolean,
  macros: DocumentMacros = NO_DOCUMENT_MACROS,
): MathRenderResult {
  const direct = renderMathExpression(unnumbered(source), display, macros);
  if (direct.status === "ready") return direct;
  const environment = ENVIRONMENT_SOURCE.exec(source);
  const body = environment?.[2].trim();
  if (!body) return direct;
  const wrapped = NEEDS_ALIGNMENT.test(body) ? String.raw`\begin{aligned}${body}\end{aligned}` : body;
  const fallback = renderMathExpression(wrapped, display, macros);
  return fallback.status === "ready" ? fallback : direct;
}

function closingDelimiter(delimiter: MathExpression["delimiter"]): string {
  if (delimiter === String.raw`\(`) return String.raw`\)`;
  if (delimiter === String.raw`\[`) return String.raw`\]`;
  return delimiter;
}

function previewErrorMessage(expression: MathExpression): string {
  return expression.status === "incomplete"
    ? editorMessage("math.missingClosing", {
        delimiter: closingDelimiter(expression.delimiter),
      })
    : editorMessage("math.notRendered");
}

function applyPreviewResult(
  host: HTMLElement,
  container: HTMLElement,
  expression: MathExpression,
  result: MathRenderResult,
  errorDisplay: MathPreviewErrorDisplay,
) {
  container.replaceChildren();
  if (result.status === "ready") {
    host.hidden = false;
    container.classList.remove("is-error");
    container.removeAttribute("aria-label");
    container.innerHTML = result.html;
    return;
  }

  container.classList.add("is-error");
  if (errorDisplay === "hidden") {
    host.hidden = true;
    return;
  }
  const error = document.createElement("span");
  error.className = "math-preview-error";
  error.setAttribute("role", "status");
  error.textContent = result.message ?? previewErrorMessage(expression);
  container.append(error);
}

function observePreviewVisibility(
  element: HTMLElement,
  onVisible: () => void,
): () => void {
  if (typeof IntersectionObserver !== "function") {
    const timer = setTimeout(onVisible, 0);
    return () => clearTimeout(timer);
  }

  visibilityObserver ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const callback = visibilityCallbacks.get(entry.target);
        visibilityCallbacks.delete(entry.target);
        visibilityObserver?.unobserve(entry.target);
        callback?.();
      }
      if (visibilityCallbacks.size === 0) {
        visibilityObserver?.disconnect();
        visibilityObserver = null;
      }
    },
    { rootMargin: "240px" },
  );

  visibilityCallbacks.set(element, onVisible);
  visibilityObserver.observe(element);
  return () => {
    visibilityCallbacks.delete(element);
    visibilityObserver?.unobserve(element);
    if (visibilityCallbacks.size === 0) {
      visibilityObserver?.disconnect();
      visibilityObserver = null;
    }
  };
}

export function mountMathPreview(
  host: HTMLElement,
  options: MountMathPreviewOptions,
): MountedMathPreview {
  const { expression } = options;
  host.classList.add(
    "math-preview",
    expression.display ? "is-display" : "is-inline",
  );
  host.dataset.mathPreviewIdentity = options.identity;
  host.setAttribute("contenteditable", "false");
  host.setAttribute(
    "aria-label",
    `${expression.display ? "Display" : "Inline"} math preview: ${
      expression.body.length > 240
        ? `${expression.body.slice(0, 239)}…`
        : expression.body
    }`,
  );

  const output = document.createElement("span");
  output.className = "math-preview-output";
  output.setAttribute("aria-live", "polite");
  const loading = document.createElement("span");
  loading.className = "math-preview-loading";
  loading.textContent = editorMessage("math.previewing");
  output.append(loading);
  host.append(output);

  let destroyed = false;
  let cancelTypst = () => {};
  const paint = () => {
    if (
      destroyed ||
      !options.isCurrent() ||
      host.dataset.mathPreviewIdentity !== options.identity
    ) {
      return;
    }
    if (options.typstTheme && expression.status === "complete") {
      cancelTypst = paintTypstMath(output, expression.body, options.typstTheme(), {
        onPaint: (outcome) => {
          if (destroyed) return;
          const failed = outcome.status === "failed";
          host.hidden = failed && options.errorDisplay === "hidden";
          options.onPaint?.(
            failed
              ? { status: "error", html: "", message: outcome.message }
              : { status: "ready", html: "" },
          );
        },
      });
      return;
    }
    const result =
      expression.status === "incomplete"
        ? {
            status: "error" as const,
            html: "",
            message: previewErrorMessage(expression),
          }
        : renderMathExpression(expression.body, expression.display);
    if (
      destroyed ||
      !options.isCurrent() ||
      host.dataset.mathPreviewIdentity !== options.identity
    ) {
      return;
    }
    applyPreviewResult(
      host,
      output,
      expression,
      result,
      options.errorDisplay ?? "message",
    );
    options.onPaint?.(result);
  };
  let stopObserving = () => {};
  if (options.eager) {
    paint();
  } else {
    stopObserving = observePreviewVisibility(host, paint);
  }

  return {
    destroy() {
      destroyed = true;
      cancelTypst();
      stopObserving();
    },
  };
}
