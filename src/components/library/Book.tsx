import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { i18n } from "@/i18n";
import { Bookmark, BookmarkCheck, GitFork } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { randomFraction } from "@/lib/random";
import { hexColorValue } from "@/lib/text-appearance";

type Variant = "book" | "simple" | "stripe";

export const DEFAULT_BOOK_COLOR = "#1982c4";

export function safeBookColor(value: unknown): string {
  return hexColorValue(value) || DEFAULT_BOOK_COLOR;
}

export const BOOK_COLOR_OPTIONS: { name: string; hex: string }[] = [
  { name: "Blue", hex: DEFAULT_BOOK_COLOR },
  { name: "Cream", hex: "#fbf8cc" },
  { name: "Peach", hex: "#fde4cf" },
  { name: "Rose", hex: "#ffcfd2" },
  { name: "Pink", hex: "#f1c0e8" },
  { name: "Lilac", hex: "#cfbaf0" },
  { name: "Sky", hex: "#a3c4f3" },
  { name: "Aqua", hex: "#90dbf4" },
  { name: "Cyan", hex: "#8eecf5" },
  { name: "Mint", hex: "#98f5e1" },
  { name: "Spring", hex: "#b9fbc0" },
];

export function randomBookColor(): string {
  return BOOK_COLOR_OPTIONS[Math.floor(randomFraction() * BOOK_COLOR_OPTIONS.length)].hex;
}

export function bookColorLabels(): Record<string, string> {
  return {
    Blue: i18n.t(($) => $.library.colors.blue),
    Cream: i18n.t(($) => $.library.colors.cream),
    Peach: i18n.t(($) => $.library.colors.peach),
    Rose: i18n.t(($) => $.library.colors.rose),
    Pink: i18n.t(($) => $.library.colors.pink),
    Lilac: i18n.t(($) => $.library.colors.lilac),
    Sky: i18n.t(($) => $.library.colors.sky),
    Aqua: i18n.t(($) => $.library.colors.aqua),
    Cyan: i18n.t(($) => $.library.colors.cyan),
    Mint: i18n.t(($) => $.library.colors.mint),
    Spring: i18n.t(($) => $.library.colors.spring),
  };
}

export function useBookColorLabels(): Record<string, string> {
  const { t } = useTranslation(["library"]);
  const labels = useRef<{ t: unknown; names: Record<string, string> } | null>(null);
  if (labels.current?.t !== t) labels.current = { t, names: bookColorLabels() };
  return labels.current.names;
}

export function shade(hex: string, amt: number) {
  const n = Number.parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255;
  let g = (n >> 8) & 255;
  let b = n & 255;
  r = Math.max(0, Math.min(255, Math.round(r + amt)));
  g = Math.max(0, Math.min(255, Math.round(g + amt)));
  b = Math.max(0, Math.min(255, Math.round(b + amt)));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

export function brightness(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

export function inkOn(hex: string): string {
  return brightness(hex) > 0.72 ? "#1f2937" : "#ffffff";
}

export function TileCaption({ line, note, menu }: Readonly<{ line?: ReactNode; note?: ReactNode; menu?: ReactNode }>) {
  return (
    <div
      data-testid="project-card-caption"
      className={cn(
        "relative mt-2.5 px-0.5",
        menu && "group-hover:pr-7 has-[:focus-visible]:pr-7 has-[[data-state=open]]:pr-7",
      )}
    >
      <div className="min-w-0">
        {line ? <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">{line}</div> : null}
        {note ? (
          <div
            data-testid="project-card-date"
            title={typeof note === "string" ? note : undefined}
            className="mt-0.5 truncate text-xs text-muted-foreground"
          >
            {note}
          </div>
        ) : null}
      </div>
      {menu ? <div className="absolute bottom-0 right-0.5">{menu}</div> : null}
    </div>
  );
}

export function Book({
  title,
  color,
  textColor,
  illustration,
  date,
  engine,
  forkedFrom,
  kind,
  variant = "book",
  width = 150,
  onClick,
  onAuxClick,
  openLabel,
  starred,
  onStarToggle,
  menu,
  preview,
  onPreviewRequest,
  onPreviewCancel,
  dimmed = false,
  pressed,
  badge,
}: Readonly<{
  title: string;
  color?: string;
  textColor?: string;
  illustration?: ReactNode;
  date?: ReactNode;
  engine?: string;
  forkedFrom?: string | null;
  kind?: string;
  variant?: Variant;
  width?: number;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  onAuxClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  openLabel?: string;
  starred?: boolean;
  onStarToggle?: () => void;
  menu?: ReactNode;
  preview?: string | null;
  onPreviewRequest?: () => void;
  onPreviewCancel?: () => void;
  dimmed?: boolean;
  pressed?: boolean;
  badge?: ReactNode;
}>) {
  const { t } = useTranslation(["library"]);
  const coverColor = color ?? DEFAULT_BOOK_COLOR;
  const ink = textColor ?? inkOn(coverColor);
  const dark = shade(coverColor, -42);
  const [slideReady, setSlideReady] = useState(false);

  useEffect(() => {
    if (!preview) {
      setSlideReady(false);
      return;
    }
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setSlideReady(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [preview]);

  return (
    <div
      className="group relative w-full shrink-0 rounded-md"
      style={{ width }}
    >
      <button
        type="button"
        tabIndex={0}
        aria-label={openLabel ?? t(($) => $.library.projects.open, { name: title })}
        aria-pressed={pressed}
        onClick={onClick}
        onAuxClick={onAuxClick}
        onMouseEnter={onPreviewRequest}
        onMouseLeave={onPreviewCancel}
        onFocus={onPreviewRequest}
        onBlur={onPreviewCancel}
        className="block w-full cursor-pointer rounded-md border border-transparent text-left focus-visible:border-focus"
      >
        <div
          style={{ perspective: "1600px" }}
          className={cn(dimmed && "opacity-60 grayscale transition-[filter,opacity]")}
        >
        <div
          className={cn(
            "relative transition-transform duration-500 ease-out [transform-style:preserve-3d]",
            preview || variant === "simple"
              ? "group-hover:-translate-y-1"
              : "group-hover:[transform:rotateY(-18deg)_translateY(-2px)]"
          )}
          style={{ width: "100%", aspectRatio: "8.5 / 11" }}
        >
          <div className="absolute inset-0 translate-y-[6px] rounded-md" style={{ background: dark }} />
          <div
            className="absolute inset-x-0 bottom-0 translate-y-[3px] rounded-b-md"
            style={{
              height: 6,
              background: "#efe7d6",
              backgroundImage:
                "repeating-linear-gradient(to right, rgba(0,0,0,0.06) 0 1px, transparent 1px 3px)",
            }}
          />
          <div className="absolute inset-0 flex overflow-hidden rounded-md shadow-lg" style={{ background: coverColor }}>
            {variant !== "simple" && (
              <div className="w-2.5 shrink-0" style={{ background: dark, boxShadow: "1px 0 2px rgba(0,0,0,0.18)" }} />
            )}
            {variant === "stripe" && (
              <div className="absolute inset-x-0 top-0 h-8" style={{ background: dark, opacity: 0.5 }} />
            )}

            {illustration}

            <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-end p-3">
              {kind && (
                <span
                  data-testid="project-card-kind"
                  className="mb-1 text-[0.5625rem] font-semibold uppercase leading-none tracking-wide opacity-55"
                  style={{ color: ink }}
                >
                  {kind}
                </span>
              )}
              <span
                className="line-clamp-3 text-[0.8125rem] font-semibold leading-snug [overflow-wrap:anywhere]"
                style={{ color: ink }}
              >
                {title}
              </span>
            </div>

            {preview && (
              <div className={cn("absolute inset-0 z-[15] -translate-x-full overflow-hidden bg-white transition-transform duration-300 ease-out", slideReady && "group-hover:translate-x-0")}>
                <img
                  src={preview}
                  alt=""
                  draggable={false}
                  className="size-full object-cover object-top transition-transform duration-500 ease-out group-hover:scale-105"
                />
              </div>
            )}

            {badge ? <div className="pointer-events-none absolute right-1.5 top-1.5 z-20 flex">{badge}</div> : null}

            <div className="pointer-events-none absolute inset-0 rounded-md border border-black/10" />
          </div>
        </div>
        </div>
      </button>
      {onStarToggle && (
        <div
          className={cn("absolute top-2 z-20 flex items-center gap-0.5", badge ? "right-7" : "right-2")}
          style={{ color: ink }}
        >
          {(
            <button
              type="button"
              onClick={onStarToggle}
              aria-label={
                starred
                  ? t(($) => $.library.projects.favoriteRemove)
                  : t(($) => $.library.projects.favoriteAdd)
              }
              className={cn(
                "flex size-7 items-center justify-center rounded-md transition-all group-hover:bg-black/15 group-hover:backdrop-blur-sm hover:bg-black/25",
                starred ? "opacity-100" : "opacity-0 group-hover:opacity-100"
              )}
              style={{ color: starred ? "#f59e0b" : ink }}
            >
              {starred ? (
                <BookmarkCheck className="size-3.5 fill-current" />
              ) : (
                <Bookmark className="size-3.5" />
              )}
            </button>
          )}
        </div>
      )}
      <TileCaption
        line={
          engine ? (
            <>
              <span data-testid="project-card-engine" className="truncate">{engine}</span>
              {forkedFrom ? (
                <>
                  <span aria-hidden>•</span>
                  <Tooltip label={t(($) => $.library.projects.forkedFrom, { name: forkedFrom })} side="top">
                    <span
                      role="img"
                      aria-label={t(($) => $.library.projects.forkedFrom, { name: forkedFrom })}
                      className="inline-flex"
                    >
                      <GitFork aria-hidden className="size-3" />
                    </span>
                  </Tooltip>
                </>
              ) : null}
            </>
          ) : null
        }
        note={date}
        menu={menu}
      />
    </div>
  );
}
