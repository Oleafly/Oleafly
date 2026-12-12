import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { lazy } from "@/lib/preloadable";

const AgentMark = lazy(
  () => import("./agent-marks").then((module) => ({ default: module.AgentMark })),
  { warm: true },
);

export function AgentLogo({
  agentId,
  size = 18,
  title,
}: Readonly<{
  agentId: string;
  size?: number;
  title?: string;
}>) {
  return (
    <Suspense
      fallback={
        <span className="block shrink-0" style={{ width: size, height: size }}>
          <Skeleton className="block size-full" />
        </span>
      }
    >
      <AgentMark agentId={agentId} size={size} title={title} />
    </Suspense>
  );
}
