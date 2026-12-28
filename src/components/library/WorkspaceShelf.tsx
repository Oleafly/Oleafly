import type { CoverProject } from "@/components/library/FolderCover";

const HEIGHTS = ["86%", "66%", "94%", "74%"];

export function WorkspaceShelf({ projects }: Readonly<{ projects: readonly CoverProject[] }>) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-5 w-[22px] shrink-0 items-end gap-[1.5px] border-b-[1.5px] border-foreground/30 px-px"
    >
      {projects.slice(0, HEIGHTS.length).map((project, index) => (
        <span
          key={project.id}
          className="flex-1 rounded-t-[1.5px] border border-b-0 border-black/10"
          style={{ height: HEIGHTS[index], backgroundColor: project.color }}
        />
      ))}
    </span>
  );
}
