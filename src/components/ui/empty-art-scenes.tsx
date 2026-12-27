import { type ReactNode, useId } from "react";
import { remoteLabelColor } from "@/lib/peer-colors";
import { cn } from "@/lib/utils";
import type { EmptyArtName, LargeEmptyArtName } from "./empty-art";

const LINE = "stroke-muted-foreground/25 dark:stroke-border";
const SHAPE = cn("fill-muted/70", LINE);
const SHEET = cn("fill-muted", LINE);
const OUTLINE = cn("fill-none", LINE);
const BAR = "fill-muted-foreground/15";
const INK = "fill-muted-foreground/60";
const INK_LINE = "fill-none stroke-muted-foreground/60";
const ACCENT = "fill-primary";
const ACCENT_LINE = "fill-none stroke-primary";
const DASHED = "[stroke-dasharray:4_3]";
const SURFACE = "fill-background stroke-muted-foreground/60";
const RING = "stroke-background [stroke-width:3]";
const ON_ACCENT = "fill-none stroke-primary-foreground [stroke-width:2]";

function Bar({ x, y, w, h = 5 }: Readonly<{ x: number; y: number; w: number; h?: number }>) {
  return <rect className={BAR} x={x} y={y} width={w} height={h} rx={h / 2} />;
}

function Floor({ rx }: Readonly<{ rx: number }>) {
  return <ellipse className={BAR} cx={100} cy={104} rx={rx} ry={3.5} />;
}

function Lens({ x, y, r = 16 }: Readonly<{ x: number; y: number; r?: number }>) {
  return (
    <>
      <circle className={SURFACE} cx={x} cy={y} r={r} />
      <line className={cn(OUTLINE, DASHED)} x1={x - r * 0.5} y1={y} x2={x + r * 0.5} y2={y} />
      <line className={INK_LINE} style={{ strokeWidth: 4 }} x1={x + r * 0.72} y1={y + r * 0.72} x2={x + r * 1.35} y2={y + r * 1.35} />
    </>
  );
}

function Sparkle({ x, y, s, className }: Readonly<{ x: number; y: number; s: number; className: string }>) {
  const c = s * 0.15;
  return (
    <path
      className={className}
      d={`M${x} ${y - s}C${x + c} ${y - c} ${x + c} ${y - c} ${x + s} ${y}C${x + c} ${y + c} ${x + c} ${y + c} ${x} ${y + s}C${x - c} ${y + c} ${x - c} ${y + c} ${x - s} ${y}C${x - c} ${y - c} ${x - c} ${y - c} ${x} ${y - s}Z`}
    />
  );
}

function SearchBar({ y, typed = 0 }: Readonly<{ y: number; typed?: number }>) {
  return (
    <>
      <rect className={SHAPE} x={39} y={y} width={122} height={22} rx={11} />
      <circle className={INK_LINE} cx={53} cy={y + 11} r={4} />
      <line className={INK_LINE} x1={56} y1={y + 14} x2={59} y2={y + 17} />
      {typed > 0 ? <Bar x={64} y={y + 9} w={typed} h={4} /> : null}
      <rect className={ACCENT} x={typed > 0 ? 67 + typed : 65} y={y + 5} width={2} height={12} rx={1} />
    </>
  );
}

function KeyCap({ x, y, size }: Readonly<{ x: number; y: number; size: number }>) {
  return (
    <>
      <rect className={SHAPE} x={x} y={y} width={size} height={size + 4} rx={7} />
      <rect className={cn("fill-background", LINE)} x={x + 4} y={y + 3} width={size - 8} height={size - 8} rx={5} />
    </>
  );
}

function PlusBadge({ x, y }: Readonly<{ x: number; y: number }>) {
  return (
    <>
      <circle className={cn(ACCENT, RING)} cx={x} cy={y} r={11} />
      <path className={ON_ACCENT} d={`M${x - 5} ${y}h10M${x} ${y - 5}v10`} />
    </>
  );
}

const PEOPLE = {
  daniel: { hue: 212, name: "Daniel" },
  sofia: { hue: 152, name: "Sofia" },
  elena: { hue: 335, name: "Elena" },
} as const;

type PersonId = keyof typeof PEOPLE;

const MORE_PEOPLE = 2;

function Photo({ clip, who, x, y, r }: Readonly<{ clip: string; who: PersonId; x: number; y: number; r: number }>) {
  const id = `${clip}-${who}-${x}`;
  return (
    <>
      <clipPath id={id}>
        <circle cx={x} cy={y} r={r} />
      </clipPath>
      <image
        href={`/people/${who}.webp`}
        x={x - r}
        y={y - r}
        width={r * 2}
        height={r * 2}
        preserveAspectRatio="xMidYMid slice"
        clipPath={`url(#${id})`}
      />
    </>
  );
}

function Present({ clip, who, x }: Readonly<{ clip: string; who: PersonId; x: number }>) {
  return (
    <>
      <circle className="fill-background" cx={x} cy={21} r={8.1} />
      <Photo clip={clip} who={who} x={x} y={21} r={6.5} />
      <circle className="fill-none" stroke={remoteLabelColor(PEOPLE[who].hue)} strokeWidth={1.3} cx={x} cy={21} r={7.3} />
    </>
  );
}

function CaretFlag({ clip, who, x, line }: Readonly<{ clip: string; who: PersonId; x: number; line: number }>) {
  const { hue, name } = PEOPLE[who];
  const colour = remoteLabelColor(hue);
  return (
    <>
      <rect fill={colour} x={x} y={line - 3} width={1.8} height={10} rx={0.9} />
      <rect fill={colour} x={x} y={line - 13.5} width={name.length * 4.1 + 14} height={9.5} rx={4.75} />
      <Photo clip={clip} who={who} x={x + 5} y={line - 8.75} r={3.4} />
      <text className="fill-white" x={x + 10.3} y={line - 6.4} fontSize={6.3} fontWeight={600}>
        {name}
      </text>
    </>
  );
}

function LiveShare() {
  const clip = useId().replaceAll(/[^\w-]/gu, "");
  return (
    <>
      <rect className={SHAPE} x={20} y={10} width={200} height={136} rx={9} />
      {[31, 38, 45].map((x) => (
        <circle key={x} className={INK} cx={x} cy={21} r={1.9} />
      ))}
      <line className={OUTLINE} x1={20} y1={32} x2={220} y2={32} />
      <Bar x={56} y={19} w={30} h={4} />
      <circle className="fill-success" cx={96} cy={21} r={2.1} />
      <path className="fill-none stroke-success" style={{ strokeWidth: 1.2 }} d="M100 17.8a4.5 4.5 0 0 1 0 6.4M92 17.8a4.5 4.5 0 0 0 0 6.4" />
      <Present clip={clip} who="elena" x={158} />
      <Present clip={clip} who="sofia" x={170} />
      <Present clip={clip} who="daniel" x={182} />
      <rect className="fill-background" x={190.4} y={12.9} width={19.2} height={16.2} rx={8.1} />
      <rect className="fill-muted" x={192} y={14.5} width={16} height={13} rx={6.5} />
      <text className="fill-muted-foreground" x={200} y={23.2} fontSize={6.3} fontWeight={600} textAnchor="middle">
        {`+${MORE_PEOPLE}`}
      </text>
      <Bar x={32} y={42} w={64} h={6} />
      {(
        [
          [62, 168],
          [80, 152],
          [98, 160],
          [116, 136],
        ] as const
      ).map(([y, w]) => (
        <Bar key={y} x={32} y={y} w={w} h={4} />
      ))}
      <rect fill={remoteLabelColor(PEOPLE.sofia.hue)} opacity={0.24} x={30} y={77.5} width={74} height={9} rx={2} />
      <CaretFlag clip={clip} who="daniel" x={150} line={62} />
      <CaretFlag clip={clip} who="sofia" x={104} line={80} />
      <CaretFlag clip={clip} who="elena" x={70} line={116} />
      <rect className={ACCENT} x={176} y={95} width={1.8} height={10} rx={0.9} />
      <ellipse className={BAR} cx={120} cy={154} rx={92} ry={2.6} />
    </>
  );
}

const FORK_GLYPH = "M12 15a3 3 0 1 0 0 6a3 3 0 1 0 0-6zM6 3a3 3 0 1 0 0 6a3 3 0 1 0 0-6zM18 3a3 3 0 1 0 0 6a3 3 0 1 0 0-6zM18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9M12 12v3";

function ProjectCard({ x, copy }: Readonly<{ x: number; copy: boolean }>) {
  return (
    <>
      <rect className={SHAPE} x={x} y={22} width={88} height={112} rx={8} />
      {copy ? <path className={ACCENT} d={`M${x} 42V30a8 8 0 0 1 8-8h72a8 8 0 0 1 8 8v12z`} /> : null}
      {[10, 16, 22].map((dx) => (
        <circle key={dx} className={copy ? "fill-primary-foreground/70" : INK} cx={x + dx} cy={32} r={1.7} />
      ))}
      {copy ? null : <line className={OUTLINE} x1={x} y1={42} x2={x + 88} y2={42} />}
      <Bar x={x + 10} y={50} w={42} h={5} />
      <Bar x={x + 10} y={62} w={66} h={4} />
      <Bar x={x + 10} y={70} w={54} h={4} />
      <Bar x={x + 10} y={78} w={60} h={4} />
      <line className={INK_LINE} x1={x + 14} y1={96} x2={x + 74} y2={96} />
      {[14, 34, 54, 74].map((dx) => (
        <circle key={dx} className={SURFACE} cx={x + dx} cy={96} r={3.2} />
      ))}
      {[10, 34, 58].map((dx) => (
        <rect
          key={dx}
          className={copy ? cn(OUTLINE, DASHED) : "fill-muted-foreground/25"}
          x={x + dx}
          y={110}
          width={20}
          height={12}
          rx={3}
        />
      ))}
    </>
  );
}

function ForkCopy() {
  return (
    <>
      <ellipse className={BAR} cx={120} cy={148} rx={100} ry={3} />
      <ProjectCard x={14} copy={false} />
      <ProjectCard x={138} copy />
      <circle className={cn(ACCENT, RING)} cx={120} cy={78} r={14} />
      <path className={ON_ACCENT} vectorEffect="non-scaling-stroke" style={{ strokeWidth: 1.6 }} transform="translate(111 69) scale(0.75)" d={FORK_GLYPH} />
    </>
  );
}

const GLYPHS = {
  comment:
    "M-6 -6h12a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-6l-4 3.5v-3.5h-2a1.5 1.5 0 0 1-1.5-1.5v-7a1.5 1.5 0 0 1 1.5-1.5zM-3.5 -2h7M-3.5 1h4.5",
  caret: "M-5 4l5-8l5 8M-7 6.5h14",
  region: "M-6 -6h12v12h-12z",
  strike: "M-6 -4h12M-6 4h8",
  error: "M-3 -7h6l4 4v6l-4 4h-6l-4-4v-6zM-2.5 -2.5l5 5M2.5 -2.5l-5 5",
  warning: "M0 -6.5l6.5 11.5h-13zM0 -2v3.6M0 3.6v.2",
} as const;

function LogGlyph({ x, y, glyph, className }: Readonly<{ x: number; y: number; glyph: "error" | "warning"; className: string }>) {
  return <path className={cn("fill-none", className)} vectorEffect="non-scaling-stroke" transform={`translate(${x} ${y}) scale(0.42)`} d={GLYPHS[glyph]} />;
}

function Tile({
  x,
  y,
  size,
  glyph,
  strong = false,
  dashed = false,
}: Readonly<{ x: number; y: number; size: number; glyph: keyof typeof GLYPHS; strong?: boolean; dashed?: boolean }>) {
  const place = `translate(${x} ${y}) scale(${(size / 28).toFixed(3)})`;
  return (
    <>
      <rect className={SHAPE} x={x - size / 2} y={y - size / 2} width={size} height={size} rx={size * 0.28} />
      <path
        className={cn(strong ? "fill-none stroke-foreground/70" : INK_LINE, dashed && DASHED)}
        vectorEffect="non-scaling-stroke"
        transform={place}
        d={GLYPHS[glyph]}
      />
      {glyph === "strike" ? (
        <path className="fill-none stroke-destructive" vectorEffect="non-scaling-stroke" transform={place} d="M-7.5 0h15" />
      ) : null}
    </>
  );
}

function pagePath(x: number, y: number, w: number, h: number, r = 4, fold = 12): string {
  return `M${x} ${y + r}a${r} ${r} 0 0 1 ${r}-${r}h${w - fold - r}l${fold} ${fold}v${h - fold - r}a${r} ${r} 0 0 1-${r} ${r}h-${w - 2 * r}a${r} ${r} 0 0 1-${r}-${r}z`;
}

function PdfTag({ x, y }: Readonly<{ x: number; y: number }>) {
  return (
    <>
      <rect className="fill-destructive" x={x} y={y} width={22} height={11} rx={3} />
      <text className="fill-white" x={x + 11} y={y + 8} fontSize={6.5} fontWeight={600} textAnchor="middle">
        PDF
      </text>
    </>
  );
}

function FannedPages({ left, right, front }: Readonly<{ left: ReactNode; right: ReactNode; front: ReactNode }>) {
  return (
    <>
      <ellipse className={BAR} cx={120} cy={146} rx={58} ry={3.5} />
      <g transform="rotate(-14 120 138)">
        <path className={SHEET} d={pagePath(70, 38, 60, 78)} />
        <path className={OUTLINE} d="M118 38v9a3 3 0 0 0 3 3h9" />
        {left}
      </g>
      <g transform="rotate(14 120 138)">
        <path className={SHEET} d={pagePath(110, 38, 60, 78)} />
        <path className={OUTLINE} d="M158 38v9a3 3 0 0 0 3 3h9" />
        {right}
      </g>
      <path className={ACCENT} d={pagePath(90, 26, 60, 80, 5, 14)} />
      <path className="fill-primary-foreground/45" d="M136 26v11a3 3 0 0 0 3 3h11z" />
      {front}
    </>
  );
}

function Coin({ x, y, className }: Readonly<{ x: number; y: number; className: string }>) {
  return (
    <>
      <path className={className} d={`M${x - 20} ${y}v8a20 7 0 0 0 40 0v-8`} />
      <ellipse className={className} cx={x} cy={y} rx={20} ry={7} />
    </>
  );
}

function Pointer({ x, y }: Readonly<{ x: number; y: number }>) {
  return (
    <path
      className={SURFACE}
      style={{ strokeWidth: 1.3 }}
      transform={`translate(${x} ${y})`}
      d="M0 0v13l3.4-3.2l2.6 5.6l2.4-1.1l-2.6-5.5h4.6z"
    />
  );
}

const ART = {
  settings: (
    <>
      {[0, 90, 135, 180, 225, 270, 315].map((angle) => (
        <rect key={angle} className={SHAPE} x={94} y={23} width={12} height={13} rx={2} transform={`rotate(${angle} 100 55)`} />
      ))}
      <rect className={cn(ACCENT_LINE, DASHED)} x={94} y={23} width={12} height={13} rx={2} transform="rotate(45 100 55)" />
      <circle className={SHAPE} cx={100} cy={55} r={24} />
      <circle className={OUTLINE} cx={100} cy={55} r={8} />
      <Floor rx={34} />
    </>
  ),
  dictionary: (
    <>
      <rect className={SHAPE} x={36} y={26} width={128} height={62} rx={10} />
      <Bar x={48} y={40} w={30} h={6} />
      <Bar x={84} y={40} w={38} h={6} />
      <Bar x={128} y={40} w={24} h={6} />
      <path className="fill-none stroke-destructive" d="M84 51q2.4-3 4.75 0t4.75 0t4.75 0t4.75 0t4.75 0t4.75 0t4.75 0t4.75 0" />
      <Bar x={48} y={62} w={60} h={6} />
      <Bar x={114} y={62} w={38} h={6} />
      <Bar x={48} y={74} w={40} h={6} />
      <path className={ACCENT_LINE} d="M78 34C88 14 116 12 128 32" />
      <path className={ACCENT_LINE} d="M121 30L128 32L129 25" />
    </>
  ),
  snippets: (
    <>
      <rect className={SHAPE} x={26} y={44} width={48} height={22} rx={11} />
      <line className={ACCENT_LINE} style={{ strokeWidth: 2 }} x1={41} y1={49} x2={37} y2={61} />
      <Bar x={46} y={52} w={20} h={6} />
      <path className={INK_LINE} d="M80 55H104M99 50L104 55L99 60" />
      <rect className={cn(OUTLINE, DASHED)} x={112} y={22} width={62} height={66} rx={8} />
      <Bar x={120} y={32} w={42} />
      <Bar x={126} y={42} w={32} />
      <Bar x={126} y={52} w={38} />
      <Bar x={120} y={62} w={36} />
      <Bar x={120} y={72} w={22} />
    </>
  ),
  actions: (
    <>
      <rect className={SHAPE} x={30} y={12} width={78} height={24} rx={8} />
      <path className={INK_LINE} d="M41 20l4 4l-4 4" />
      <Bar x={52} y={21.5} w={42} />
      <path className={OUTLINE} d="M46 36V47" />
      <rect className={SHAPE} x={30} y={47} width={78} height={24} rx={8} />
      <circle className={INK} cx={43} cy={59} r={2.5} />
      <Bar x={52} y={56.5} w={30} />
      <path className={cn(OUTLINE, DASHED)} d="M46 71V82" />
      <rect className={cn(OUTLINE, DASHED)} x={30} y={82} width={78} height={20} rx={8} />
      <path className={INK_LINE} d="M108 24H128a10 10 0 0 1 10 10V38" />
      <path className={cn(OUTLINE, DASHED)} d="M108 92H128a10 10 0 0 0 10 -10V78" />
      <circle className={cn(ACCENT, RING)} cx={138} cy={58} r={18} />
      <path className="fill-primary-foreground" d="M133.5 50.5a1.2 1.2 0 0 1 1.8 -1l10.6 7.4a1.3 1.3 0 0 1 0 2.2l-10.6 7.4a1.2 1.2 0 0 1 -1.8 -1Z" />
      <Sparkle x={170} y={30} s={6} className={INK} />
    </>
  ),
  skills: (
    <>
      <rect className={SHAPE} x={62} y={22} width={56} height={70} rx={8} transform="rotate(-12 90 57)" />
      <rect className={SHAPE} x={82} y={22} width={56} height={70} rx={8} transform="rotate(12 110 57)" />
      <rect className={SHAPE} x={72} y={16} width={56} height={74} rx={8} />
      <Sparkle x={100} y={48} s={13} className={ACCENT} />
      <Sparkle x={116} y={30} s={5} className={INK} />
      <Bar x={84} y={74} w={32} />
      <Floor rx={34} />
    </>
  ),
  servers: (
    <>
      {[26, 54].map((y) => (
        <g key={y}>
          <rect className={SHAPE} x={40} y={y} width={76} height={22} rx={6} />
          <circle className={y === 26 ? ACCENT : INK} cx={52} cy={y + 11} r={2.5} />
          <circle className={INK} cx={60} cy={y + 11} r={2.5} />
          <Bar x={80} y={y + 9} w={26} h={4} />
        </g>
      ))}
      <path className={INK_LINE} d="M116 65C134 65 134 84 146 84" />
      <rect className={SHAPE} x={146} y={78} width={14} height={12} rx={3} />
      <path className={INK_LINE} d="M160 81H166M160 87H166" />
      <line className={cn(OUTLINE, DASHED)} x1={170} y1={84} x2={182} y2={84} />
      <Floor rx={46} />
    </>
  ),
  packs: (
    <>
      <rect className={SHAPE} x={82} y={12} width={62} height={72} rx={6} />
      <rect className={SHAPE} x={73} y={18} width={62} height={72} rx={6} />
      <rect className={SHAPE} x={64} y={24} width={62} height={74} rx={6} />
      <rect className={ACCENT} x={72} y={33} width={26} height={5} rx={2.5} />
      <Bar x={72} y={44} w={44} h={4} />
      <rect className={BAR} x={72} y={54} width={20} height={24} rx={3} />
      <rect className={BAR} x={96} y={54} width={20} height={24} rx={3} />
      <Bar x={72} y={85} w={28} h={4} />
    </>
  ),
  languages: (
    <>
      <circle className={SHAPE} cx={94} cy={52} r={34} />
      <ellipse className={OUTLINE} cx={94} cy={52} rx={14} ry={34} />
      <path className={OUTLINE} d="M60 52H128M64 36H124M64 68H124" />
      <circle className={cn(ACCENT, RING)} cx={128} cy={82} r={13} />
      <path className={ON_ACCENT} d="M128 75v12M123 83l5 5l5-5" />
    </>
  ),
  logs: (
    <>
      <rect className={SHAPE} x={34} y={14} width={114} height={78} rx={8} />
      {[44, 51, 58].map((x) => (
        <circle key={x} className={INK} cx={x} cy={24} r={2} />
      ))}
      <line className={OUTLINE} x1={34} y1={32} x2={148} y2={32} />
      {(
        [
          [ACCENT, 42],
          ["fill-amber-500", 54],
          ["fill-destructive", 66],
          [ACCENT, 78],
        ] as const
      ).map(([level, y]) => (
        <g key={y}>
          <circle className={level} cx={44} cy={y} r={2.5} />
          <Bar x={52} y={y - 2} w={14} h={4} />
          <Bar x={70} y={y - 2} w={44} h={4} />
        </g>
      ))}
      <Lens x={142} y={76} />
    </>
  ),
  commands: (
    <>
      <SearchBar y={10} />
      {[1, 0.55, 0.25].map((opacity, index) => (
        <rect key={opacity} className={cn(OUTLINE, DASHED)} style={{ opacity }} x={48} y={42 + index * 20} width={104} height={13} rx={6.5} />
      ))}
    </>
  ),
  templates: (
    <>
      <path className={SHAPE} d="M62 12H118L138 32V98H62Z" />
      <path className={OUTLINE} d="M118 12V32H138" />
      <Bar x={72} y={40} w={40} h={6} />
      <rect className={BAR} x={72} y={52} width={26} height={28} rx={3} />
      <rect className={BAR} x={102} y={52} width={26} height={28} rx={3} />
      <Bar x={72} y={86} w={30} h={4} />
      <PlusBadge x={138} y={92} />
    </>
  ),
  projects: (
    <>
      <SearchBar y={8} />
      <rect className={SHAPE} x={56} y={42} width={26} height={54} rx={4} />
      <Bar x={61} y={52} w={16} h={4} />
      <Bar x={61} y={60} w={12} h={4} />
      <rect className={SHAPE} x={87} y={38} width={26} height={58} rx={4} />
      <Bar x={92} y={48} w={16} h={4} />
      <Bar x={92} y={56} w={12} h={4} />
      <rect className={cn(OUTLINE, DASHED)} x={118} y={42} width={26} height={54} rx={4} />
    </>
  ),
  search: (
    <>
      <path className={OUTLINE} d="M56 28V90M70 60V76" />
      {(
        [
          [0, 20],
          [1, 36],
          [1, 52],
          [2, 68],
          [1, 84],
        ] as const
      ).map(([level, y]) => (
        <g key={y}>
          <rect className={SHAPE} x={48 + level * 14} y={y} width={9} height={9} rx={2} />
          <Bar x={62 + level * 14} y={y + 2} w={40 - level * 6} />
        </g>
      ))}
      <Lens x={138} y={58} r={18} />
    </>
  ),
  noMatches: (
    <>
      <SearchBar y={12} typed={30} />
      {(
        [
          [44, ""],
          [62, "opacity-70"],
          [80, "opacity-40"],
        ] as const
      ).map(([y, fade]) => (
        <g key={y} className={fade}>
          <rect className={BAR} x={39} y={y} width={122} height={12} rx={6} />
          <rect className={OUTLINE} x={44} y={y + 2.5} width={7} height={7} rx={2} />
        </g>
      ))}
      <Floor rx={56} />
    </>
  ),
  shortcuts: (
    <>
      <KeyCap x={19} y={30} size={42} />
      <path className={INK_LINE} d="M40 39l8 8.5h-4.5v6h-7v-6h-4.5z" />
      <path className={INK_LINE} d="M67 53h6M70 50v6" />
      <KeyCap x={79} y={30} size={42} />
      <rect className={INK} x={92} y={46} width={16} height={5} rx={2.5} />
      <path className={INK_LINE} d="M127 53h6M130 50v6" />
      <rect className={cn(OUTLINE, DASHED)} x={139} y={30} width={42} height={46} rx={7} />
      <rect className={ACCENT} x={159} y={43} width={2} height={18} rx={1} />
      <Floor rx={62} />
    </>
  ),
  chats: (
    <>
      <path className={SHAPE} d="M42 14h66a8 8 0 0 1 8 8v20a8 8 0 0 1-8 8h-54l-10 8v-8h-2a8 8 0 0 1-8-8v-20a8 8 0 0 1 8-8z" />
      <Bar x={46} y={25} w={52} h={4} />
      <Bar x={46} y={35} w={34} h={4} />
      <path className={cn(OUTLINE, DASHED)} d="M158 52h-66a8 8 0 0 0-8 8v20a8 8 0 0 0 8 8h54l10 8v-8h2a8 8 0 0 0 8-8v-20a8 8 0 0 0-8-8z" />
      {[113, 125, 137].map((x, index) => (
        <circle key={x} className={index === 0 ? ACCENT : BAR} cx={x} cy={70} r={3.4} />
      ))}
      <Floor rx={48} />
    </>
  ),
  outline: (
    <>
      {[24, 50, 76].map((y, index) => (
        <g key={y}>
          <circle className={index === 0 ? ACCENT_LINE : OUTLINE} cx={58} cy={y} r={9} />
          <text
            className={cn("stroke-none text-[0.6875rem] font-medium", index === 0 ? "fill-primary" : "fill-muted-foreground/60")}
            x={58}
            y={y + 4}
            textAnchor="middle"
          >
            {index + 1}
          </text>
          <rect className={cn(OUTLINE, DASHED)} x={74} y={y - 5} width={index === 1 ? 62 : 80} height={10} rx={5} />
        </g>
      ))}
      <Floor rx={44} />
    </>
  ),
  gitAccounts: (
    <>
      <path className={INK_LINE} d="M40 62H100M70 62C70 44 82 40 100 40M100 40H118" />
      {(
        [
          [40, 62],
          [70, 62],
          [100, 62],
          [100, 40],
        ] as const
      ).map(([x, y]) => (
        <circle key={`${x}-${y}`} className={SURFACE} cx={x} cy={y} r={5} />
      ))}
      <path className={cn(OUTLINE, DASHED)} d="M118 40H132M106 62H132" />
      {[34, 52].map((y) => (
        <g key={y}>
          <rect className={cn(OUTLINE, DASHED)} x={132} y={y} width={40} height={14} rx={4} />
          <circle className={INK} cx={139} cy={y + 7} r={1.8} />
          <Bar x={145} y={y + 5} w={20} h={4} />
        </g>
      ))}
      <PlusBadge x={170} y={32} />
      <Floor rx={70} />
    </>
  ),
  recycleBin: (
    <>
      <ellipse className={BAR} cx={100} cy={99} rx={32} ry={3.2} />
      <path className={SHAPE} d="M73 30L79 92A21 5 0 0 0 121 92L127 30" />
      <path className="fill-white/70 dark:fill-white/5" d="M79 40L83 88A4 4 0 0 0 88 89L85 40Z" />
      <path className="fill-none stroke-muted-foreground/30" d="M84 42L86.9 86M92 42L93.4 86M100 42V86M108 42L106.6 86M116 42L113.1 86" />
      <ellipse className={SHAPE} cx={100} cy={30} rx={27} ry={7.5} />
      <ellipse className={BAR} cx={100} cy={30.8} rx={23.5} ry={5.4} />
      <Sparkle x={140} y={24} s={7} className={ACCENT} />
      <Sparkle x={151} y={40} s={3.5} className={ACCENT} />
    </>
  ),
} satisfies Record<string, ReactNode>;


const TOOL_GLYPHS = [
  "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2zM14 2v5a1 1 0 0 0 1 1h5M10 9H8M16 13H8M16 17H8",
  "m15 12-9.373 9.373a1 1 0 0 1-3.001-3L12 9M18 15l4-4M21.5 11.5l-1.914-1.914A2 2 0 0 1 19 8.172v-.344a2 2 0 0 0-.586-1.414l-1.657-1.657A6 6 0 0 0 12.516 3H9l1.243 1.243A6 6 0 0 1 12 8.485V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5",
  "M4 3h6a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM7 3v18M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z",
  "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM21 15l-3.086-3.086a2 2 0 0 0-2.828 0L6 21",
  "M13 5h8M13 12h8M13 19h8M3 17l2 2 4-4M4 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z",
  "M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0zM22 10v6M6 12.5V16a6 3 0 0 0 12 0v-3.5",
  "M12 8V4H8M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM2 14h2M20 14h2M15 13v2M9 13v2",
] as const;

const LARGE_ART = {
  share: <LiveShare />,
  fork: <ForkCopy />,
  file: (
    <FannedPages
      left={
        <>
          <rect className={OUTLINE} x={80} y={60} width={40} height={28} rx={3} />
          <path className={INK_LINE} d="M84 84l10-10l7 7l5-4l10 7" />
          <circle className={INK_LINE} cx={110} cy={68} r={3} />
          <Bar x={80} y={96} w={34} h={4} />
          <Bar x={80} y={104} w={24} h={4} />
        </>
      }
      right={
        <>
          <path
            className={INK_LINE}
            d="M126 60c-4 0-4 2-4 5s-2 4-4 5c2 1 4 2 4 5s0 5 4 5M150 60c4 0 4 2 4 5s2 4 4 5c-2 1-4 2-4 5s0 5-4 5"
          />
          <Bar x={130} y={66} w={16} h={4} />
          <Bar x={130} y={74} w={12} h={4} />
          <Bar x={120} y={96} w={38} h={4} />
          <Bar x={120} y={104} w={26} h={4} />
        </>
      }
      front={
        <>
          <path className={ON_ACCENT} d="M100 54h34M100 63h40M100 72h28M100 81h36M100 90h22" />
          <Pointer x={140} y={96} />
        </>
      }
    />
  ),
  compileLog: (
    <FannedPages
      left={
        <>
          <path className={INK_LINE} d="M82 58l-4 4l4 4M90 58l4 4l-4 4" />
          <Bar x={98} y={60} w={20} h={4} />
          <Bar x={78} y={74} w={40} h={4} />
          <Bar x={78} y={84} w={30} h={4} />
          <Bar x={84} y={94} w={32} h={4} />
          <Bar x={78} y={104} w={24} h={4} />
        </>
      }
      right={
        <>
          <PdfTag x={144} y={54} />
          <Bar x={118} y={74} w={40} h={4} />
          <Bar x={118} y={84} w={30} h={4} />
          <rect className={OUTLINE} x={118} y={92} width={40} height={14} rx={2} />
        </>
      }
      front={<path className={ON_ACCENT} style={{ strokeWidth: 2.6 }} d="M107 60l8 6l-8 6M121 72h12" />}
    />
  ),
  annotations: (
    <>
      <rect className={SHAPE} x={36} y={12} width={104} height={136} rx={5} />
      <Bar x={48} y={26} w={70} h={4} />
      <rect className="fill-primary/25" x={46} y={35} width={52} height={9} rx={2} />
      <Bar x={48} y={38} w={48} h={4} />
      <Bar x={48} y={52} w={76} h={4} />
      <Bar x={48} y={64} w={30} h={4} />
      <Bar x={82} y={64} w={34} h={4} />
      <line className="stroke-destructive" style={{ strokeWidth: 2 }} x1={80} y1={66} x2={118} y2={66} />
      <Bar x={48} y={78} w={40} h={4} />
      <path className={ACCENT_LINE} style={{ strokeWidth: 2 }} d="M90 88l4-8l4 8" />
      <Bar x={102} y={78} w={24} h={4} />
      <rect className={cn(OUTLINE, DASHED)} x={46} y={98} width={62} height={38} rx={3} />
      <path className={INK_LINE} d="M52 130l14-14l9 9l7-6l14 11" />
      <path className={cn(OUTLINE, DASHED)} d="M98 40H160M118 66H160M98 84H160M108 116H160" />
      <Tile x={176} y={40} size={26} glyph="comment" strong />
      <Tile x={176} y={66} size={22} glyph="strike" />
      <Tile x={176} y={90} size={22} glyph="caret" />
      <Tile x={176} y={118} size={26} glyph="region" dashed />
    </>
  ),
  logCleared: (
    <>
      <rect className={SHAPE} x={22} y={16} width={196} height={122} rx={9} />
      {[33, 40, 47].map((x) => (
        <circle key={x} className={INK} cx={x} cy={26} r={2} />
      ))}
      <line className={OUTLINE} x1={22} y1={35} x2={218} y2={35} />
      <LogGlyph x={36} y={48} glyph="error" className="stroke-destructive" />
      <rect className="fill-destructive" x={44} y={46} width={70} height={4} rx={2} />
      <LogGlyph x={36} y={62} glyph="warning" className="stroke-amber-500" />
      <rect className="fill-amber-500" x={44} y={60} width={64} height={4} rx={2} />
      <Bar x={36} y={74} w={78} h={4} />
      <LogGlyph x={36} y={88} glyph="warning" className="stroke-amber-500" />
      <rect className="fill-amber-500" x={44} y={86} width={56} height={4} rx={2} />
      <Bar x={36} y={100} w={74} h={4} />
      <Bar x={36} y={114} w={62} h={4} />
      <Bar x={36} y={124} w={48} h={4} />
      <rect className={ACCENT} x={130} y={44} width={2.2} height={10} rx={1.1} />
      {(
        [
          [136, 47, 62],
          [130, 60, 72],
          [130, 74, 56],
          [130, 88, 66],
          [130, 102, 50],
          [130, 116, 62],
        ] as const
      ).map(([x, y, w]) => (
        <rect key={y} className={cn(OUTLINE, DASHED)} x={x} y={y} width={w} height={3} rx={1.5} />
      ))}
      <line className={ACCENT_LINE} style={{ strokeWidth: 2 }} x1={122} y1={38} x2={122} y2={134} />
      <circle className={cn(ACCENT, RING)} cx={122} cy={86} r={11} />
      <path className={cn(ON_ACCENT, "[stroke-width:1.6]")} d="M117 86h-4M113 86l2.2-2.2M113 86l2.2 2.2M127 86h4M131 86l-2.2-2.2M131 86l-2.2 2.2" />
    </>
  ),
  usage: (
    <>
      <ellipse className={BAR} cx={120} cy={146} rx={66} ry={3.5} />
      {[70, 170].flatMap((x) => [124, 110].map((y) => <Coin key={`${x}-${y}`} x={x} y={y} className={cn(OUTLINE, DASHED)} />))}
      {[124, 110, 96].map((y) => (
        <Coin key={y} x={120} y={y} className={SHEET} />
      ))}
      <Coin x={120} y={82} className={ACCENT} />
      <ellipse className={cn(OUTLINE, DASHED)} cx={120} cy={62} rx={20} ry={7} />
      <path className={INK_LINE} d="M120 48v-16M114 38l6-6l6 6" />
    </>
  ),
  tools: (
    <>
      {TOOL_GLYPHS.map((glyph, index) => {
        const x = 34 + (index % 4) * 44;
        const y = index < 4 ? 18 : 62;
        return (
          <g key={glyph} className={index < 4 ? undefined : "opacity-60"}>
            <rect className={SHAPE} x={x} y={y} width={36} height={36} rx={9} />
            <path className={INK_LINE} style={{ strokeWidth: 2 }} transform={`translate(${x + 9} ${y + 9}) scale(0.75)`} d={glyph} />
          </g>
        );
      })}
      <line className={INK_LINE} style={{ strokeWidth: 7 }} x1={202} y1={112} x2={219} y2={129} />
      <circle className="fill-muted" cx={180} cy={90} r={30} />
      <circle className="fill-primary/10 stroke-primary [stroke-width:3]" cx={180} cy={90} r={30} />
      <rect className={cn(INK_LINE, DASHED)} x={166} y={76} width={28} height={28} rx={8} />
      <ellipse className={BAR} cx={120} cy={147} rx={72} ry={3.5} />
    </>
  ),
} satisfies Record<LargeEmptyArtName, ReactNode>;

export type SmallEmptyArtName = keyof typeof ART;

export function EmptyArtScene({ name }: Readonly<{ name: EmptyArtName }>) {
  return <>{name in LARGE_ART ? LARGE_ART[name as LargeEmptyArtName] : ART[name as SmallEmptyArtName]}</>;
}
