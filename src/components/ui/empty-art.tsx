import { Suspense } from "react";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import type { SmallEmptyArtName } from "./empty-art-scenes";

const LARGE_EMPTY_ART = ["share", "fork", "file", "compileLog", "annotations", "logCleared", "usage", "tools"] as const;
const LARGE: ReadonlySet<string> = new Set(LARGE_EMPTY_ART);

export type LargeEmptyArtName = (typeof LARGE_EMPTY_ART)[number];
export type EmptyArtName = SmallEmptyArtName | LargeEmptyArtName;

const Scene = lazy(() => import("./empty-art-scenes").then((m) => ({ default: m.EmptyArtScene })), { warm: true });

export function EmptyArt({ name, className }: Readonly<{ name: EmptyArtName; className?: string }>) {
  const large = LARGE.has(name);
  return (
    <svg
      viewBox={large ? "0 0 240 160" : "0 0 200 110"}
      aria-hidden="true"
      data-empty-art={name}
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("h-auto w-full shrink-0", large ? "max-w-[16rem]" : "max-w-[12.5rem]", className)}
    >
      <Suspense fallback={null}>
        <Scene name={name} />
      </Suspense>
    </svg>
  );
}
