import {
  Children,
  createContext,
  isValidElement,
  memo,
  type ReactNode,
  Suspense,
  useContext,
  useRef,
  useSyncExternalStore,
} from "react";
import rehypeKatex from "rehype-katex";
import ReactMarkdown, { type Components, type ExtraProps, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { allowRemoteImage, remoteImage, remoteImageAllowed, subscribeRemoteImages } from "@/lib/remote-image";
import { rehypeTextDirection } from "@/lib/rehype-text-direction";
import { cn } from "@/lib/utils";
import { HighlightedCode } from "./code-highlighter";
import { CopyableBlock } from "./copyable-block";
import { useCodeBlockActions } from "./markdown";
import { MermaidDiagram } from "./mermaid-diagram";
import { PathChip } from "./path-chip";
import { type PathTarget, usePathResolver } from "./path-resolver";
import { RemoteImageNotice } from "./remote-image-notice";
import { RenderCache } from "./render-cache";
import {
  type StreamingMarkdownState,
  updateStreamingMarkdown,
} from "./streaming-markdown";

const codeBlockClassName =
  "overflow-x-auto rounded-xl bg-code-block px-5 py-4 text-[0.85em]";

const MAX_CACHED_DOCUMENTS = 200;
const MAX_CACHED_DOCUMENT_CHARS = 1_000_000;

const TRAIL = "dataTrail";
const LEADING_PUNCTUATION = /^[\p{Pe}\p{Pf}\p{Po}]+/u;
const URL_SCHEME = /^[a-z][a-z\d+.-]*:/i;

const MarkdownPaths = createContext(false);
const MarkdownLive = createContext(false);

interface HastText {
  type: "text";
  value: string;
}

interface HastElement {
  type: "element";
  tagName: string;
  properties: Record<string, unknown>;
  children: HastNode[];
}

type HastNode = HastText | HastElement | { type: "comment" | "raw" | "doctype" };

interface HastParent {
  children: HastNode[];
}

function glueTrailingPunctuation(parent: HastParent): void {
  const { children } = parent;
  for (let index = 0; index < children.length; index += 1) {
    const node = children[index];
    if (node.type !== "element" || node.tagName === "pre") continue;
    const next = children[index + 1];
    if ((node.tagName === "code" || node.tagName === "a") && next?.type === "text") {
      const trail = LEADING_PUNCTUATION.exec(next.value)?.[0];
      if (trail) {
        node.properties[TRAIL] = trail;
        next.value = next.value.slice(trail.length);
      }
    }
    if (node.tagName !== "code") glueTrailingPunctuation(node);
  }
}

function rehypeTrailingPunctuation() {
  return glueTrailingPunctuation;
}

function codeText(children: ReactNode) {
  return Children.toArray(children)
    .filter((child): child is string | number =>
      typeof child === "string" || typeof child === "number"
    )
    .join("");
}

function codeLanguage(className?: string) {
  return className?.match(/(?:^|\s)language-([^\s]+)/)?.[1]?.toLowerCase();
}

function trailOf(node: ExtraProps["node"]): string | undefined {
  const trail = node?.properties?.[TRAIL];
  return typeof trail === "string" ? trail : undefined;
}

function linkPath(href: string | undefined): string | null {
  if (!href || href.startsWith("#") || URL_SCHEME.test(href)) return null;
  const path = href.split("#", 1)[0];
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

function useResolvedPath(text: string | null): PathTarget | null {
  const paths = useContext(MarkdownPaths);
  const resolver = usePathResolver();
  if (!paths || !resolver || !text) return null;
  return resolver.resolve(text);
}

function GluedPathChip({ target, label, trail }: Readonly<{ target: PathTarget; label?: string; trail?: string }>) {
  if (!trail) return <PathChip target={target} label={label} />;
  return (
    <span className="whitespace-nowrap">
      <PathChip target={target} label={label} />
      {trail}
    </span>
  );
}

function InlineCode({ children, trail }: Readonly<{ children?: ReactNode; trail?: string }>) {
  const target = useResolvedPath(codeText(children));
  if (target) return <GluedPathChip target={target} trail={trail} />;
  return (
    <>
      <code className="rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-[0.8em] font-medium text-primary">
        {children}
      </code>
      {trail}
    </>
  );
}

function MarkdownLink({ href, children, trail }: Readonly<{ href?: string; children?: ReactNode; trail?: string }>) {
  const target = useResolvedPath(linkPath(href));
  if (target) return <GluedPathChip target={target} label={codeText(children) || undefined} trail={trail} />;
  return (
    <>
      <a href={href} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
        <MarkdownPaths.Provider value={false}>{children}</MarkdownPaths.Provider>
      </a>
      {trail}
    </>
  );
}

function MarkdownImage({ src, alt }: Readonly<{ src?: string; alt?: string }>) {
  const remote = src ? remoteImage(src) : null;
  const allowed = useSyncExternalStore(subscribeRemoteImages, () => !remote || remoteImageAllowed(remote.url));
  if (!remote || allowed) return <img src={src} alt={alt ?? ""} className="max-w-full" />;
  return <RemoteImageNotice host={remote.host} alt={alt} onLoad={() => allowRemoteImage(remote.url)} />;
}

function CodeBlockActionSlot({ language, source }: Readonly<{ language: string | undefined; source: string }>) {
  const Actions = useCodeBlockActions();
  const live = useContext(MarkdownLive);
  if (!Actions || live) return null;
  return (
    <Suspense fallback={null}>
      <Actions language={language} source={source} />
    </Suspense>
  );
}

function listDigits(start: number | undefined, children: ReactNode): string | undefined {
  const items = Children.toArray(children).filter(isValidElement).length;
  const digits = String((start ?? 1) + Math.max(items, 1) - 1).length;
  return digits > 1 ? String(Math.min(digits, 3)) : undefined;
}

export const markdownComponents: Components = {
  p: ({ children, dir }) => <p dir={dir} className="mb-2 leading-relaxed last:mb-0">{children}</p>,
  ul: ({ children, dir }) => <ul dir={dir} className="mb-2 ms-4 list-disc space-y-1">{children}</ul>,
  ol: ({ children, start, dir }) => (
    <ol dir={dir} start={start} data-digits={listDigits(start, children)} className="mb-2 ms-4 list-decimal space-y-1">
      {children}
    </ol>
  ),
  li: ({ children, className, dir }) => (
    <li dir={dir} className={cn("leading-relaxed marker:text-muted-foreground", dir && "ms-4 -me-4 text-start", className)}>{children}</li>
  ),
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => <del className="text-muted-foreground line-through">{children}</del>,
  a: ({ href, children, node }) => (
    <MarkdownLink href={href} trail={trailOf(node)}>
      {children}
    </MarkdownLink>
  ),
  h1: ({ children, dir }) => <h1 dir={dir} className="mb-1 text-base font-semibold">{children}</h1>,
  h2: ({ children, dir }) => <h2 dir={dir} className="mb-1 text-[0.95em] font-semibold">{children}</h2>,
  h3: ({ children, dir }) => <h3 dir={dir} className="mb-1 text-[0.9em] font-semibold">{children}</h3>,
  hr: () => <hr className="my-2 border-border" />,
  blockquote: ({ children, dir }) => (
    <blockquote dir={dir} className="my-2 rounded-md bg-muted/40 px-3 py-1.5 italic text-muted-foreground">{children}</blockquote>
  ),
  pre: ({ children }) => {
    const childNodes = Children.toArray(children);
    const child = childNodes.length === 1 ? childNodes[0] : null;
    if (
      isValidElement<{ className?: string; children?: ReactNode }>(child) &&
      codeLanguage(child.props.className) === "mermaid"
    ) {
      const source = codeText(child.props.children).replace(/\n$/, "");
      return (
        <CopyableBlock source={source} className="mb-2">
          <MermaidDiagram key={source} source={source} />
        </CopyableBlock>
      );
    }
    const code = isValidElement<{ className?: string; children?: ReactNode }>(child) ? child.props : null;
    const source = codeText(code ? code.children : children).replace(/\n$/, "");
    return (
      <CopyableBlock
        source={source}
        className="mb-2"
        actions={<CodeBlockActionSlot language={codeLanguage(code?.className)} source={source} />}
      >
        <pre data-select-all-scope className={codeBlockClassName}>{children}</pre>
      </CopyableBlock>
    );
  },
  code: ({ className, children, node }) => {
    const text = codeText(children);
    const language = codeLanguage(className);
    const trail = trailOf(node);
    if (language || text.includes("\n")) {
      return (
        <>
          <HighlightedCode className={className} language={language} source={text} />
          {trail}
        </>
      );
    }
    return (
      <InlineCode trail={trail}>
        {children}
      </InlineCode>
    );
  },
  table: ({ children }) => (
    <div className="mb-2 overflow-x-auto">
      <table className="w-full border-collapse text-[0.85em]">{children}</table>
    </div>
  ),
  th: ({ children, dir }) => <th dir={dir} className="border border-border px-2 py-1 text-start font-semibold">{children}</th>,
  td: ({ children, dir }) => <td dir={dir} className="border border-border px-2 py-1 align-top">{children}</td>,
  img: ({ src, alt }) => <MarkdownImage src={typeof src === "string" ? src : undefined} alt={alt} />,
};

const remarkPlugins: Options["remarkPlugins"] = [[remarkGfm, { singleTilde: false }], remarkMath];

export interface MarkdownDocumentOptions {
  readonly namespace?: string;
  readonly rehypePlugins?: NonNullable<Options["rehypePlugins"]>;
  readonly components?: Components;
  readonly urlTransform?: Options["urlTransform"];
}

const documentCaches = new Map<string, RenderCache<ReactNode>>();

function documentCache(namespace: string): RenderCache<ReactNode> {
  let documents = documentCaches.get(namespace);
  if (!documents) {
    documents = new RenderCache<ReactNode>(MAX_CACHED_DOCUMENTS, MAX_CACHED_DOCUMENT_CHARS);
    documentCaches.set(namespace, documents);
  }
  return documents;
}

export function renderMarkdownDocument(source: string, cache = true, options: MarkdownDocumentOptions = {}): ReactNode {
  const documents = documentCache(options.namespace ?? "plain");
  if (cache) {
    const cached = documents.get(source);
    if (cached !== undefined) return cached;
  }
  const rendered = ReactMarkdown({
    remarkPlugins,
    rehypePlugins: [
      ...(options.rehypePlugins ?? []),
      rehypeTextDirection,
      rehypeKatex,
      ...(options.components ? [] : [rehypeTrailingPunctuation]),
    ],
    components: options.components ?? markdownComponents,
    urlTransform: options.urlTransform,
    children: source,
  });
  if (cache) documents.set(source, rendered, source.length + 1);
  return rendered;
}

export function isMarkdownDocumentCached(source: string): boolean {
  return documentCache("plain").has(source);
}

export function clearMarkdownDocumentCache(): void {
  for (const documents of documentCaches.values()) documents.clear();
}

function MarkdownDocument({ children, cache = true }: Readonly<{ children: string; cache?: boolean }>) {
  return <>{renderMarkdownDocument(children, cache)}</>;
}

const SettledMarkdownBlock = memo(function SettledMarkdownBlock({
  source,
  cache = true,
  live = false,
}: Readonly<{
  source: string;
  cache?: boolean;
  live?: boolean;
}>) {
  return (
    <MarkdownLive.Provider value={live}>
      <MarkdownDocument cache={cache}>{source}</MarkdownDocument>
    </MarkdownLive.Provider>
  );
});

export default function MarkdownRenderer({
  children,
  className,
  streaming = false,
  paths = false,
}: Readonly<{
  children: string;
  className?: string;
  streaming?: boolean;
  paths?: boolean;
}>) {
  const streamingState = useRef<StreamingMarkdownState | null>(null);
  const livePartition = streaming
    ? updateStreamingMarkdown(streamingState.current, children)
    : null;
  const preservedPartition = !streaming
    && streamingState.current?.source === children
    && !streamingState.current.tail.raw
    ? streamingState.current
    : null;
  const partition = livePartition ?? preservedPartition;
  if (livePartition) streamingState.current = livePartition;
  else if (!preservedPartition) streamingState.current = null;
  const tailKey = partition
    ? `${children.length - partition.tail.source.length}`
    : "0";
  const partitionedContent = partition
    ? partition.settled.map((block) => (
        <SettledMarkdownBlock key={block.key} source={block.source} />
      ))
    : [];
  if (partition?.tail.source) {
    partitionedContent.push(
      partition.tail.raw ? (
        <div
          key={tailKey}
          data-streaming-raw="true"
          dir="auto"
          className="whitespace-pre-wrap break-words [unicode-bidi:plaintext]"
        >
          {partition.tail.source}
        </div>
      ) : (
        <SettledMarkdownBlock
          key={tailKey}
          source={partition.tail.source}
          cache={false}
          live={streaming}
        />
      ),
    );
  }
  return (
    <div
      data-streaming-markdown={streaming ? "true" : undefined}
      className={cn(
        "min-w-0 select-text [&_.katex-display]:overflow-x-auto",
        className,
      )}
    >
      <MarkdownPaths.Provider value={paths}>
        {partition ? (
          partitionedContent
        ) : (
          <MarkdownDocument>{children}</MarkdownDocument>
        )}
      </MarkdownPaths.Provider>
    </div>
  );
}
