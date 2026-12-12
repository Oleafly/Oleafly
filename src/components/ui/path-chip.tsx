import { FileIcon, FolderIcon } from "@/components/files/fileIcon";
import { INLINE_PILL_TEAL_BORDERED } from "@/components/ui/inline-token";
import { type PathTarget, usePathResolver } from "@/components/ui/path-resolver";
import { Tooltip } from "@/components/ui/tooltip";
import { useDisplayPath } from "@/lib/display-path";
import { basename, isSeparator, trimTrailingSeparators } from "@/lib/path-utils";
import { cn } from "@/lib/utils";

export const PATH_TOOLTIP_CLASS =
  "max-w-[min(30rem,calc(100vw-1rem))] font-mono text-[0.6875rem] font-normal leading-relaxed select-text";

const PATH_CHIP_CLASS =
  "group/chip mx-0 inline-flex max-w-full items-baseline gap-[0.2em] align-baseline font-medium leading-[normal] focus-visible:bg-focus focus-visible:text-focus-foreground dark:focus-visible:bg-focus dark:focus-visible:text-focus-foreground";

const PATH_ICON_CLASS = "size-[1em] shrink-0 self-center";

function pathSegments(path: string): { text: string; at: number }[] {
  const segments: { text: string; at: number }[] = [];
  let start = 0;
  for (let index = 0; index < path.length; index += 1) {
    if (!isSeparator(path[index])) continue;
    segments.push({ text: path.slice(start, index + 1), at: start });
    start = index + 1;
  }
  if (start < path.length) segments.push({ text: path.slice(start), at: start });
  return segments;
}

function pathName(path: string): string {
  const trimmed = trimTrailingSeparators(path, { keepRoot: true });
  return basename(trimmed) || trimmed;
}

export function PathTooltipLabel({ path }: Readonly<{ path: string }>) {
  return (
    <span dir="ltr" className="block text-left">
      {pathSegments(path).map((segment) => (
        <span key={segment.at} className="inline-block max-w-full">
          {segment.text}
        </span>
      ))}
    </span>
  );
}

export function PathChip({ target, label }: Readonly<{ target: PathTarget; label?: string }>) {
  const resolver = usePathResolver();
  const display = useDisplayPath();
  const base = pathName(target.path);
  return (
    <Tooltip
      label={<PathTooltipLabel path={display(target.absolutePath ?? target.path)} />}
      bubbleClassName={PATH_TOOLTIP_CLASS}
      side="top"
      className="max-w-full align-baseline"
    >
      <button
        type="button"
        onClick={() => resolver?.open(target)}
        className={cn(INLINE_PILL_TEAL_BORDERED, PATH_CHIP_CLASS)}
      >
        {target.kind === "folder" ? (
          <FolderIcon open={false} className={PATH_ICON_CLASS} />
        ) : (
          <FileIcon name={base} className={PATH_ICON_CLASS} />
        )}
        <span className="min-w-0 truncate group-hover/chip:underline">{label ?? base}</span>
      </button>
    </Tooltip>
  );
}
