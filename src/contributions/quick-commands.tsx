import {
  ALargeSmall,
  ArrowLeft,
  BotMessageSquare,
  Columns2,
  Globe,
  Keyboard,
  Library,
  Palette,
  PanelLeft,
  PanelRight,
  Paintbrush,
  Settings,
  Shuffle,
  SwatchBook,
  WrapText,
  ZoomIn,
  ZoomOut,
  Search,
  FolderOpen,
  Type,
} from "lucide-react";
import { LOCALE_INFO, SUPPORTED_LOCALES } from "@oleafly/i18n-contract";
import { type AppContext, type CommandChoice, registerCommand } from "@oleafly/registry";
import { goBack, goHome, wayBack } from "@/features/project-trail";
import { i18n } from "@/i18n";
import { zoomApp } from "@/lib/app-zoom";
import { KEYMAP_PRESET_IDS } from "@/lib/keymap-presets";
import { libraryProjects } from "@/lib/library-projects";
import { currentTheme } from "@/lib/theme";
import { themePresets } from "@/lib/theme-presets";
import { SETTINGS_NAV } from "@/components/settings/settings-nav";
import { useFilesStore } from "@/store/files";
import { useResearchTasksFlagStore } from "@/store/research-tasks-flag";
import { ACCENTS, EDITOR_THEMES, useSettingsStore } from "@/store/settings";
import { profileName, useKeymapProfileStore } from "@/store/keymap-profiles";
import { shortcutKey } from "@/store/shortcuts";

type QuickCommand = Omit<Parameters<typeof registerCommand>[0], "surfaces">;

const appearance = () => i18n.t(($) => $.shell.commandGroups.appearance);
const view = () => i18n.t(($) => $.shell.commandGroups.view);
const goTo = () => i18n.t(($) => $.shell.commandGroups.navigation);
const inProject = (ctx: AppContext) => ctx.projectId !== null;

function nextOf<T extends { id: string }>(items: readonly T[], current: string): T {
  const index = items.findIndex((item) => item.id === current);
  return items[(index + 1) % items.length];
}

function appThemeChoices(): readonly CommandChoice[] {
  const mode = currentTheme();
  const settings = useSettingsStore.getState();
  const current = mode === "light" ? settings.appThemeLight : settings.appThemeDark;
  return themePresets(mode).map((preset) => ({
    id: preset.id,
    label: preset.name,
    current: preset.id === current,
    run: () => useSettingsStore.getState().setAppTheme(mode, preset.id),
  }));
}

function editorThemeChoices(): readonly CommandChoice[] {
  const mode = currentTheme();
  const settings = useSettingsStore.getState();
  const current = mode === "light" ? settings.editorThemeLight : settings.editorThemeDark;
  return EDITOR_THEMES.map((theme) => ({
    id: theme.id,
    label: theme.name,
    current: theme.id === current,
    run: () => useSettingsStore.getState().setEditorTheme(mode, theme.id),
  }));
}

function accentChoices(): readonly CommandChoice[] {
  const current = useSettingsStore.getState().accentColor;
  return ACCENTS.map((accent) => ({
    id: accent.id,
    label: accent.name,
    icon: <span className="size-3 rounded-full" style={{ background: accent.color }} />,
    current: accent.color === current,
    run: () => useSettingsStore.getState().setAccentColor(accent.color),
  }));
}

function languageChoices(): readonly CommandChoice[] {
  const current = useSettingsStore.getState().uiLocalePreference;
  const system: CommandChoice = {
    id: "system",
    label: i18n.t(($) => $.shell.commands.quick.languageSystem),
    current: current === "system",
    run: () => useSettingsStore.getState().setUiLocalePreference("system"),
  };
  return [
    system,
    ...SUPPORTED_LOCALES.map((locale) => ({
      id: locale,
      label: LOCALE_INFO[locale].nativeName,
      keywords: locale,
      current: current === locale,
      run: () => useSettingsStore.getState().setUiLocalePreference(locale),
    })),
  ];
}

function layoutChoices(): readonly CommandChoice[] {
  const current = useSettingsStore.getState().viewMode;
  const modes = [
    { id: "editor", label: i18n.t(($) => $.shell.commands.quick.layoutEditor), icon: <PanelLeft /> },
    { id: "split", label: i18n.t(($) => $.shell.commands.quick.layoutSplit), icon: <Columns2 /> },
    { id: "pdf", label: i18n.t(($) => $.shell.commands.quick.layoutPreview), icon: <PanelRight /> },
  ] as const;
  return modes.map((mode) => ({
    ...mode,
    current: mode.id === current,
    run: () => useSettingsStore.getState().setViewMode(mode.id),
  }));
}

function settingsChoices(): readonly CommandChoice[] {
  const research = useResearchTasksFlagStore.getState().enabled;
  return SETTINGS_NAV.filter((section) => section.id !== "research" || research).map((section) => {
    const Icon = section.icon;
    return {
      id: section.id,
      label: section.label,
      icon: <Icon />,
      run: () => useSettingsStore.getState().openSettingsAt(section.id),
    };
  });
}

function recentProjectChoices(ctx: AppContext): readonly CommandChoice[] {
  return documentChoices(ctx).slice(0, 30);
}

export function documentChoices(ctx: AppContext): CommandChoice[] {
  const { projects, openProject } = useFilesStore.getState();
  return [...libraryProjects(projects, useSettingsStore.getState().notes)]
    .filter((project) => project.id !== ctx.projectId)
    .sort((left, right) => right.updated_at - left.updated_at)
    .map((project) => ({
      id: project.id,
      label: project.name,
      icon: <FolderOpen />,
      run: () => void openProject(project.id),
    }));
}

const KEYMAP_KEYWORDS = "keyboard shortcuts keybindings keymap profile preset texstudio texmaker vscode";

function keymapProfileChoices(): readonly CommandChoice[] {
  const { active, custom } = useKeymapProfileStore.getState();
  return [...KEYMAP_PRESET_IDS, ...custom.map(({ id }) => id)].map((id) => ({
    id,
    label: profileName(id, custom),
    current: id === active,
    run: () => useKeymapProfileStore.getState().select(id),
  }));
}

function changeFontSize(delta: number) {
  const settings = useSettingsStore.getState();
  settings.setEditorFontSize(settings.editorFontSize + delta);
}

export function registerQuickCommands() {
  const palette = (command: QuickCommand) => registerCommand({ ...command, surfaces: ["palette"] });

  palette({
    id: "palette.app-theme",
    group: appearance,
    label: () => i18n.t(($) => $.shell.commands.quick.appTheme),
    icon: () => <Palette className="size-4" />,
    order: 504,
    choices: appThemeChoices,
    run: () => useSettingsStore.getState().openSettingsAt("appearance"),
  });
  palette({
    id: "palette.app-theme-next",
    group: appearance,
    label: () => i18n.t(($) => $.shell.commands.quick.appThemeNext),
    icon: () => <Shuffle className="size-4" />,
    order: 505,
    run: () => {
      const mode = currentTheme();
      const settings = useSettingsStore.getState();
      const current = mode === "light" ? settings.appThemeLight : settings.appThemeDark;
      settings.setAppTheme(mode, nextOf(themePresets(mode), current).id);
    },
  });
  palette({
    id: "palette.editor-theme",
    group: appearance,
    label: () => i18n.t(($) => $.shell.commands.quick.editorTheme),
    icon: () => <Paintbrush className="size-4" />,
    order: 506,
    choices: editorThemeChoices,
    run: () => useSettingsStore.getState().openSettingsAt("appearance"),
  });
  palette({
    id: "palette.editor-theme-next",
    group: appearance,
    label: () => i18n.t(($) => $.shell.commands.quick.editorThemeNext),
    icon: () => <Shuffle className="size-4" />,
    order: 507,
    run: () => {
      const mode = currentTheme();
      const settings = useSettingsStore.getState();
      const current = mode === "light" ? settings.editorThemeLight : settings.editorThemeDark;
      settings.setEditorTheme(mode, nextOf(EDITOR_THEMES, current).id);
    },
  });
  palette({
    id: "palette.accent",
    group: appearance,
    label: () => i18n.t(($) => $.shell.commands.quick.accent),
    icon: () => <SwatchBook className="size-4" />,
    order: 508,
    choices: accentChoices,
    run: () => useSettingsStore.getState().openSettingsAt("appearance"),
  });
  palette({
    id: "palette.language",
    group: appearance,
    label: () => i18n.t(($) => $.shell.commands.quick.language),
    icon: () => <Globe className="size-4" />,
    order: 509,
    choices: languageChoices,
    run: () => useSettingsStore.getState().openSettingsAt("general"),
  });

  palette({
    id: "palette.keyboard-profile",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.shell.commands.keymapProfile.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.keymapProfile.keywords)} ${KEYMAP_KEYWORDS}`,
    icon: () => <Keyboard className="size-4" />,
    order: 510,
    choices: keymapProfileChoices,
    run: () => useSettingsStore.getState().openSettingsAt("shortcuts"),
  });

  palette({
    id: "palette.zoom-in",
    group: view,
    label: () => i18n.t(($) => $.shell.commands.quick.zoomIn),
    icon: () => <ZoomIn className="size-4" />,
    keys: () => shortcutKey("zoomIn"),
    order: 600,
    run: () => zoomApp(1),
  });
  palette({
    id: "palette.zoom-out",
    group: view,
    label: () => i18n.t(($) => $.shell.commands.quick.zoomOut),
    icon: () => <ZoomOut className="size-4" />,
    keys: () => shortcutKey("zoomOut"),
    order: 601,
    run: () => zoomApp(-1),
  });
  palette({
    id: "palette.zoom-reset",
    group: view,
    label: () => i18n.t(($) => $.shell.commands.quick.zoomReset),
    icon: () => <Search className="size-4" />,
    keys: () => shortcutKey("resetZoom"),
    order: 602,
    run: () => zoomApp(0),
  });
  palette({
    id: "palette.font-bigger",
    group: view,
    label: () => i18n.t(($) => $.shell.commands.quick.fontBigger),
    icon: () => <ALargeSmall className="size-4" />,
    when: inProject,
    order: 603,
    run: () => changeFontSize(1),
  });
  palette({
    id: "palette.font-smaller",
    group: view,
    label: () => i18n.t(($) => $.shell.commands.quick.fontSmaller),
    icon: () => <Type className="size-4" />,
    when: inProject,
    order: 604,
    run: () => changeFontSize(-1),
  });
  palette({
    id: "palette.layout",
    group: view,
    label: () => i18n.t(($) => $.shell.commands.quick.layout),
    icon: () => <Columns2 className="size-4" />,
    when: inProject,
    order: 605,
    choices: layoutChoices,
    run: () => useSettingsStore.getState().setViewMode("split"),
  });
  palette({
    id: "palette.assistant",
    group: view,
    label: () =>
      useSettingsStore.getState().assistantOpen
        ? i18n.t(($) => $.shell.commands.quick.hideAssistant)
        : i18n.t(($) => $.shell.commands.quick.showAssistant),
    icon: () => <BotMessageSquare className="size-4" />,
    keys: () => shortcutKey("toggleAssistant"),
    when: inProject,
    order: 606,
    run: () => {
      const settings = useSettingsStore.getState();
      settings.setAssistantOpen(!settings.assistantOpen);
    },
  });
  palette({
    id: "palette.line-wrap",
    group: view,
    label: () =>
      useSettingsStore.getState().editorLineWrap
        ? i18n.t(($) => $.shell.commands.quick.wrapOff)
        : i18n.t(($) => $.shell.commands.quick.wrapOn),
    icon: () => <WrapText className="size-4" />,
    when: inProject,
    order: 607,
    run: () => {
      const settings = useSettingsStore.getState();
      settings.setEditorLineWrap(!settings.editorLineWrap);
    },
  });

  palette({
    id: "palette.settings-section",
    group: goTo,
    label: () => i18n.t(($) => $.shell.commands.quick.settingsSection),
    icon: () => <Settings className="size-4" />,
    order: 700,
    choices: settingsChoices,
    run: () => useSettingsStore.getState().setSettingsOpen(true),
  });
  palette({
    id: "palette.recent-project",
    group: goTo,
    label: () => i18n.t(($) => $.shell.commands.quick.recentProject),
    icon: () => <FolderOpen className="size-4" />,
    order: 701,
    choices: recentProjectChoices,
    run: () => void useFilesStore.getState().closeProject(),
  });
  palette({
    id: "palette.library",
    group: goTo,
    label: () => i18n.t(($) => $.shell.commands.quick.library),
    icon: () => <Library className="size-4" />,
    when: inProject,
    order: 702,
    run: () => void goHome(),
  });
  palette({
    id: "palette.go-back",
    group: goTo,
    label: () => i18n.t(($) => $.shell.home.back, { name: wayBack()?.name ?? "" }),
    icon: () => <ArrowLeft className="size-4" />,
    when: (ctx) => inProject(ctx) && wayBack() !== null,
    order: 703,
    run: () => void goBack(),
  });
}
