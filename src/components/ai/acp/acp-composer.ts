import type { AttachmentKind, MentionItem, SlashItem } from "@/components/ai/composer/types";
import { filterMentionEntries, type MentionEntry } from "@/components/ai/mention-entries";
import { createSkillCommands } from "@/components/ai/composer-command-registry";
import type { AcpCommand, AcpSession } from "@/lib/acp";
import { enabledSkills, type SkillEntry } from "@/lib/skills";
import { trimTrailingCharacter } from "@/lib/trim-character";

export type AcpComposerMode = "send" | "queue" | "start" | "resume" | "blocked";

export function composerMode(
  session: AcpSession | undefined,
  agentUsable: boolean,
  sending = false,
  resumable = false,
): AcpComposerMode {
  if (!session) return agentUsable ? "start" : "blocked";
  switch (session.status) {
    case "ready":
      return sending ? "queue" : "send";
    case "connecting":
    case "running":
    case "cancelling":
      return "queue";
    case "disconnected":
    case "cancelled":
    case "failed":
      return resumable ? "resume" : "blocked";
    default:
      return "blocked";
  }
}

export function acpSlashItems(commands: readonly AcpCommand[], group: string): SlashItem[] {
  return commands.map((command) => ({
    id: `command:${command.name}`,
    label: `/${command.name}`,
    description: command.description || undefined,
    hint: command.hint ?? undefined,
    insertText: `/${command.name} `,
    command: command.name,
    group,
  }));
}

export function acpSkillItems(skills: readonly SkillEntry[]): SlashItem[] {
  return createSkillCommands(enabledSkills(skills)).map((command) => ({
    id: command.id,
    label: command.label,
    description: command.description,
    icon: command.icon,
    group: command.group,
    keywords: command.keywords,
    insertText: command.insertText,
    command: command.insertText?.slice(1).trim(),
  }));
}

function basename(path: string): string {
  const trimmed = trimTrailingCharacter(path, "/");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

function parent(path: string): string | undefined {
  const trimmed = trimTrailingCharacter(path, "/");
  const slash = trimmed.lastIndexOf("/");
  return slash > 0 ? trimmed.slice(0, slash) : undefined;
}

export function acpMentionItems(entries: readonly MentionEntry[], query: string): MentionItem[] {
  return filterMentionEntries(entries, query).map((entry) => ({
    id: entry.path,
    label: basename(entry.path),
    kind: entry.isDir ? "folder" : "file",
    path: entry.path,
    detail: parent(entry.path),
  }));
}

export function acpAttachmentKinds(session: AcpSession | undefined): AttachmentKind[] {
  return !session || session.capabilities.image ? ["image", "pdf", "text"] : ["pdf", "text"];
}
