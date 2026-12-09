import type { ComponentProps } from "react";
import { lazy, type PreloadableComponent } from "@/lib/preloadable";
import type { AttachmentChips } from "@/components/ai/AttachmentChips";
import type { MentionMenu } from "@/components/ai/MentionMenu";
import type { SlashCommandMenu } from "@/components/ai/SlashCommandMenu";

export const LazySlashCommandMenu: PreloadableComponent<ComponentProps<typeof SlashCommandMenu>> = lazy(
  () => import("@/components/ai/SlashCommandMenu").then((module) => ({ default: module.SlashCommandMenu })),
  { warm: true },
);

export const LazyMentionMenu: PreloadableComponent<ComponentProps<typeof MentionMenu>> = lazy(
  () => import("@/components/ai/MentionMenu").then((module) => ({ default: module.MentionMenu })),
  { warm: true },
);

export const LazyAttachmentChips: PreloadableComponent<ComponentProps<typeof AttachmentChips>> = lazy(
  () => import("@/components/ai/AttachmentChips").then((module) => ({ default: module.AttachmentChips })),
  { warm: true },
);

export function preloadComposerParts(): Promise<void> {
  return Promise.all([
    LazySlashCommandMenu.preload(),
    LazyMentionMenu.preload(),
    LazyAttachmentChips.preload(),
  ]).then(() => undefined);
}
