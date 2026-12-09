import { createContext, type ReactNode, useContext } from "react";

export interface PathTarget {
  readonly path: string;
  readonly kind: "file" | "folder";
  readonly absolutePath?: string;
}

export interface PathResolver {
  resolve(text: string): PathTarget | null;
  open(target: PathTarget): void;
}

const PathResolverContext = createContext<PathResolver | null>(null);

export function PathResolverProvider({
  resolver,
  children,
}: Readonly<{ resolver: PathResolver | null; children: ReactNode }>) {
  return <PathResolverContext.Provider value={resolver}>{children}</PathResolverContext.Provider>;
}

export function usePathResolver(): PathResolver | null {
  return useContext(PathResolverContext);
}
