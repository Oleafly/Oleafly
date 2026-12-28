import { safeBookColor, shade } from "@/components/library/Book";
import type { CoverProject } from "@/components/library/FolderCover";
import { cn } from "@/lib/utils";

const BACK =
  "M0 4a4 4 0 0 1 4-4h9c1.4 0 2.4.5 3.2 1.5l.9 1.1c.6.7 1.4 1.1 2.4 1.1H32a4 4 0 0 1 4 4V44a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4z";
const FRONT = "M0 22a3 3 0 0 1 3-3h30a3 3 0 0 1 3 3v22a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4z";
const EDGE =
  "M.5 4.2A3.7 3.7 0 0 1 4.2.5M.5 22v22A3.5 3.5 0 0 0 4 47.5h28a3.5 3.5 0 0 0 3.5-3.5V22a2.5 2.5 0 0 0-2.5-2.5H3A2.5 2.5 0 0 0 .5 22z";
const SHEETS = [
  { x: 2.5, y: 10.5, width: 31 },
  { x: 4, y: 7, width: 28 },
] as const;

export function FolderMark({
  color: wanted,
  projects,
  className,
}: Readonly<{ color: string; projects: readonly CoverProject[]; className?: string }>) {
  const color = safeBookColor(wanted);
  return (
    <svg viewBox="0 0 36 48" aria-hidden="true" className={cn("block h-12 w-9 shrink-0", className)}>
      <path d={BACK} fill={shade(color, -22)} />
      {projects
        .slice(0, SHEETS.length)
        .map((project, index) => (
          <rect
            key={project.id}
            {...SHEETS[index]}
            height="20"
            rx="2"
            fill={project.color}
            stroke="#000"
            strokeOpacity=".12"
            strokeWidth=".7"
          />
        ))
        .reverse()}
      <path d={FRONT} fill={color} />
      <path d={EDGE} fill="none" stroke="#000" strokeOpacity=".12" />
    </svg>
  );
}
