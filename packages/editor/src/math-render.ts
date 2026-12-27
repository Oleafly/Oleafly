import katex from "katex";
import "katex/dist/katex.min.css";
import { type MathMacro, type MathPrelude, NO_MATH_PRELUDE } from "./math-macros";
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
const MAX_EXPANSIONS = 200;
const MAX_PRELUDE_EXPANSIONS = 1_000;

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
  consumeArgs(count: number): { text: string }[][];
}

interface MacroExpansion {
  tokens: { text: string }[];
  numArgs: number;
}

type PreviewMacro = string | MacroExpansion | ((context: object) => string | MacroExpansion);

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

function chooseBy(marker: string): PreviewMacro {
  return (context) => {
    const [tested, matching, other] = (context as MacroContext).consumeArgs(3);
    return { tokens: tested.length === 1 && tested[0].text === marker ? matching : other, numArgs: 0 };
  };
}

/**
 * Macros for LaTeX commands KaTeX lacks. Build a new map for every render:
 * KaTeX writes \gdef definitions (including the ones behind \tag and
 * \nonumber) into the map it gets, so a shared map would leak them from one
 * preview into the next.
 */
function previewMacros(): Record<string, PreviewMacro> {
  const reference = unresolvedReference("??");
  return {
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
    "\\ensuremath": "#1",
    "\\xspace": "",
    "\\protect": "",
    "\\mbox": String.raw`\text{#1}`,
    "\\IfBooleanTF": chooseBy(String.raw`\BooleanTrue`),
    "\\IfBooleanT": String.raw`\IfBooleanTF{#1}{#2}{}`,
    "\\IfBooleanF": String.raw`\IfBooleanTF{#1}{}{#2}`,
    "\\IfNoValueTF": chooseBy(String.raw`\NoValue`),
    "\\IfNoValueT": String.raw`\IfNoValueTF{#1}{#2}{}`,
    "\\IfNoValueF": String.raw`\IfNoValueTF{#1}{}{#2}`,
    "\\IfValueTF": String.raw`\IfNoValueTF{#1}{#3}{#2}`,
    "\\IfValueT": String.raw`\IfNoValueTF{#1}{}{#2}`,
    "\\IfValueF": String.raw`\IfNoValueTF{#1}{#2}{}`,
  };
}

const KEPT_MACROS: ReadonlySet<string> = new Set(Object.keys(previewMacros()));
const MAX_COMPILED_PRELUDES = 200;
const knownToKatex = new Map<string, boolean>();
const compiledPreludes = new Map<string, Record<string, PreviewMacro>>();

function defineInto(macros: Record<string, PreviewMacro>, tex: string): boolean {
  try {
    katex.renderToString(tex, { macros, globalGroup: true, throwOnError: true, strict: "ignore", trust: false });
    return true;
  } catch {
    return false;
  }
}

function replacesKatexCommand({ name }: MathMacro): boolean {
  let known = knownToKatex.get(name);
  if (known === undefined) {
    known = !defineInto({}, `\\newcommand{\\${name}}{}`);
    knownToKatex.set(name, known);
  }
  return known;
}

function compiledPrelude(key: string, macros: readonly MathMacro[]): Record<string, PreviewMacro> {
  let compiled = compiledPreludes.get(key);
  if (!compiled) {
    compiled = previewMacros();
    for (const { name, tex } of macros) {
      if (!KEPT_MACROS.has(`\\${name}`)) for (const definition of tex) defineInto(compiled, definition);
    }
    if (compiledPreludes.size >= MAX_COMPILED_PRELUDES) compiledPreludes.clear();
    compiledPreludes.set(key, compiled);
  }
  return { ...compiled };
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

function cacheKey(body: string, display: boolean, prelude: MathPrelude): string {
  return `${display ? "display" : "inline"}\0${prelude.key}\0${body}`;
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

function renderWithMacros(
  body: string,
  display: boolean,
  macros: Record<string, PreviewMacro>,
  maxExpand: number,
): MathRenderResult {
  try {
    const rendered = katex.renderToString(katexSource(body), {
      displayMode: display,
      output: "htmlAndMathml",
      throwOnError: true,
      strict: "error",
      trust: false,
      maxExpand,
      maxSize: 10,
      globalGroup: false,
      macros,
    });
    if (rendered.length > MAX_RENDERED_OUTPUT) {
      return {
        status: "error",
        html: "",
        message: editorMessage("math.outputTooLarge"),
      };
    }
    const sanitized = sanitizeKatexHtml(rendered);
    return sanitized
      ? { status: "ready", html: sanitized }
      : {
          status: "error",
          html: "",
          message: editorMessage("math.unsafeOutput"),
        };
  } catch (error) {
    return {
      status: "error",
      html: "",
      message: conciseKatexError(error),
    };
  }
}

function renderWithPrelude(body: string, display: boolean, prelude: MathPrelude): MathRenderResult {
  const plain = () => renderWithMacros(body, display, previewMacros(), MAX_EXPANSIONS);
  if (prelude.macros.length === 0) return plain();
  const render = (key: string, macros: readonly MathMacro[]) =>
    renderWithMacros(body, display, compiledPrelude(key, macros), MAX_PRELUDE_EXPANSIONS);
  const first = render(prelude.key, prelude.macros);
  if (first.status === "ready") return first;
  const added = prelude.macros.filter((macro) => !replacesKatexCommand(macro));
  const second = added.length === prelude.macros.length || added.length === 0 ? first : render(`added\0${prelude.key}`, added);
  if (second.status === "ready") return second;
  const third = plain();
  return third.status === "ready" ? third : first;
}

export function renderMathExpression(
  body: string,
  display: boolean,
  prelude: MathPrelude = NO_MATH_PRELUDE,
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

  const key = cacheKey(body, display, prelude);
  const cached = readCached(key);
  if (cached) return cached;
  const result = renderWithPrelude(body, display, prelude);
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
  prelude: MathPrelude = NO_MATH_PRELUDE,
): MathRenderResult {
  const direct = renderMathExpression(unnumbered(source), display, prelude);
  if (direct.status === "ready") return direct;
  const environment = ENVIRONMENT_SOURCE.exec(source);
  const body = environment?.[2].trim();
  if (!body) return direct;
  const wrapped = NEEDS_ALIGNMENT.test(body) ? String.raw`\begin{aligned}${body}\end{aligned}` : body;
  const fallback = renderMathExpression(wrapped, display, prelude);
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
