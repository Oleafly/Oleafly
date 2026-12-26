import type { StepKind } from "@oleafly/actions";
import {
  AlignLeft, AppWindow, ArrowDownAZ, BookOpen, Braces, ChartNoAxesColumn, CircleCheck, CircleSlash, CircleStop, CircleX, Eraser, ExternalLink, FileCode2, FileText, GitCompareArrows, Globe, Hash,
  Image, List, type LucideIcon, Minimize2, Package, Play, Presentation, Quote, Rocket, SlidersHorizontal, Sparkles, SpellCheck, Star, Table, Terminal, Workflow, Wrench,
} from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { StepState } from "./runs";

export const ACTION_ICONS: Readonly<Record<string, LucideIcon>> = {
  play: Play, book: BookOpen, list: List, quote: Quote, hash: Hash, check: SpellCheck, align: AlignLeft, sort: ArrowDownAZ, compare: GitCompareArrows, package: Package, shrink: Minimize2, image: Image,
  external: ExternalLink, sparkles: Sparkles, chart: ChartNoAxesColumn, globe: Globe, file: FileText, slides: Presentation, table: Table, sliders: SlidersHorizontal, eraser: Eraser, terminal: Terminal,
  rocket: Rocket, wrench: Wrench, star: Star,
};

export const STEP_ICONS: Readonly<Record<StepKind, LucideIcon>> = { program: Terminal, script: FileCode2, app: AppWindow, snippet: Braces, action: Workflow, assistant: Sparkles };

export function ActionIcon({ name, className }: Readonly<{ name: string; className?: string }>) {
  const Icon = Object.hasOwn(ACTION_ICONS, name) ? ACTION_ICONS[name] : Play;
  return <Icon aria-hidden className={cn("size-4 shrink-0", className)} />;
}

function StateGlyph({ state }: Readonly<{ state: StepState }>) {
  switch (state) {
    case "waiting":
      return <span className="size-2 rounded-full border border-muted-foreground/50" />;
    case "running":
      return <Spinner size="xs" />;
    case "ok":
      return <CircleCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />;
    case "failed":
      return <CircleX className="size-3.5 text-destructive" />;
    case "skipped":
      return <CircleSlash className="size-3.5 text-muted-foreground" />;
    case "stopped":
      return <CircleStop className="size-3.5 text-muted-foreground" />;
  }
}

export function StateIcon({ state }: Readonly<{ state: StepState }>) {
  return (
    <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center">
      <StateGlyph state={state} />
    </span>
  );
}
