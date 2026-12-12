import { type ComponentType, createContext, type ReactNode, Suspense, useContext } from "react";
import { lazy } from "@/lib/preloadable";
import "katex/dist/katex.min.css";
import { cn } from "@/lib/utils";

export interface CodeBlockInfo {
  readonly language: string | undefined;
  readonly source: string;
}

const CodeBlockActions = createContext<ComponentType<CodeBlockInfo> | null>(null);

export function CodeBlockActionsProvider({
  actions,
  children,
}: Readonly<{ actions: ComponentType<CodeBlockInfo> | null; children: ReactNode }>) {
  return <CodeBlockActions.Provider value={actions}>{children}</CodeBlockActions.Provider>;
}

export function useCodeBlockActions(): ComponentType<CodeBlockInfo> | null {
  return useContext(CodeBlockActions);
}

let rendererModule: Promise<typeof import("./markdown-renderer")> | null = null;

function loadMarkdownRenderer() {
  rendererModule ??= import("./markdown-renderer");
  return rendererModule;
}

export function prefetchMarkdownRenderer() {
  if (rendererModule || typeof window === "undefined") return;
  const schedule =
    window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1));
  schedule(() => {
    void loadMarkdownRenderer();
  });
}

const MarkdownRenderer = lazy(loadMarkdownRenderer);

export function Markdown({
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
  return (
    <Suspense
      fallback={
        <div className={cn("min-w-0 select-text whitespace-pre-wrap break-words", className)}>
          {children}
        </div>
      }
    >
      <MarkdownRenderer className={className} streaming={streaming} paths={paths}>
        {children}
      </MarkdownRenderer>
    </Suspense>
  );
}
