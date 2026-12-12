import type { ComponentProps, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { FileIcon } from "@/components/files/fileIcon";
import { basename, dirname } from "@/lib/path-utils";
import { cn } from "@/lib/utils";

type FileChangeDensity = "compact" | "comfortable";

export function FileChangeName({
  path,
  label,
  density = "compact",
}: Readonly<{ path: string; label?: ReactNode; density?: FileChangeDensity }>) {
  const folder = dirname(path);
  const name = label ?? basename(path);
  if (density === "comfortable") {
    return (
      <>
        <FileIcon name={path} className="size-4 shrink-0" />
        <span className="min-w-0">
          <span className="block truncate text-xs font-medium text-foreground">{name}</span>
          {folder ? <span className="block truncate text-[0.625rem] text-muted-foreground">{folder}</span> : null}
        </span>
      </>
    );
  }
  return (
    <>
      <FileIcon name={path} className="size-4 shrink-0" />
      <span className="min-w-0 truncate text-xs font-medium text-foreground">{name}</span>
      {folder ? <span className="min-w-0 flex-1 truncate text-[0.625rem] text-muted-foreground">{folder}</span> : null}
    </>
  );
}

interface FileChangeRowProps extends Omit<ComponentProps<"div">, "children"> {
  path: string;
  density?: FileChangeDensity;
  openLabel?: string;
  onOpen?: () => void;
  expanded?: boolean;
  controls?: string;
  describedBy?: string;
  openTestId?: string;
  tag?: ReactNode;
  stat?: ReactNode;
  action?: ReactNode;
  status?: ReactNode;
}

export function FileChangeRow({
  path,
  density = "compact",
  openLabel,
  onOpen,
  expanded,
  controls,
  describedBy,
  openTestId,
  tag,
  stat,
  action,
  status,
  className,
  ...props
}: Readonly<FileChangeRowProps>) {
  const name = (
    <>
      {expanded === undefined ? null : (
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
            expanded && "rotate-90",
          )}
        />
      )}
      <FileChangeName path={path} density={density} />
    </>
  );
  const interactive = onOpen != null || action != null;
  return (
    <div
      data-file-change={path}
      {...props}
      className={cn(
        "group flex min-w-0 items-center gap-1.5 px-1.5",
        interactive && "transition-colors hover:bg-accent/60 focus-within:bg-accent/60",
        density === "comfortable" ? "h-9" : "h-7",
        className,
      )}
    >
      {onOpen ? (
        <button
          type="button"
          aria-label={path}
          aria-expanded={expanded}
          aria-controls={controls}
          aria-describedby={describedBy}
          data-testid={openTestId}
          data-tooltip={openLabel}
          onClick={onOpen}
          className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded text-left focus-visible:bg-focus focus-visible:text-focus-foreground"
        >
          {name}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-1.5">{name}</span>
      )}
      {tag}
      {stat}
      {action}
      {status}
    </div>
  );
}
