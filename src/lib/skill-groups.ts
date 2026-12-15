import { i18n } from "@/i18n";
import type { SkillEntry } from "@/lib/skills";

export const SKILL_PHASE_ORDER = [
  "research",
  "authoring",
  "figures",
  "review",
  "submission",
  "communication",
  "tooling",
] as const;

export type SkillPhase = (typeof SKILL_PHASE_ORDER)[number];

export const SKILL_PHASE_LABELS: Record<string, string> = {
  research: "Research",
  authoring: "Authoring",
  figures: "Figures",
  review: "Review",
  submission: "Submission",
  communication: "Communication",
  tooling: "Tooling",
};

export interface SkillGroup {
  key: string;
  label: string;
  skills: SkillEntry[];
}

export function skillGroupKey(skill: Pick<SkillEntry, "tier" | "phase">): SkillPhase | "user" | "shelf" {
  if (skill.tier === "shelf") return "shelf";
  if (skill.phase && SKILL_PHASE_LABELS[skill.phase]) return skill.phase as SkillPhase;
  return "user";
}

export function groupSkills(skills: readonly SkillEntry[]): SkillGroup[] {
  const byPhase = new Map<string, SkillEntry[]>();
  const yours: SkillEntry[] = [];
  const shelf: SkillEntry[] = [];
  for (const skill of skills) {
    const key = skillGroupKey(skill);
    if (key === "shelf") shelf.push(skill);
    else if (key === "user") yours.push(skill);
    else byPhase.set(key, [...(byPhase.get(key) ?? []), skill]);
  }
  const byName = (list: SkillEntry[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));
  const groups: SkillGroup[] = [];
  for (const phase of SKILL_PHASE_ORDER) {
    const list = byPhase.get(phase);
    if (list && list.length > 0) {
      groups.push({ key: phase, label: SKILL_PHASE_LABELS[phase], skills: byName(list) });
    }
  }
  if (yours.length > 0) groups.push({
      key: "user",
      label: i18n.t(($) => $.core.skillGroups.user),
      skills: byName(yours),
    });
  if (shelf.length > 0) groups.push({
      key: "shelf",
      label: i18n.t(($) => $.core.skillGroups.shelf),
      skills: byName(shelf),
    });
  return groups;
}

export function matchesSkillSearch(
  query: string,
  fields: readonly (string | null | undefined)[],
): boolean {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fields.filter(Boolean).join("\n").toLocaleLowerCase();
  return words.every((word) => haystack.includes(word));
}
