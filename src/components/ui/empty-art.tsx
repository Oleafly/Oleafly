import { type ReactNode, useId } from "react";
import { remoteLabelColor } from "@/lib/peer-colors";
import { cn } from "@/lib/utils";

const LINE = "stroke-muted-foreground/25 dark:stroke-border";
const SHAPE = cn("fill-muted/70", LINE);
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

function SearchBar({ y }: Readonly<{ y: number }>) {
  return (
    <>
      <rect className={SHAPE} x={39} y={y} width={122} height={22} rx={11} />
      <circle className={INK_LINE} cx={53} cy={y + 11} r={4} />
      <line className={INK_LINE} x1={56} y1={y + 14} x2={59} y2={y + 17} />
      <rect className={ACCENT} x={65} y={y + 5} width={2} height={12} rx={1} />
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

const GLYPHS = {
  doc: "M-4.5 -7h6l3.5 3.5v10.5h-9.5zM1.5 -7v3.5h3.5M-2.5 0h5M-2.5 2.8h5M-2.5 5.6h3",
  folder: "M-7 -4.5a1.5 1.5 0 0 1 1.5-1.5h3.5l1.5 2h6a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5h-11a1.5 1.5 0 0 1-1.5-1.5z",
  image: "M-7 -6h14v12h-14zM-7 3.5l4-4l3 3l2-2l5 4M4.4 -2.5a1.4 1.4 0 1 1-2.8 0a1.4 1.4 0 1 1 2.8 0",
  table: "M-6.5 -6.5h13v13h-13zM0 -6.5v13M-6.5 0h13",
  sigma: "M4.5 -6.5h-9l5 6.5l-5 6.5h9",
  code: "M-3 -7c-2 0-2 1.5-2 3.5c0 1.5-1 2.5-2.5 3.5c1.5 1 2.5 2 2.5 3.5c0 2 0 3.5 2 3.5M3 -7c2 0 2 1.5 2 3.5c0 1.5 1 2.5 2.5 3.5c-1.5 1-2.5 2-2.5 3.5c0 2 0 3.5-2 3.5",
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

function Rings() {
  return (
    <>
      {[30, 50, 70, 90].map((r) => (
        <circle key={r} className={cn(OUTLINE, "opacity-60")} cx={120} cy={76} r={r} />
      ))}
    </>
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


const LARGE_ART = {
  share: <LiveShare />,
  file: (
    <>
      <Rings />
      <Tile x={72} y={34} size={24} glyph="doc" />
      <Tile x={34} y={78} size={20} glyph="table" />
      <Tile x={80} y={122} size={26} glyph="folder" strong />
      <Tile x={168} y={30} size={28} glyph="sigma" strong />
      <Tile x={208} y={80} size={20} glyph="image" />
      <Tile x={170} y={124} size={22} glyph="code" />
      <path className={ACCENT} d="M104 60a4 4 0 0 1 4-4h16l9 9v25a4 4 0 0 1-4 4h-21a4 4 0 0 1-4-4z" />
      <path className="fill-primary-foreground/45" d="M124 56v6a3 3 0 0 0 3 3h6z" />
      <path className={ON_ACCENT} d="M111 74h15M111 80h15M111 86h9" />
    </>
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
} satisfies Record<string, ReactNode>;

export type EmptyArtName = keyof typeof ART | keyof typeof LARGE_ART;

export function EmptyArt({ name, className }: Readonly<{ name: EmptyArtName; className?: string }>) {
  const large = name in LARGE_ART;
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
      {large ? LARGE_ART[name as keyof typeof LARGE_ART] : ART[name as keyof typeof ART]}
    </svg>
  );
}
