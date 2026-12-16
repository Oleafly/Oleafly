import { memo, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Glasses,
  Image as ImageIcon,
  Library,
  Lock,
  Presentation,
  Search,
  Send,
  Sparkles,
  Wrench,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDelegatedTooltips } from "@/components/ui/delegated-tooltip";
import { groupSkills, type SkillGroup } from "@/lib/skill-groups";
import { isSkillAvailable, type SkillEntry } from "@/lib/skills";
import { SIDEWAYS_FADE, useScrollEdges } from "@/hooks/use-sideways-scroll";
import { ACCENT_HIGHLIGHT_TEXT, SlidingHighlight } from "@/components/ui/sliding-highlight";
import { TAB_HIGHLIGHT, tabsListVariants } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { useMarquee } from "./use-marquee";

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

interface ShelfEntry {
  key: string;
  shown?: string;
  tone: number;
  testId: string;
  label: string;
  title: string;
  icon?: IconComponent;
  locked: boolean;
  onSelect: () => void;
}

export interface HomeQuickStart {
  id: string;
  label: string;
  icon?: IconComponent;
  onSelect: () => void;
}

const GROUP_ICONS: Record<string, IconComponent> = {
  research: Search,
  authoring: BookOpen,
  figures: ImageIcon,
  review: Glasses,
  submission: Send,
  communication: Presentation,
  tooling: Wrench,
  user: Sparkles,
  shelf: Library,
};

const TONES = [
  { icon: "text-amber-500", border: "border-amber-500/60 hover:border-amber-500 focus-visible:border-amber-500", glow: "from-amber-500/10" },
  { icon: "text-rose-500", border: "border-rose-500/60 hover:border-rose-500 focus-visible:border-rose-500", glow: "from-rose-500/10" },
  { icon: "text-violet-500", border: "border-violet-500/60 hover:border-violet-500 focus-visible:border-violet-500", glow: "from-violet-500/10" },
  { icon: "text-sky-500", border: "border-sky-500/60 hover:border-sky-500 focus-visible:border-sky-500", glow: "from-sky-500/10" },
  { icon: "text-emerald-500", border: "border-emerald-500/60 hover:border-emerald-500 focus-visible:border-emerald-500", glow: "from-emerald-500/10" },
  { icon: "text-orange-500", border: "border-orange-500/60 hover:border-orange-500 focus-visible:border-orange-500", glow: "from-orange-500/10" },
  { icon: "text-teal-500", border: "border-teal-500/60 hover:border-teal-500 focus-visible:border-teal-500", glow: "from-teal-500/10" },
  { icon: "text-fuchsia-500", border: "border-fuchsia-500/60 hover:border-fuchsia-500 focus-visible:border-fuchsia-500", glow: "from-fuchsia-500/10" },
];

function tone(index: number) {
  return TONES[index % TONES.length];
}

const WIDE_CARDS = 3;

function narrowCount(total: number): number {
  if (total >= 4) return 4;
  return total > 1 && total % 2 === 1 ? total - 1 : total;
}

function cardCounts(total: number) {
  const wide = Math.min(WIDE_CARDS, total);
  const narrow = narrowCount(total);
  return { wide, narrow, most: Math.max(wide, narrow), least: Math.min(wide, narrow) };
}

function shownAt(index: number, narrowVisible: (index: number) => boolean, wideVisible: (index: number) => boolean) {
  const narrow = narrowVisible(index);
  const wide = wideVisible(index);
  if (narrow && !wide) return "@2xl:hidden";
  if (!narrow && wide) return "hidden @2xl:flex";
  return undefined;
}

function skillLocked(skill: SkillEntry): boolean {
  return !isSkillAvailable(skill);
}

function homeSkillGroups(skills: readonly SkillEntry[]): SkillGroup[] {
  return groupSkills(skills.filter((skill) => skill.validation.status === "valid"));
}

type AssistantHomeSection = "all" | "lead" | "shelf";

const FRAME = "mx-auto flex w-full max-w-2xl flex-col items-center gap-5 px-1 [container-type:inline-size]";

interface HomeLeadProps {
  heading?: string;
  accent?: string;
  subtitle?: ReactNode;
  before?: ReactNode;
}

interface HomeShelfProps {
  skills: readonly SkillEntry[];
  onPickSkill: (skill: SkillEntry) => void;
  onOpenSkills?: () => void;
  quickStarts?: readonly HomeQuickStart[];
  quickStartTestId?: string;
  showSkills?: boolean;
  showQuickStarts?: boolean;
  children?: ReactNode;
}

function HomeLead({ heading, accent, subtitle, before }: Readonly<HomeLeadProps>) {
  const { t } = useTranslation(["common", "ai"]);
  const resolvedHeading = heading ?? t(($) => $.ai.home.heading);
  const resolvedAccent = accent ?? t(($) => $.ai.home.headingAccent);
  const accentIndex = resolvedAccent ? resolvedHeading.lastIndexOf(resolvedAccent) : -1;
  const plain = accentIndex >= 0 ? resolvedHeading.slice(0, accentIndex) : resolvedHeading;
  return (
    <>
      <div className="flex h-28 w-full shrink-0 items-center justify-center">{before}</div>
      <div className="space-y-1 text-center">
        <h2 className="text-balance text-2xl font-semibold tracking-tight text-foreground">
          {plain}
          {accentIndex >= 0 ? (
            <span className="bg-gradient-to-r from-foreground/70 via-primary to-primary bg-clip-text text-transparent">
              {resolvedAccent}
            </span>
          ) : null}
        </h2>
        {subtitle ? <p className="text-xs text-muted-foreground">{subtitle}</p> : null}
      </div>
    </>
  );
}

function HomeShelf({
  skills,
  onPickSkill,
  onOpenSkills,
  quickStarts,
  quickStartTestId = "chat-suggestion",
  showSkills = true,
  showQuickStarts = showSkills,
  children,
}: Readonly<HomeShelfProps>) {
  const { t } = useTranslation(["common", "ai"]);
  const groups = useMemo(() => homeSkillGroups(skills), [skills]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  useEffect(() => {
    if (groups.length === 0) {
      setActiveKey(null);
      return;
    }
    setActiveKey((current) =>
      current && groups.some((group) => group.key === current) ? current : groups[0].key,
    );
  }, [groups]);
  const active = groups.find((group) => group.key === activeKey) ?? groups[0] ?? null;
  const counts = cardCounts(active?.skills.length ?? 0);
  const cards = active ? active.skills.slice(0, counts.most) : [];
  const chips = active ? active.skills.slice(counts.least) : [];
  const cardShown = (index: number) =>
    shownAt(index, (at) => at < counts.narrow, (at) => at < counts.wide);
  const chipShown = (index: number) =>
    shownAt(index + counts.least, (at) => at >= counts.narrow, (at) => at >= counts.wide);
  const pick = (skill: SkillEntry) => {
    if (skillLocked(skill)) {
      onOpenSkills?.();
      return;
    }
    onPickSkill(skill);
  };
  const sliderRef = useRef<HTMLDivElement>(null);
  const [slider, setSlider] = useState<HTMLDivElement | null>(null);
  const groupIcon = GROUP_ICONS[active?.key ?? "user"] ?? Sparkles;
  const shelf: ShelfEntry[] = [
    ...(showSkills ? chips : []).map((skill, index) => ({
      key: `skill:${skill.id}`,
      shown: chipShown(index),
      tone: counts.least + index,
      testId: `assistant-home-chip-${skill.id}`,
      label: skill.name,
      title: skillLocked(skill)
        ? t(($) => $.ai.home.skillLockedTitle, { name: skill.name })
        : skill.description,
      icon: groupIcon,
      locked: skillLocked(skill),
      onSelect: () => pick(skill),
    })),
    ...(showQuickStarts ? quickStarts ?? [] : []).map((start, index) => ({
      key: `start:${start.id}`,
      tone: counts.least + (showSkills ? chips.length : 0) + index,
      testId: quickStartTestId,
      label: start.label,
      title: start.label,
      icon: start.icon,
      locked: false,
      onSelect: start.onSelect,
    })),
  ];

  const marquee = useMarquee(sliderRef, shelf.length > 1);
  useScrollEdges(slider, shelf.length > 0);

  return (
    <>
      {showSkills && groups.length > 1 ? (
        <div
          role="tablist"
          aria-label={t(($) => $.ai.home.skillCategories)}
          className={cn(tabsListVariants(), "no-scrollbar flex h-auto max-w-full justify-start gap-0.5 overflow-x-auto")}
        >
          <SlidingHighlight column className={TAB_HIGHLIGHT} />
          {groups.map((group) => {
            const selected = group.key === active?.key;
            return (
              <button
                key={group.key}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`assistant-home-tab-${group.key}`}
                onClick={() => setActiveKey(group.key)}
                className={cn(
                  "shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-sm transition-colors",
                  selected
                    ? ACCENT_HIGHLIGHT_TEXT
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {group.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {showSkills && cards.length > 0 ? (
        <div
          data-testid="assistant-home-cards"
          className="grid w-full gap-2.5 @sm:grid-cols-2 @2xl:grid-cols-3"
        >
          {cards.map((skill, index) => {
            const cardTone = tone(index);
            const Icon = GROUP_ICONS[active?.key ?? "user"] ?? Sparkles;
            const locked = skillLocked(skill);
            return (
              <button
                key={skill.id}
                type="button"
                data-testid={`assistant-home-card-${skill.id}`}
                data-locked={locked ? "true" : undefined}
                data-tooltip={locked ? t(($) => $.ai.home.skillLockedTitle, { name: skill.name }) : skill.description}
                onClick={() => pick(skill)}
                className={cn(
                  "group relative flex min-h-[6.5rem] flex-col items-start gap-1.5 overflow-hidden rounded-xl border-2 bg-card p-3.5 text-left shadow-sm transition-[box-shadow,border-color] hover:shadow-md",
                  cardTone.border,
                  cardShown(index),
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute inset-0 bg-gradient-to-br to-transparent",
                    cardTone.glow,
                  )}
                />
                <span className="relative flex w-full items-start gap-2">
                  <Icon aria-hidden className={cn("mt-px size-4 shrink-0", cardTone.icon)} />
                  <span className="min-w-0 flex-1 text-balance text-sm font-semibold leading-snug text-foreground">
                    {skill.name}
                  </span>
                  {locked ? (
                    <Lock aria-hidden className="mt-px size-3.5 shrink-0 text-muted-foreground/70" />
                  ) : (
                    <ArrowUpRight aria-hidden className="mt-px size-3.5 shrink-0 text-muted-foreground/40" />
                  )}
                </span>
                <span className="relative line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {skill.description}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {shelf.length > 0 ? (
        <div
          ref={(node) => {
            sliderRef.current = node;
            setSlider(node);
          }}
          data-testid="assistant-home-chips"
          data-marquee={marquee.running ? "running" : "paused"}
          className={cn("no-scrollbar flex w-full items-center gap-2 overflow-x-auto px-0.5 py-1", SIDEWAYS_FADE)}
          {...marquee.handlers}
        >
          {shelf.map((entry) => {
            const chipTone = tone(entry.tone);
            const Icon = entry.icon;
            return (
              <button
                key={entry.key}
                type="button"
                data-testid={entry.testId}
                data-locked={entry.locked ? "true" : undefined}
                data-tooltip={entry.title && entry.title !== entry.label ? entry.title : undefined}
                onClick={entry.onSelect}
                className={cn(
                  "relative flex shrink-0 items-center gap-2 rounded-xl border-2 bg-card px-3 py-2 text-xs font-medium text-foreground shadow-sm transition-[box-shadow,border-color] hover:shadow-md",
                  chipTone.border,
                  entry.shown,
                )}
              >
                {Icon ? <Icon aria-hidden className={cn("size-3.5", chipTone.icon)} /> : null}
                <span className="whitespace-nowrap">{entry.label}</span>
                {entry.locked ? (
                  <Lock aria-hidden className="size-3 text-muted-foreground/70" />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {children}
    </>
  );
}

function AssistantHomeView({
  section = "all",
  heading,
  accent,
  subtitle,
  before,
  ...shelf
}: Readonly<HomeLeadProps & HomeShelfProps & { section?: AssistantHomeSection }>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const tip = useDelegatedTooltips(rootRef);
  const lead = <HomeLead heading={heading} accent={accent} subtitle={subtitle} before={before} />;
  if (section === "lead") {
    return (
      <div data-testid="assistant-home" className={FRAME}>
        {lead}
      </div>
    );
  }
  return (
    <div
      ref={rootRef}
      data-testid={section === "shelf" ? "assistant-home-shelf" : "assistant-home"}
      className={cn(FRAME, section === "all" && "py-6")}
    >
      {section === "all" ? lead : null}
      <HomeShelf {...shelf} />
      {tip}
    </div>
  );
}

export const AssistantHome = memo(AssistantHomeView);
