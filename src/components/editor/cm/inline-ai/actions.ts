import {
  ArrowLeftRight,
  BookMarked,
  Braces,
  Languages,
  Maximize2,
  Minimize2,
  Sparkles,
  SpellCheck,
  type LucideIcon,
} from "lucide-react";
import { i18n } from "@/i18n";

export interface InlineAction {
  readonly id: string;
  readonly icon: LucideIcon;
  readonly label: (engine: string | null) => string;
  readonly instruction: string;
  readonly references?: boolean;
  readonly needsEngine?: boolean;
}

export const INLINE_ACTIONS: readonly InlineAction[] = [
  {
    id: "improve",
    icon: Sparkles,
    label: () => i18n.t(($) => $.editor.inlineAi.actions.improve),
    instruction: "Improve the clarity and flow of the selected text.",
  },
  {
    id: "grammar",
    icon: SpellCheck,
    label: () => i18n.t(($) => $.editor.inlineAi.actions.grammar),
    instruction: "Fix any spelling and grammar mistakes in the selected text.",
  },
  {
    id: "shorter",
    icon: Minimize2,
    label: () => i18n.t(($) => $.editor.inlineAi.actions.shorter),
    instruction: "Make the selected text more concise without losing meaning.",
  },
  {
    id: "expand",
    icon: Maximize2,
    label: () => i18n.t(($) => $.editor.inlineAi.actions.expand),
    instruction: "Expand the selected text with more detail.",
  },
  {
    id: "paraphrase",
    icon: ArrowLeftRight,
    label: () => i18n.t(($) => $.editor.inlineAi.actions.paraphrase),
    instruction: "Paraphrase the selected text, keeping the same meaning.",
  },
  {
    id: "translate",
    icon: Languages,
    label: () => i18n.t(($) => $.editor.inlineAi.actions.translate),
    instruction: "Translate the selected text to English.",
  },
  {
    id: "fix-source",
    icon: Braces,
    label: (engine) => i18n.t(($) => $.editor.inlineAi.actions.fixSource, { engine: engine ?? "" }),
    instruction: "Fix source syntax errors in the selection. Keep it valid for the active document engine.",
    needsEngine: true,
  },
  {
    id: "references",
    icon: BookMarked,
    label: () => i18n.t(($) => $.editor.inlineAi.actions.references),
    instruction: "",
    references: true,
  },
];

export function inlineActionsFor(engine: string | null): readonly InlineAction[] {
  return engine ? INLINE_ACTIONS : INLINE_ACTIONS.filter((action) => !action.needsEngine);
}
