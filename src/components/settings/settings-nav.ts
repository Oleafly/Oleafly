import {
  Blocks,
  BookMarked,
  CircleArrowDown,
  Cpu,
  Database,
  FlaskConical,
  Keyboard,
  LifeBuoy,
  Logs,
  Palette,
  Settings,
  Sparkles,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { i18n } from "@/i18n";
import type { SettingsSearchSection } from "@/components/settings/settings-search";

export const SETTINGS_NAV: readonly { id: SettingsSearchSection; label: string; icon: LucideIcon }[] = [
  {
    id: "general",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.general);
    },
    icon: Settings,
  },
  {
    id: "appearance",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.appearance);
    },
    icon: Palette,
  },
  {
    id: "dictionary",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.dictionary);
    },
    icon: BookMarked,
  },
  {
    id: "snippets",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.snippets);
    },
    icon: Workflow,
  },
  {
    id: "data",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.data);
    },
    icon: Database,
  },
  {
    id: "ai",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.ai);
    },
    icon: Sparkles,
  },
  {
    id: "research",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.research);
    },
    icon: FlaskConical,
  },
  {
    id: "engine",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.engine);
    },
    icon: Cpu,
  },
  {
    id: "downloads",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.downloads);
    },
    icon: CircleArrowDown,
  },
  {
    id: "integrations",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.integrations);
    },
    icon: Blocks,
  },
  {
    id: "collaboration",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.collaboration);
    },
    icon: Users,
  },
  {
    id: "shortcuts",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.shortcuts);
    },
    icon: Keyboard,
  },
  {
    id: "experimentation",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.experimentation);
    },
    icon: FlaskConical,
  },
  {
    id: "logs",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.logs);
    },
    icon: Logs,
  },
  {
    id: "help",
    get label() {
      return i18n.t(($) => $.shell.settings.nav.help);
    },
    icon: LifeBuoy,
  },
];
