import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { RadioGroup, RadioGroupCard } from "@/components/ui/radio-group";
import { SIDEWAYS_FADE, useScrollEdges } from "@/hooks/use-sideways-scroll";
import { themeColorValue, type EditorColorId } from "@oleafly/editor/color-roles";
import type { Theme } from "@/lib/theme";
import { accentTokenDefaults } from "@/lib/theme-customization";
import { findThemePreset, themePresets, type ThemePalette } from "@/lib/theme-presets";
import { cn } from "@/lib/utils";
import { EDITOR_THEMES, useSettingsStore } from "@/store/settings";

type PreviewColors = Readonly<{
  frame: string;
  surface: string;
  text: string;
  card: string;
  border: string;
  line: string;
  accent: string;
  swatches: readonly (readonly [string, string])[];
}>;

type PreviewScope = Readonly<{ mode: Theme; theme: string; style: Readonly<Record<string, string>> }>;

type ThemeCard = Readonly<{ id: string; name: string; colors: PreviewColors; scope?: PreviewScope }>;

const MODES: readonly Theme[] = ["light", "dark"];

function ThemePreview({
  colors,
  scope,
  sample,
}: Readonly<{ colors: PreviewColors; scope?: PreviewScope; sample: string }>) {
  return (
    <span
      aria-hidden
      data-editor-theme={scope?.theme}
      className={cn("flex h-[84px] flex-col justify-between rounded-lg border p-1.5", scope?.mode)}
      style={{ ...scope?.style, background: colors.frame, borderColor: colors.border }}
    >
      <span
        className="flex h-10 items-center justify-between rounded-md pl-2 pr-1.5"
        style={{ background: colors.surface, color: colors.text }}
      >
        <span className="text-xl font-semibold leading-none">{sample}</span>
        <span
          className="flex h-7 w-9 flex-col justify-center gap-[3px] rounded border px-1"
          style={{ background: colors.card, borderColor: colors.border }}
        >
          <span className="h-[3px] w-3.5 rounded-full" style={{ background: colors.text }} />
          <span className="h-[3px] w-5 rounded-full" style={{ background: colors.line }} />
          <span className="flex items-center gap-[3px]">
            <span className="size-1.5 rounded-[2px]" style={{ background: colors.accent }} />
            <span className="h-[3px] w-3 rounded-full" style={{ background: colors.accent }} />
          </span>
        </span>
      </span>
      <span className="flex pl-[3px]">
        {colors.swatches.map(([role, color]) => (
          <span
            key={role}
            className="-ml-[3px] size-3.5 rounded-full border-2"
            style={{ background: color, borderColor: colors.frame }}
          />
        ))}
      </span>
    </span>
  );
}

function paletteColors(palette: ThemePalette): PreviewColors {
  return {
    frame: palette.sidebar,
    surface: palette.background,
    text: palette.foreground,
    card: palette.popover,
    border: palette.border,
    line: palette.mutedForeground,
    accent: palette.primary,
    swatches: [
      ["text", palette.foreground],
      ["accent", palette.primary],
      ["selected", palette.selected],
      ["muted-text", palette.mutedForeground],
      ["muted", palette.muted],
      ["border", palette.border],
    ],
  };
}

function ThemeCardRow({
  mode,
  value,
  cards,
  onChange,
  testIdPrefix,
}: Readonly<{
  mode: Theme;
  value: string;
  cards: readonly ThemeCard[];
  onChange: (id: string) => void;
  testIdPrefix: string;
}>) {
  const { t } = useTranslation(["settings"]);
  const labelId = useId();
  const label =
    mode === "dark"
      ? t(($) => $.settings.appearance.app.themePresets.dark)
      : t(($) => $.settings.appearance.app.themePresets.light);
  const sample = t(($) => $.settings.appearance.app.themePresets.sample);
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  useScrollEdges(strip);
  useEffect(() => {
    const chosen = strip?.querySelector<HTMLElement>('[data-state="checked"]');
    if (!strip || !chosen) return;
    strip.scrollLeft = Math.max(0, chosen.offsetLeft - (strip.clientWidth - chosen.offsetWidth) / 2);
  }, [strip]);
  return (
    <div className="space-y-2">
      <div id={labelId} className="text-xs font-medium text-muted-foreground">
        {label}
      </div>
      <RadioGroup
        ref={setStrip}
        aria-labelledby={labelId}
        value={value}
        onValueChange={onChange}
        className={cn("relative flex gap-3 overflow-x-auto pb-1", SIDEWAYS_FADE)}
      >
        {cards.map((card) => (
          <RadioGroupCard
            key={card.id}
            value={card.id}
            label={card.name}
            className="w-32 shrink-0"
            data-testid={`${testIdPrefix}-${mode}-${card.id}`}
          >
            <ThemePreview colors={card.colors} scope={card.scope} sample={sample} />
          </RadioGroupCard>
        ))}
      </RadioGroup>
    </div>
  );
}

function ThemeCardSetting({
  testId,
  title,
  description,
  children,
}: Readonly<{ testId: string; title: string; description: string; children: ReactNode }>) {
  return (
    <div data-testid={testId} className="rounded-lg border bg-card p-3">
      <div className="text-sm font-medium">{title}</div>
      <div className="mb-3 mt-1 text-xs text-muted-foreground">{description}</div>
      <div className="space-y-4">{children}</div>
    </div>
  );
}

export function ThemePresetSetting() {
  const { t } = useTranslation(["settings"]);
  const appThemeLight = useSettingsStore((state) => state.appThemeLight);
  const appThemeDark = useSettingsStore((state) => state.appThemeDark);
  const setAppTheme = useSettingsStore((state) => state.setAppTheme);
  return (
    <ThemeCardSetting
      testId="settings-row-theme-presets"
      title={t(($) => $.settings.appearance.app.themePresets.label)}
      description={t(($) => $.settings.appearance.app.themePresets.description)}
    >
      {MODES.map((mode) => (
        <ThemeCardRow
          key={mode}
          mode={mode}
          value={mode === "dark" ? appThemeDark : appThemeLight}
          cards={themePresets(mode).map((preset) => ({
            id: preset.id,
            name: preset.name,
            colors: paletteColors(preset.palette),
          }))}
          onChange={(id) => setAppTheme(mode, id)}
          testIdPrefix="theme-preset"
        />
      ))}
    </ThemeCardSetting>
  );
}

const editorColor = (id: EditorColorId) => themeColorValue(id);

const EDITOR_PREVIEW: PreviewColors = {
  frame: `color-mix(in srgb, ${editorColor("text")} 6%, ${editorColor("background")})`,
  surface: editorColor("background"),
  text: editorColor("text"),
  card: editorColor("selection"),
  border: `color-mix(in srgb, ${editorColor("lineNumbers")} 35%, ${editorColor("background")})`,
  line: editorColor("comment"),
  accent: editorColor("structure"),
  swatches: (["text", "structure", "command", "math", "value", "comment"] as const).map(
    (id) => [id, editorColor(id)] as const,
  ),
};

function useEditorThemeCards(mode: Theme): readonly ThemeCard[] {
  const accentColor = useSettingsStore((state) => state.accentColor);
  const appTheme = useSettingsStore((state) => (mode === "dark" ? state.appThemeDark : state.appThemeLight));
  return useMemo(() => {
    const preset = findThemePreset(mode, appTheme);
    const style = {
      "--background": preset.palette.background,
      "--foreground": preset.palette.foreground,
      "--muted-foreground": preset.palette.mutedForeground,
      ...accentTokenDefaults(mode, accentColor, preset),
    };
    return EDITOR_THEMES.map((theme) => ({
      id: theme.id,
      name: theme.name,
      colors: EDITOR_PREVIEW,
      scope: { mode, theme: theme.id, style },
    }));
  }, [mode, appTheme, accentColor]);
}

function EditorThemeRow({ mode }: Readonly<{ mode: Theme }>) {
  const value = useSettingsStore((state) => (mode === "dark" ? state.editorThemeDark : state.editorThemeLight));
  const setEditorTheme = useSettingsStore((state) => state.setEditorTheme);
  const cards = useEditorThemeCards(mode);
  return (
    <ThemeCardRow
      mode={mode}
      value={value}
      cards={cards}
      onChange={(id) => {
        const theme = EDITOR_THEMES.find((option) => option.id === id);
        if (theme) setEditorTheme(mode, theme.id);
      }}
      testIdPrefix="settings-editor-theme"
    />
  );
}

export function EditorThemeSetting() {
  const { t } = useTranslation(["settings"]);
  return (
    <ThemeCardSetting
      testId="settings-row-editor-theme"
      title={t(($) => $.settings.appearance.editor.theme.label)}
      description={t(($) => $.settings.appearance.editor.theme.description)}
    >
      {MODES.map((mode) => (
        <EditorThemeRow key={mode} mode={mode} />
      ))}
    </ThemeCardSetting>
  );
}
