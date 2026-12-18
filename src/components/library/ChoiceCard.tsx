import { useId } from "react";
import { ArrowRight } from "lucide-react";
import { CheckBadge } from "@/components/ui/check-badge";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

const IMAGE_WIDTH = 720;
const IMAGE_HEIGHT = 406;

function TrailingMark({ busy, pressed }: Readonly<{ busy: boolean; pressed: boolean | undefined }>) {
  if (busy) return <Spinner size="sm" className="text-muted-foreground" />;
  if (pressed !== undefined) return pressed ? <CheckBadge /> : null;
  return (
    <ArrowRight
      aria-hidden="true"
      className="size-3.5 shrink-0 text-muted-foreground/50 transition-transform group-enabled:group-hover:translate-x-0.5 group-enabled:group-hover:text-foreground"
    />
  );
}

export function ChoiceCard({
  image,
  title,
  description,
  onClick,
  testId,
  tour,
  disabled = false,
  busy = false,
  compact = false,
  pressed,
  onDoubleClick,
}: Readonly<{
  image: string;
  title: string;
  description: string;
  onClick: () => void;
  testId: string;
  tour?: string;
  disabled?: boolean;
  busy?: boolean;
  compact?: boolean;
  pressed?: boolean;
  onDoubleClick?: () => void;
}>) {
  const descriptionId = useId();
  return (
    <button
      type="button"
      data-testid={testId}
      data-tour={tour}
      disabled={disabled}
      aria-busy={busy || undefined}
      aria-describedby={descriptionId}
      aria-pressed={pressed}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      className={cn(
        "group relative flex h-full select-none flex-col overflow-hidden rounded-xl border bg-card text-left shadow-sm transition-all",
        "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-primary after:opacity-0 after:transition-opacity",
        "enabled:hover:-translate-y-0.5 enabled:hover:border-primary enabled:hover:shadow-md enabled:hover:after:opacity-100",
        "focus-visible:border-primary focus-visible:after:opacity-100 disabled:cursor-default disabled:opacity-60",
        pressed && "border-primary after:border-2 after:opacity-100",
      )}
    >
      <img
        src={image}
        alt=""
        aria-hidden="true"
        width={IMAGE_WIDTH}
        height={IMAGE_HEIGHT}
        draggable={false}
        loading="eager"
        decoding="async"
        className={cn(
          "pointer-events-none w-full select-none bg-[#acd2f8] object-cover",
          compact ? "aspect-[9/4]" : "aspect-[16/9]",
        )}
      />
      <span className={cn("flex min-w-0 flex-1 flex-col", compact ? "gap-1 p-3" : "gap-1.5 p-3.5")}>
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-sm font-semibold text-foreground">{title}</span>
          <TrailingMark busy={busy} pressed={pressed} />
        </span>
        <span id={descriptionId} className="text-xs leading-relaxed text-muted-foreground">
          {description}
        </span>
      </span>
    </button>
  );
}
