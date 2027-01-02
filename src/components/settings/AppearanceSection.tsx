import { Suspense, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { LayoutToggle } from "@/components/library/LayoutToggle";
import { useTranslation } from "react-i18next";
import { ChevronRight, Plus, RotateCcw } from "lucide-react";
import { DotPattern } from "@/components/ui/dot-pattern";
import { GridPattern } from "@/components/ui/grid-pattern";
import { Button } from "@/components/ui/button";
import { ColorPicker } from "@/components/ui/color-picker";
import { ColorSwatch } from "@/components/ui/color-swatch";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { i18n, loadNamespace } from "@/i18n";
import { cursorThemeFor, editorThemeCursorColor } from "@/lib/editor-cursor-color";
import { formatNumber } from "@/lib/intl";
import { PEER_NAME_MODES, type PeerNameMode } from "@/lib/peer-name-modes";
import { applyTheme, currentTheme, useTheme, type ThemePreference } from "@/lib/theme";
import {
  DEFAULT_ACCENT_COLOR,
  THEME_CUSTOMIZATION_CHANGED_EVENT,
  hasThemeCustomization,
  resetThemeCustomization,
} from "@/lib/theme-customization";
import { SELECTED_BORDER } from "@/components/ui/selected-border";
import { cn } from "@/lib/utils";
import {
  ACCENTS,
  APP_ICONS,
  APP_ZOOM_RANGE,
  EDITOR_CURSOR_BLINKING,
  EDITOR_BLOCK_RAILS,
  EDITOR_CURSOR_HEIGHTS,
  EDITOR_CURSOR_WIDTH_RANGE,
  EDITOR_SURFACES,
  EDITOR_CUSTOM_LETTER_SPACING,
  EDITOR_CUSTOM_LINE_HEIGHT,
  EDITOR_FONT_SIZE_RANGE,
  EDITOR_FONT_SIZES,
  EDITOR_LETTER_SPACING_OPTIONS,
  EDITOR_LETTER_SPACINGS,
  EDITOR_KEYMAP_MODES,
  EDITOR_LINE_HEIGHT_OPTIONS,
  EDITOR_MODE_SWITCH_STYLES,
  EDITOR_TAB_SIZE_RANGE,
  FILE_MOVE_REFERENCE_OPTIONS,
  type EditorBlockRail,
  type EditorCursorBlinking,
  type EditorCursorHeight,
  type EditorModeSwitchStyle,
  type FileMoveReferences,
  PDF_DARK_MODES,
  PREVIEW_OPENS_ON,
  TERMINAL_COLOR_THEMES,
  TERMINAL_FONTS,
  LATEX_FORMATTER_INDENT_RANGE,
  LATEX_FORMATTER_LINE_WIDTH_RANGE,
  TYPST_FORMATTER_INDENT_RANGE,
  TYPST_FORMATTER_LINE_WIDTH_RANGE,
  appIconSource,
  clampEditorFontSize,
  clampEditorLetterSpacing,
  clampEditorLineHeight,
  sectionDiffersFromDefaults,
  type AppIconId,
  type EditorLetterSpacing,
  type EditorSurface,
  type PdfDarkMode,
  type PreviewOpensOn,
  type TerminalColorThemeId,
  type TerminalCursorStyle,
  useSettingsStore,
} from "@/store/settings";
import { LAYOUT_OPTIONS } from "@/components/layout/TopToolbar";
import { intended, lazy } from "@/lib/preloadable";
import { APP_FONT_SIZE_RANGE } from "@/lib/app-font-sizes";
import { TickSlider } from "@/components/ui/tick-slider";
import { THEME_ICONS, THEME_PREFERENCES, themePreferenceLabel } from "@/components/layout/ThemeControls";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { SettingsGroup } from "@/components/settings/AppearanceControls";
import { PdfSyncSettings } from "@/components/settings/PdfSyncSettings";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { TerminalBehaviorRows } from "@/components/settings/TerminalBehaviorRows";
import { SystemFontSettingsRow } from "@/components/settings/SystemFontPicker";
import { ResetToDefaults } from "@/components/settings/ResetToDefaults";
import { ThemeCustomization, ThemeTokenField, useThemeTokenEditor } from "@/components/settings/ThemeCustomization";
import { EditorThemeSetting, ThemePresetSetting } from "@/components/settings/ThemePresets";
import { useThemePreset } from "@/hooks/use-theme-preset";
import { themePresetStyle } from "@/lib/theme-presets";
import { VisualAppearanceTab } from "@/components/settings/VisualAppearance";
import { useSettingsTab } from "@/components/settings/use-settings-tab";
import { EditorColors } from "@/components/settings/EditorColors";
import { SectionHeading } from "@/components/ui/section-heading";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { InfoHint } from "@/components/ui/info-hint";
import { CustomNumberInput } from "@/components/settings/CustomNumberInput";
import { FolderAppearanceTab } from "@/components/settings/FolderAppearance";
import { FontSizeControl } from "@/components/settings/FontSizeControl";
import { LoadingState } from "@/components/ui/empty";
import { SettingsOptionCards } from "@/components/settings/SettingsOptionCards";
import { commentMarkStyle } from "@/components/ui/comments/comment-mark-styles";
import { COMMENT_COLORS, type CommentColor } from "@/lib/comment-color";
import { Collapse } from "@/components/ui/collapse";

const NotesAppearanceTab = lazy(
  () =>
    Promise.all([import("@/components/settings/NotesAppearance"), loadNamespace("notes")]).then(([module]) => ({
      default: module.NotesAppearanceTab,
    })),
  { warm: () => intended("settings") && useSettingsStore.getState().notes },
);

const APPEARANCE_TABS = [
  { id: "app", label: () => i18n.t(($) => $.settings.appearance.tabs.app) },
  { id: "folders", label: () => i18n.t(($) => $.settings.appearance.tabs.folders) },
  { id: "editor", label: () => i18n.t(($) => $.settings.appearance.tabs.editor) },
  { id: "visual", label: () => i18n.t(($) => $.settings.appearance.tabs.visual) },
  { id: "terminal", label: () => i18n.t(($) => $.settings.appearance.tabs.terminal) },
  { id: "pdf", label: () => i18n.t(($) => $.settings.appearance.tabs.pdf) },
  { id: "files", label: () => i18n.t(($) => $.settings.appearance.tabs.files) },
  { id: "notes", label: () => i18n.t(($) => $.settings.appearance.tabs.notes) },
] as const;

type AppearanceTabId = (typeof APPEARANCE_TABS)[number]["id"];

function ZenModeSettings() {
  const { t } = useTranslation(["settings"]);
  const fullScreen = useSettingsStore((state) => state.zenFullScreen);
  const setFullScreen = useSettingsStore((state) => state.setZenFullScreen);
  const showPdf = useSettingsStore((state) => state.zenShowPdfOnCompile);
  const setShowPdf = useSettingsStore((state) => state.setZenShowPdfOnCompile);

  return (
    <section
      className="space-y-3 pt-3"
      aria-labelledby="settings-appearance-zen-heading"
      data-testid="settings-appearance-zen"
    >
      <SectionHeading id="settings-appearance-zen-heading">
        {t(($) => $.settings.appearance.zen.title)}
      </SectionHeading>
      <SettingsToggleRow
        testId="settings-row-zen-full-screen"
        label={t(($) => $.settings.appearance.zen.fullScreen.label)}
        description={t(($) => $.settings.appearance.zen.fullScreen.description)}
        checked={fullScreen}
        onChange={setFullScreen}
      />
      <SettingsToggleRow
        testId="settings-row-zen-show-pdf"
        label={t(($) => $.settings.appearance.zen.showPdf.label)}
        description={t(($) => $.settings.appearance.zen.showPdf.description)}
        checked={showPdf}
        onChange={setShowPdf}
      />
    </section>
  );
}

function CommentColorPreview({ color, sample }: Readonly<{ color: CommentColor; sample: string }>) {
  return (
    <div data-comment-color={color} className="flex h-14 w-full items-center justify-center rounded bg-background">
      <span style={commentMarkStyle(true)} className="px-1 text-sm text-foreground">
        {sample}
      </span>
    </div>
  );
}

function CommentColorSetting() {
  const { t } = useTranslation(["settings"]);
  const commentColor = useSettingsStore((state) => state.commentColor);
  const setCommentColor = useSettingsStore((state) => state.setCommentColor);
  const names: Record<CommentColor, string> = {
    indigo: t(($) => $.settings.appearance.app.commentColor.indigo),
    graphite: t(($) => $.settings.appearance.app.commentColor.graphite),
    leaf: t(($) => $.settings.appearance.app.commentColor.leaf),
    accent: t(($) => $.settings.appearance.app.commentColor.accent),
  };
  const sample = t(($) => $.settings.appearance.app.commentColor.sample);
  return (
    <SettingsOptionCards
      testId="settings-row-comment-color"
      label={t(($) => $.settings.appearance.app.commentColor.label)}
      description={t(($) => $.settings.appearance.app.commentColor.description)}
      value={commentColor}
      onChange={setCommentColor}
      columns={4}
      optionTestId={(id) => `settings-comment-color-${id}`}
      options={COMMENT_COLORS.map((id) => ({
        id,
        label: names[id],
        preview: <CommentColorPreview color={id} sample={sample} />,
      }))}
    />
  );
}

function HomePreview({ pattern, children }: Readonly<{ pattern: string; children?: ReactNode }>) {
  return (
    <div className="relative h-14 w-full overflow-hidden rounded bg-[var(--home-background)]">
      {pattern === "dots" ? <DotPattern width={10} height={10} radius={0.75} /> : null}
      {pattern === "grid" ? <GridPattern width={16} height={16} className="home-grid-fade" /> : null}
      {children}
    </div>
  );
}

function AppAppearanceTab() {
  const { t } = useTranslation(["common", "settings"]);
  const { preference, setPreference, theme } = useTheme();
  const themeAccent = themePresetStyle(useThemePreset(theme)).primary ?? DEFAULT_ACCENT_COLOR;
  const dockPlacement = useSettingsStore((state) => state.dockPlacement);
  const setDockPlacement = useSettingsStore((state) => state.setDockPlacement);
  const bgPattern = useSettingsStore((state) => state.bgPattern);
  const setBgPattern = useSettingsStore((state) => state.setBgPattern);
  const appIcon = useSettingsStore((state) => state.appIcon);
  const setAppIcon = useSettingsStore((state) => state.setAppIcon);
  const appIconLabels: Readonly<Record<AppIconId, string>> = {
    classic: t(($) => $.settings.appearance.app.appIcon.classic),
    pastel: t(($) => $.settings.appearance.app.appIcon.pastel),
    blue: t(($) => $.settings.appearance.app.appIcon.blue),
    light: t(($) => $.settings.appearance.app.appIcon.light),
    prism: t(($) => $.settings.appearance.app.appIcon.prism),
    iridescent: t(($) => $.settings.appearance.app.appIcon.iridescent),
    ocean: t(($) => $.settings.appearance.app.appIcon.ocean),
    mint: t(($) => $.settings.appearance.app.appIcon.mint),
    aurora: t(($) => $.settings.appearance.app.appIcon.aurora),
    sunset: t(($) => $.settings.appearance.app.appIcon.sunset),
    coral: t(($) => $.settings.appearance.app.appIcon.coral),
  };
  const accentColor = useSettingsStore((state) => state.accentColor);
  const setAccentColor = useSettingsStore((state) => state.setAccentColor);
  const appFontSize = useSettingsStore((state) => state.appFontSize);
  const setAppFontSize = useSettingsStore((state) => state.setAppFontSize);
  const appZoom = useSettingsStore((state) => state.appZoom);
  const setAppZoom = useSettingsStore((state) => state.setAppZoom);
  const appFontFamily = useSettingsStore((state) => state.appFontFamily);
  const setAppFontFamily = useSettingsStore((state) => state.setAppFontFamily);
  const alwaysShowScrollbars = useSettingsStore((state) => state.alwaysShowScrollbars);
  const setAlwaysShowScrollbars = useSettingsStore((state) => state.setAlwaysShowScrollbars);

  return (
    <div className="space-y-3">
      <SettingsOptionCards
        label={t(($) => $.settings.appearance.app.dock.label)}
        description={t(($) => $.settings.appearance.app.dock.description)}
        value={dockPlacement}
        onChange={setDockPlacement}
        optionTestId={(id) => `settings-dock-placement-${id}`}
        options={[
          {
            id: "left",
            label: t(($) => $.settings.appearance.app.dock.left),
            preview: (
              <HomePreview pattern={bgPattern}>
                <div className="absolute inset-y-1 left-1 w-2 rounded bg-foreground/30" />
              </HomePreview>
            ),
          },
          {
            id: "bottom",
            label: t(($) => $.settings.appearance.app.dock.bottom),
            preview: (
              <HomePreview pattern={bgPattern}>
                <div className="absolute inset-x-0 bottom-1 mx-auto h-2 w-10 rounded bg-foreground/30" />
              </HomePreview>
            ),
          },
          {
            id: "right",
            label: t(($) => $.settings.appearance.app.dock.right),
            preview: (
              <HomePreview pattern={bgPattern}>
                <div className="absolute inset-y-1 right-1 w-2 rounded bg-foreground/30" />
              </HomePreview>
            ),
          },
        ]}
      />

      <SettingsOptionCards
        label={t(($) => $.settings.appearance.app.bgPattern.label)}
        description={t(($) => $.settings.appearance.app.bgPattern.description)}
        value={bgPattern}
        onChange={setBgPattern}
        optionTestId={(id) => `settings-bg-pattern-${id}`}
        options={[
          { id: "dots", label: t(($) => $.settings.appearance.app.bgPattern.dots), preview: <HomePreview pattern="dots" /> },
          { id: "grid", label: t(($) => $.settings.appearance.app.bgPattern.grid), preview: <HomePreview pattern="grid" /> },
          { id: "none", label: t(($) => $.common.state.none), preview: <HomePreview pattern="none" /> },
        ]}
      />

      <SettingsRow
        testId="settings-row-appearance"
        label={t(($) => $.settings.appearance.app.theme.label)}
        description={t(($) => $.settings.appearance.app.theme.description)}
        control={
          <SegmentedControl<ThemePreference>
            iconOnly
            itemClassName="w-14"
            ariaLabel={t(($) => $.settings.appearance.app.theme.label)}
            value={preference}
            onValueChange={setPreference}
            options={THEME_PREFERENCES.map((value) => {
              const Icon = THEME_ICONS[value];
              return {
                value,
                label: themePreferenceLabel(value),
                icon: <Icon aria-hidden />,
                testId: `settings-appearance-${value}`,
              };
            })}
          />
        }
      />

      <ThemePresetSetting />

      <SettingsRow
        testId="settings-row-accent"
        className="flex-wrap gap-y-2"
        label={t(($) => $.settings.appearance.app.accent.label)}
        description={t(($) => $.settings.appearance.app.accent.description)}
        control={
          <div className="flex flex-wrap items-center gap-2">
            <ColorSwatch
              color={themeAccent}
              name={t(($) => $.settings.appearance.app.accent.theme)}
              label={t(($) => $.settings.appearance.app.accent.themeAriaLabel)}
              pressed={accentColor === ""}
              onClick={() => setAccentColor("")}
              data-testid="settings-accent-theme"
            />
            <span aria-hidden className="mx-0.5 h-5 w-px bg-border" />
            {ACCENTS.map((accent) => (
              <ColorSwatch
                key={accent.id}
                color={accent.color}
                name={accent.name}
                label={t(($) => $.settings.appearance.app.accent.swatchAriaLabel, { name: accent.name })}
                pressed={accentColor === accent.color}
                onClick={() => setAccentColor(accent.color)}
              />
            ))}
          </div>
        }
      />

      <CommentColorSetting />

      <SettingsRow
        testId="settings-row-app-font-size"
        label={t(($) => $.settings.appearance.app.fontSize.label)}
        description={t(($) => $.settings.appearance.app.fontSize.description)}
        control={
          <TickSlider
            label={t(($) => $.settings.appearance.app.fontSize.label)}
            testId="settings-app-font-size"
            min={APP_FONT_SIZE_RANGE.min}
            max={APP_FONT_SIZE_RANGE.max}
            step={APP_FONT_SIZE_RANGE.step}
            labelEvery={1}
            value={appFontSize}
            onValueChange={setAppFontSize}
            format={(size) => t(($) => $.settings.appearance.fontSizeOption, { size })}
          />
        }
      />

      <SettingsRow
        testId="settings-row-app-zoom"
        label={t(($) => $.settings.appearance.app.zoom.label)}
        description={t(($) => $.settings.appearance.app.zoom.description)}
        control={
          <TickSlider
            label={t(($) => $.settings.appearance.app.zoom.label)}
            testId="settings-app-zoom"
            min={APP_ZOOM_RANGE.min}
            max={APP_ZOOM_RANGE.max}
            step={APP_ZOOM_RANGE.step}
            labelEvery={20}
            value={appZoom}
            onValueChange={setAppZoom}
            format={(value) => t(($) => $.settings.appearance.app.zoom.option, { value })}
          />
        }
      />

      <SystemFontSettingsRow
        testId="settings-row-app-font"
        id="settings-app-font"
        use="app"
        label={t(($) => $.settings.appearance.app.font.label)}
        description={t(($) => $.settings.appearance.app.font.description)}
        value={appFontFamily}
        onChange={setAppFontFamily}
      />
      <SettingsToggleRow
        testId="settings-row-always-show-scrollbars"
        label={t(($) => $.settings.appearance.app.scrollbars.label)}
        description={t(($) => $.settings.appearance.app.scrollbars.description)}
        checked={alwaysShowScrollbars}
        onChange={setAlwaysShowScrollbars}
      />
      <ThemeCustomization />

      <CollapsibleSection
        id="settings-row-app-icon"
        leading={
          <img
            src={appIconSource(appIcon)}
            alt=""
            draggable={false}
            className="size-10 shrink-0"
          />
        }
        title={t(($) => $.settings.appearance.app.appIcon.label)}
        description={t(($) => $.settings.appearance.app.appIcon.description)}
        trailing={
          <InfoHint label={t(($) => $.settings.appearance.app.appIcon.about)}>
            {t(($) => $.settings.appearance.app.appIcon.note)}
          </InfoHint>
        }
      >
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {APP_ICONS.map((option) => {
            const active = appIcon === option.id;
            return (
              <button
                type="button"
                key={option.id}
                data-testid={`settings-app-icon-${option.id}`}
                aria-pressed={active}
                onClick={() => setAppIcon(option.id)}
                className={cn(
                  "flex min-w-0 flex-col items-center gap-2 rounded-md border bg-card p-3 text-center text-xs font-medium break-words transition-colors",
                  active
                    ? cn(SELECTED_BORDER, "bg-primary/5")
                    : "border-border hover:bg-accent",
                )}
              >
                <div className="flex h-14 w-full items-center justify-center rounded bg-muted">
                  <img src={option.src} alt="" draggable={false} className="size-10" />
                </div>
                {appIconLabels[option.id]}
              </button>
            );
          })}
        </div>
      </CollapsibleSection>
    </div>
  );
}

function useThemeCustomized(): boolean {
  const [customized, setCustomized] = useState(() => hasThemeCustomization());
  useEffect(() => {
    const update = () => setCustomized(hasThemeCustomization());
    window.addEventListener(THEME_CUSTOMIZATION_CHANGED_EVENT, update);
    return () => window.removeEventListener(THEME_CUSTOMIZATION_CHANGED_EVENT, update);
  }, []);
  return customized;
}

function EditorCursorColorRow() {
  const { t } = useTranslation(["settings"]);
  const editorThemeLight = useSettingsStore((state) => state.editorThemeLight);
  const editorThemeDark = useSettingsStore((state) => state.editorThemeDark);
  const accentColor = useSettingsStore((state) => state.accentColor);
  const light = useSettingsStore((state) => state.editorCursorColorLight);
  const dark = useSettingsStore((state) => state.editorCursorColorDark);
  const setEditorCursorColor = useSettingsStore((state) => state.setEditorCursorColor);
  const { theme } = useTheme();
  const colors: Readonly<Record<EditorSurface, string>> = { light, dark };
  const themeColors = useMemo(() => {
    const themes = { light: editorThemeLight, dark: editorThemeDark };
    return {
      light: editorThemeCursorColor("light", cursorThemeFor("light", themes), { theme, accentColor }),
      dark: editorThemeCursorColor("dark", cursorThemeFor("dark", themes), { theme, accentColor }),
    };
  }, [editorThemeLight, editorThemeDark, theme, accentColor]);
  const surfaceLabels: Readonly<Record<EditorSurface, string>> = {
    light: t(($) => $.settings.appearance.editor.cursorColor.light),
    dark: t(($) => $.settings.appearance.editor.cursorColor.dark),
  };
  const pickLabels: Readonly<Record<EditorSurface, string>> = {
    light: t(($) => $.settings.appearance.editor.cursorColor.pickLight),
    dark: t(($) => $.settings.appearance.editor.cursorColor.pickDark),
  };

  return (
    <SettingsRow
      testId="settings-row-editor-cursor-color"
      label={t(($) => $.settings.appearance.editor.cursorColor.label)}
      description={t(($) => $.settings.appearance.editor.cursorColor.description)}
      control={
        <div className="flex shrink-0 items-center gap-3">
          {light || dark ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                for (const surface of EDITOR_SURFACES) setEditorCursorColor(surface, "");
              }}
            >
              <RotateCcw aria-hidden />
              {t(($) => $.settings.appearance.editor.cursorColor.useTheme)}
            </Button>
          ) : null}
          {EDITOR_SURFACES.map((surface) => (
            <div
              key={surface}
              data-testid={`settings-editor-cursor-color-${surface}`}
              data-custom={colors[surface] ? "true" : "false"}
              className="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <span aria-hidden>{surfaceLabels[surface]}</span>
              <ColorPicker
                ariaLabel={pickLabels[surface]}
                value={colors[surface] || themeColors[surface]}
                onChange={(color) => setEditorCursorColor(surface, color)}
              />
            </div>
          ))}
        </div>
      }
    />
  );
}

function DisabledHint({
  disabled,
  hint,
  children,
}: Readonly<{ disabled: boolean; hint: string; children: ReactNode }>) {
  if (!disabled) return <>{children}</>;
  return (
    <Tooltip label={hint} side="top" wide>
      <span className="inline-flex cursor-not-allowed">
        <span className="pointer-events-none inline-flex">{children}</span>
      </span>
    </Tooltip>
  );
}

function EditorFontSizeControl({ disabled }: Readonly<{ disabled: boolean }>) {
  const { t } = useTranslation(["settings"]);
  const size = useSettingsStore((state) => state.editorFontSize);
  const setSize = useSettingsStore((state) => state.setEditorFontSize);
  return (
    <FontSizeControl
      value={size}
      onChange={setSize}
      presets={EDITOR_FONT_SIZES}
      range={EDITOR_FONT_SIZE_RANGE}
      clamp={clampEditorFontSize}
      ariaLabel={t(($) => $.settings.appearance.editor.fontSize.label)}
      testId="settings-editor-font-size"
      disabled={disabled}
    />
  );
}

function EditorLetterSpacingControl() {
  const { t } = useTranslation(["settings"]);
  const letterSpacing = useSettingsStore((state) => state.editorLetterSpacing);
  const setLetterSpacing = useSettingsStore((state) => state.setEditorLetterSpacing);
  const custom = useSettingsStore((state) => state.editorCustomLetterSpacing);
  const setCustom = useSettingsStore((state) => state.setEditorCustomLetterSpacing);
  const optionLabel = (option: EditorLetterSpacing) => {
    if (option === "normal") return t(($) => $.settings.appearance.editor.letterSpacing.options.normal);
    if (option === "custom") return t(($) => $.settings.appearance.editor.letterSpacing.options.custom);
    return t(($) => $.settings.appearance.editor.letterSpacing.option, {
      value: formatNumber(EDITOR_LETTER_SPACINGS[option]),
    });
  };

  return (
    <div className="flex shrink-0 items-center gap-2">
      <Select value={letterSpacing} onValueChange={(value) => setLetterSpacing(value as EditorLetterSpacing)}>
        <SelectTrigger className="w-[168px]" data-testid="settings-editor-letter-spacing-trigger">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {EDITOR_LETTER_SPACING_OPTIONS.map((option) => (
            <SelectItem key={option} value={option}>
              {optionLabel(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {letterSpacing === "custom" ? (
        <CustomNumberInput
          value={custom}
          onCommit={setCustom}
          range={EDITOR_CUSTOM_LETTER_SPACING}
          clamp={clampEditorLetterSpacing}
          ariaLabel={t(($) => $.settings.appearance.editor.letterSpacing.customLabel)}
          testId="settings-editor-letter-spacing-custom"
        />
      ) : null}
    </div>
  );
}

function EditorAppearanceTab() {
  const { t } = useTranslation(["common", "settings"]);
  const editorKeymap = useSettingsStore((state) => state.editorKeymap);
  const setEditorKeymap = useSettingsStore((state) => state.setEditorKeymap);
  const editorTabSize = useSettingsStore((state) => state.editorTabSize);
  const setEditorTabSize = useSettingsStore((state) => state.setEditorTabSize);
  const editorLineWrap = useSettingsStore((state) => state.editorLineWrap);
  const setEditorLineWrap = useSettingsStore((state) => state.setEditorLineWrap);
  const editorLineHeight = useSettingsStore((state) => state.editorLineHeight);
  const setEditorLineHeight = useSettingsStore((state) => state.setEditorLineHeight);
  const editorAutocomplete = useSettingsStore((state) => state.editorAutocomplete);
  const setEditorAutocomplete = useSettingsStore((state) => state.setEditorAutocomplete);
  const editorAutoCloseBrackets = useSettingsStore(
    (state) => state.editorAutoCloseBrackets,
  );
  const setEditorAutoCloseBrackets = useSettingsStore(
    (state) => state.setEditorAutoCloseBrackets,
  );
  const editorAutoCloseMath = useSettingsStore(
    (state) => state.editorAutoCloseMath,
  );
  const setEditorAutoCloseMath = useSettingsStore(
    (state) => state.setEditorAutoCloseMath,
  );
  const editorGroupScripts = useSettingsStore(
    (state) => state.editorGroupScripts,
  );
  const setEditorGroupScripts = useSettingsStore(
    (state) => state.setEditorGroupScripts,
  );
  const editorScriptOperators = useSettingsStore(
    (state) => state.editorScriptOperators,
  );
  const setEditorScriptOperators = useSettingsStore(
    (state) => state.setEditorScriptOperators,
  );
  const editorAutoCloseEnvironments = useSettingsStore(
    (state) => state.editorAutoCloseEnvironments,
  );
  const setEditorAutoCloseEnvironments = useSettingsStore(
    (state) => state.setEditorAutoCloseEnvironments,
  );
  const editorGhostCompletion = useSettingsStore(
    (state) => state.editorGhostCompletion,
  );
  const setEditorGhostCompletion = useSettingsStore(
    (state) => state.setEditorGhostCompletion,
  );
  const editorCursorBlinking = useSettingsStore((state) => state.editorCursorBlinking);
  const setEditorCursorBlinking = useSettingsStore((state) => state.setEditorCursorBlinking);
  const collaboratorNames = useSettingsStore((state) => state.collaboratorNames);
  const setCollaboratorNames = useSettingsStore((state) => state.setCollaboratorNames);
  const editorMathPreview = useSettingsStore((state) => state.editorMathPreview);
  const editorKeepVisualMode = useSettingsStore((state) => state.editorKeepVisualMode);
  const setEditorKeepVisualMode = useSettingsStore((state) => state.setEditorKeepVisualMode);
  const editorModeSwitchStyle = useSettingsStore((state) => state.editorModeSwitchStyle);
  const setEditorModeSwitchStyle = useSettingsStore((state) => state.setEditorModeSwitchStyle);
  const setEditorMathPreview = useSettingsStore(
    (state) => state.setEditorMathPreview,
  );
  const editorStickyScroll = useSettingsStore((state) => state.editorStickyScroll);
  const setEditorStickyScroll = useSettingsStore(
    (state) => state.setEditorStickyScroll,
  );
  const editorUsesAppFont = useSettingsStore((state) => state.editorUsesAppFont);
  const setEditorUsesAppFont = useSettingsStore((state) => state.setEditorUsesAppFont);
  const followsAppFont = t(($) => $.settings.appearance.editor.useAppFont.disabledHint);
  const editorCustomLineHeight = useSettingsStore((state) => state.editorCustomLineHeight);
  const setEditorCustomLineHeight = useSettingsStore((state) => state.setEditorCustomLineHeight);
  const editorFontFamily = useSettingsStore((state) => state.editorFontFamily);
  const setEditorFontFamily = useSettingsStore((state) => state.setEditorFontFamily);
  const editorCjkFontFamily = useSettingsStore((state) => state.editorCjkFontFamily);
  const setEditorCjkFontFamily = useSettingsStore((state) => state.setEditorCjkFontFamily);
  const editorRtlFontFamily = useSettingsStore((state) => state.editorRtlFontFamily);
  const setEditorRtlFontFamily = useSettingsStore((state) => state.setEditorRtlFontFamily);
  const editorCursorWidth = useSettingsStore((state) => state.editorCursorWidth);
  const setEditorCursorWidth = useSettingsStore((state) => state.setEditorCursorWidth);
  const editorCursorHeight = useSettingsStore((state) => state.editorCursorHeight);
  const setEditorCursorHeight = useSettingsStore((state) => state.setEditorCursorHeight);
  const editorHighlightCurrentLine = useSettingsStore((state) => state.editorHighlightCurrentLine);
  const setEditorHighlightCurrentLine = useSettingsStore(
    (state) => state.setEditorHighlightCurrentLine,
  );
  const fileMoveReferences = useSettingsStore((state) => state.fileMoveReferences);
  const setFileMoveReferences = useSettingsStore((state) => state.setFileMoveReferences);

  return (
    <div className="space-y-3">
      <SettingsToggleRow
        testId="settings-row-editor-use-app-font"
        label={t(($) => $.settings.appearance.editor.useAppFont.label)}
        description={t(($) => $.settings.appearance.editor.useAppFont.description)}
        checked={editorUsesAppFont}
        onChange={setEditorUsesAppFont}
      />

      <SettingsRow
        testId="settings-row-editor-font-size"
        label={t(($) => $.settings.appearance.editor.fontSize.label)}
        description={t(($) => $.settings.appearance.editor.fontSize.description)}
        control={
          <DisabledHint disabled={editorUsesAppFont} hint={followsAppFont}>
            <EditorFontSizeControl disabled={editorUsesAppFont} />
          </DisabledHint>
        }
      />

      <SystemFontSettingsRow
        testId="settings-row-editor-font"
        id="settings-editor-font"
        use="editor"
        label={t(($) => $.settings.appearance.editor.font.label)}
        description={t(($) => $.settings.appearance.editor.font.description)}
        value={editorFontFamily}
        onChange={setEditorFontFamily}
        disabled={editorUsesAppFont}
        disabledHint={followsAppFont}
      />

      <SystemFontSettingsRow
        testId="settings-row-editor-cjk-font"
        id="settings-editor-cjk-font"
        use="app"
        label={t(($) => $.settings.appearance.editor.cjkFont.label)}
        description={t(($) => $.settings.appearance.editor.cjkFont.description)}
        value={editorCjkFontFamily}
        onChange={setEditorCjkFontFamily}
        disabled={editorUsesAppFont}
        disabledHint={followsAppFont}
      />

      <SystemFontSettingsRow
        testId="settings-row-editor-rtl-font"
        id="settings-editor-rtl-font"
        use="rtl"
        label={t(($) => $.settings.appearance.editor.rtlFont.label)}
        description={t(($) => $.settings.appearance.editor.rtlFont.description)}
        value={editorRtlFontFamily}
        onChange={setEditorRtlFontFamily}
        disabled={editorUsesAppFont}
        disabledHint={followsAppFont}
      />

      <EditorThemeSetting />

      <EditorColors />

      <SettingsRow
        testId="settings-row-editor-keymap"
        label={t(($) => $.settings.appearance.editor.keymap.label)}
        description={t(($) => $.settings.appearance.editor.keymap.description)}
        control={
          <SegmentedControl<typeof editorKeymap>
            value={editorKeymap}
            onValueChange={setEditorKeymap}
            ariaLabel={t(($) => $.settings.appearance.editor.keymap.label)}
            options={EDITOR_KEYMAP_MODES.map((mode) => ({
              value: mode,
              label: t(($) => $.settings.appearance.editor.keymap.options[mode]),
              testId: `settings-editor-keymap-${mode}`,
            }))}
          />
        }
      />

      <SettingsRow
        testId="settings-row-editor-tab-size"
        label={t(($) => $.settings.appearance.editor.tabSize.label)}
        description={t(($) => $.settings.appearance.editor.tabSize.description)}
        control={
          <TickSlider
            label={t(($) => $.settings.appearance.editor.tabSize.label)}
            testId="settings-editor-tab-size"
            min={EDITOR_TAB_SIZE_RANGE.min}
            max={EDITOR_TAB_SIZE_RANGE.max}
            step={EDITOR_TAB_SIZE_RANGE.step}
            labelEvery={1}
            value={editorTabSize}
            onValueChange={setEditorTabSize}
            format={String}
          />
        }
      />

      <SettingsRow
        testId="settings-row-editor-line-height"
        label={t(($) => $.settings.appearance.editor.lineHeight.label)}
        description={t(($) => $.settings.appearance.editor.lineHeight.description)}
        control={
          <div className="flex shrink-0 items-center gap-2">
            <Select
              value={editorLineHeight}
              onValueChange={(value) => setEditorLineHeight(value as typeof editorLineHeight)}
            >
              <SelectTrigger className="w-[168px]" data-testid="settings-editor-line-height-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EDITOR_LINE_HEIGHT_OPTIONS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {t(($) => $.settings.appearance.editor.lineHeight.options[option])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {editorLineHeight === "custom" ? (
              <CustomNumberInput
                value={editorCustomLineHeight}
                onCommit={setEditorCustomLineHeight}
                range={EDITOR_CUSTOM_LINE_HEIGHT}
                clamp={clampEditorLineHeight}
                ariaLabel={t(($) => $.settings.appearance.editor.lineHeight.customLabel)}
                testId="settings-editor-line-height-custom"
              />
            ) : null}
          </div>
        }
      />

      <SettingsRow
        testId="settings-row-editor-letter-spacing"
        label={t(($) => $.settings.appearance.editor.letterSpacing.label)}
        description={t(($) => $.settings.appearance.editor.letterSpacing.description)}
        control={<EditorLetterSpacingControl />}
      />

      <SettingsRow
        testId="settings-row-editor-cursor-width"
        label={t(($) => $.settings.appearance.editor.cursorWidth.label)}
        description={t(($) => $.settings.appearance.editor.cursorWidth.description)}
        control={
          <TickSlider
            label={t(($) => $.settings.appearance.editor.cursorWidth.label)}
            testId="settings-editor-cursor-width"
            min={EDITOR_CURSOR_WIDTH_RANGE.min}
            max={EDITOR_CURSOR_WIDTH_RANGE.max}
            step={EDITOR_CURSOR_WIDTH_RANGE.step}
            labelEvery={1}
            value={editorCursorWidth}
            onValueChange={setEditorCursorWidth}
            format={(width) => t(($) => $.settings.appearance.editor.cursorWidth.option, { width })}
          />
        }
      />

      <SettingsRow
        testId="settings-row-editor-cursor-height"
        label={t(($) => $.settings.appearance.editor.cursorHeight.label)}
        description={t(($) => $.settings.appearance.editor.cursorHeight.description)}
        control={
          <SegmentedControl<EditorCursorHeight>
            value={editorCursorHeight}
            onValueChange={setEditorCursorHeight}
            ariaLabel={t(($) => $.settings.appearance.editor.cursorHeight.label)}
            options={EDITOR_CURSOR_HEIGHTS.map((height) => ({
              value: height,
              label: t(($) => $.settings.appearance.editor.cursorHeight.options[height]),
            }))}
          />
        }
      />

      <SettingsRow
        testId="settings-row-editor-cursor-blinking"
        label={t(($) => $.settings.appearance.editor.cursorBlinking.label)}
        description={t(($) => $.settings.appearance.editor.cursorBlinking.description)}
        control={
          <Select
            value={editorCursorBlinking}
            onValueChange={(value) => setEditorCursorBlinking(value as EditorCursorBlinking)}
          >
            <SelectTrigger className="w-[168px]" data-testid="settings-editor-cursor-blinking-trigger">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EDITOR_CURSOR_BLINKING.map((style) => (
                <SelectItem key={style} value={style}>
                  {t(($) => $.settings.appearance.editor.cursorBlinking.options[style])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <EditorCursorColorRow />

      <SettingsRow
        testId="settings-row-collaborator-names"
        label={t(($) => $.settings.appearance.editor.collaboratorNames.label)}
        description={t(($) => $.settings.appearance.editor.collaboratorNames.description)}
        control={
          <Select value={collaboratorNames} onValueChange={(value) => setCollaboratorNames(value as PeerNameMode)}>
            <SelectTrigger className="w-[168px]" data-testid="settings-collaborator-names-trigger">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PEER_NAME_MODES.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {t(($) => $.settings.appearance.editor.collaboratorNames.options[mode])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.lineWrap.label)}
        description={t(($) => $.settings.appearance.editor.lineWrap.description)}
        checked={editorLineWrap}
        onChange={setEditorLineWrap}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.highlightCurrentLine.label)}
        description={t(($) => $.settings.appearance.editor.highlightCurrentLine.description)}
        checked={editorHighlightCurrentLine}
        onChange={setEditorHighlightCurrentLine}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.autocomplete.label)}
        description={t(($) => $.settings.appearance.editor.autocomplete.description)}
        checked={editorAutocomplete}
        onChange={setEditorAutocomplete}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.autoCloseBrackets.label)}
        description={t(($) => $.settings.appearance.editor.autoCloseBrackets.description)}
        checked={editorAutoCloseBrackets}
        onChange={setEditorAutoCloseBrackets}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.autoCloseMath.label)}
        description={t(($) => $.settings.appearance.editor.autoCloseMath.description)}
        checked={editorAutoCloseMath}
        onChange={setEditorAutoCloseMath}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.groupScripts.label)}
        description={t(($) => $.settings.appearance.editor.groupScripts.description)}
        checked={editorGroupScripts}
        onChange={setEditorGroupScripts}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.scriptOperators.label)}
        description={t(($) => $.settings.appearance.editor.scriptOperators.description)}
        checked={editorScriptOperators}
        onChange={setEditorScriptOperators}
      />
      <MathTypingSettings />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.autoCloseEnvironments.label)}
        description={t(($) => $.settings.appearance.editor.autoCloseEnvironments.description)}
        checked={editorAutoCloseEnvironments}
        onChange={setEditorAutoCloseEnvironments}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.ghostCompletion.label)}
        description={t(($) => $.settings.appearance.editor.ghostCompletion.description)}
        checked={editorGhostCompletion}
        onChange={setEditorGhostCompletion}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.stickyScroll.label)}
        description={t(($) => $.settings.appearance.editor.stickyScroll.description)}
        checked={editorStickyScroll}
        onChange={setEditorStickyScroll}
      />
      <EditorAidSettings />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.mathPreview.label)}
        description={t(($) => $.settings.appearance.editor.mathPreview.description)}
        checked={editorMathPreview}
        onChange={setEditorMathPreview}
      />
      <SettingsRow
        testId="settings-row-editor-mode-switch"
        label={t(($) => $.settings.appearance.editor.modeSwitch.label)}
        description={t(($) => $.settings.appearance.editor.modeSwitch.description)}
        control={
          <SegmentedControl<EditorModeSwitchStyle>
            value={editorModeSwitchStyle}
            onValueChange={setEditorModeSwitchStyle}
            ariaLabel={t(($) => $.settings.appearance.editor.modeSwitch.label)}
            options={EDITOR_MODE_SWITCH_STYLES.map((style) => ({
              value: style,
              label: t(($) => $.settings.appearance.editor.modeSwitch.options[style]),
              testId: `settings-editor-mode-switch-${style}`,
            }))}
          />
        }
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.keepVisualMode.label)}
        description={t(($) => $.settings.appearance.editor.keepVisualMode.description)}
        checked={editorKeepVisualMode}
        onChange={setEditorKeepVisualMode}
      />
      <SettingsRow
        testId="settings-row-file-move-references"
        label={t(($) => $.settings.appearance.editor.fileMove.label)}
        description={t(($) => $.settings.appearance.editor.fileMove.description)}
        control={
          <Select
            value={fileMoveReferences}
            onValueChange={(value) => setFileMoveReferences(value as FileMoveReferences)}
          >
            <SelectTrigger className="w-[168px]" data-testid="settings-file-move-references-trigger">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FILE_MOVE_REFERENCE_OPTIONS.map((option) => (
                <SelectItem key={option} value={option}>
                  {t(($) => $.settings.appearance.editor.fileMove.options[option])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <LatexFormatterSettings />
      <TypstEditorSettings />
    </div>
  );
}

function EditorAidSettings() {
  const { t } = useTranslation(["settings"]);
  const blockRail = useSettingsStore((state) => state.editorBlockRail);
  const setBlockRail = useSettingsStore((state) => state.setEditorBlockRail);
  const changeMarks = useSettingsStore((state) => state.editorChangeMarks);
  const setChangeMarks = useSettingsStore((state) => state.setEditorChangeMarks);
  const indentGuides = useSettingsStore((state) => state.editorIndentGuides);
  const setIndentGuides = useSettingsStore((state) => state.setEditorIndentGuides);
  const bracketColors = useSettingsStore((state) => state.editorBracketColors);
  const setBracketColors = useSettingsStore((state) => state.setEditorBracketColors);
  const minimap = useSettingsStore((state) => state.editorMinimap);
  const setMinimap = useSettingsStore((state) => state.setEditorMinimap);
  const railLabel = t(($) => $.settings.appearance.editor.blockRail.label);
  return (
    <>
      <SettingsRow
        testId="settings-row-editor-block-rail"
        label={railLabel}
        description={t(($) => $.settings.appearance.editor.blockRail.description)}
        control={
          <Select value={blockRail} onValueChange={(value) => setBlockRail(value as EditorBlockRail)}>
            <SelectTrigger className="w-[220px]" aria-label={railLabel} data-testid="settings-editor-block-rail-trigger">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EDITOR_BLOCK_RAILS.map((option) => (
                <SelectItem key={option} value={option}>
                  {t(($) => $.settings.appearance.editor.blockRail.options[option])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <SettingsToggleRow
        testId="settings-row-editor-change-marks"
        label={t(($) => $.settings.appearance.editor.changeMarks.label)}
        description={t(($) => $.settings.appearance.editor.changeMarks.description)}
        checked={changeMarks}
        onChange={setChangeMarks}
      />
      <SettingsToggleRow
        testId="settings-row-editor-indent-guides"
        label={t(($) => $.settings.appearance.editor.indentGuides.label)}
        description={t(($) => $.settings.appearance.editor.indentGuides.description)}
        checked={indentGuides}
        onChange={setIndentGuides}
      />
      <SettingsToggleRow
        testId="settings-row-editor-bracket-colors"
        label={t(($) => $.settings.appearance.editor.bracketColors.label)}
        description={t(($) => $.settings.appearance.editor.bracketColors.description)}
        checked={bracketColors}
        onChange={setBracketColors}
      />
      <SettingsToggleRow
        testId="settings-row-editor-minimap"
        label={t(($) => $.settings.appearance.editor.minimap.label)}
        description={t(($) => $.settings.appearance.editor.minimap.description)}
        checked={minimap}
        onChange={setMinimap}
      />
    </>
  );
}

function MathTypingSettings() {
  const { t } = useTranslation(["settings"]);
  const tabOut = useSettingsStore((state) => state.editorMathTabOut);
  const setTabOut = useSettingsStore((state) => state.setEditorMathTabOut);
  const cells = useSettingsStore((state) => state.editorMathCells);
  const setCells = useSettingsStore((state) => state.setEditorMathCells);
  const grow = useSettingsStore((state) => state.editorGrowBrackets);
  const setGrow = useSettingsStore((state) => state.setEditorGrowBrackets);
  return (
    <>
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.mathTabOut.label)}
        description={t(($) => $.settings.appearance.editor.mathTabOut.description)}
        checked={tabOut}
        onChange={setTabOut}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.mathCells.label)}
        description={t(($) => $.settings.appearance.editor.mathCells.description)}
        checked={cells}
        onChange={setCells}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.editor.growBrackets.label)}
        description={t(($) => $.settings.appearance.editor.growBrackets.description)}
        checked={grow}
        onChange={setGrow}
      />
    </>
  );
}

function LatexFormatterSettings() {
  const { t } = useTranslation(["common", "settings"]);
  const formatOnSave = useSettingsStore((state) => state.latexFormatOnSave);
  const setFormatOnSave = useSettingsStore((state) => state.setLatexFormatOnSave);
  const align = useSettingsStore((state) => state.latexFormatterAlign);
  const setAlign = useSettingsStore((state) => state.setLatexFormatterAlign);
  const indent = useSettingsStore((state) => state.latexFormatterIndent);
  const setIndent = useSettingsStore((state) => state.setLatexFormatterIndent);
  const wrap = useSettingsStore((state) => state.latexFormatterWrap);
  const setWrap = useSettingsStore((state) => state.setLatexFormatterWrap);
  const lineWidth = useSettingsStore((state) => state.latexFormatterLineWidth);
  const setLineWidth = useSettingsStore((state) => state.setLatexFormatterLineWidth);

  return (
    <section className="space-y-3 pt-3" aria-labelledby="settings-editor-latex-heading">
      <SectionHeading id="settings-editor-latex-heading">
        {t(($) => $.settings.appearance.editor.latex.title)}
      </SectionHeading>
      <SettingsToggleRow
        testId="settings-row-latex-format-on-save"
        label={t(($) => $.settings.appearance.editor.latex.formatOnSave.label)}
        description={t(($) => $.settings.appearance.editor.latex.formatOnSave.description)}
        checked={formatOnSave}
        onChange={setFormatOnSave}
      />
      <SettingsToggleRow
        testId="settings-row-latex-align"
        label={t(($) => $.settings.appearance.editor.latex.align.label)}
        description={t(($) => $.settings.appearance.editor.latex.align.description)}
        checked={align}
        onChange={setAlign}
      />
      <SettingsRow
        testId="settings-row-latex-indent"
        label={t(($) => $.settings.appearance.editor.latex.indent.label)}
        description={t(($) => $.settings.appearance.editor.latex.indent.description)}
        control={
          <TickSlider
            label={t(($) => $.settings.appearance.editor.latex.indent.label)}
            testId="settings-latex-indent"
            min={LATEX_FORMATTER_INDENT_RANGE.min}
            max={LATEX_FORMATTER_INDENT_RANGE.max}
            step={LATEX_FORMATTER_INDENT_RANGE.step}
            labelEvery={1}
            value={indent}
            onValueChange={setIndent}
            format={String}
          />
        }
      />
      <SettingsToggleRow
        testId="settings-row-latex-wrap"
        label={t(($) => $.settings.appearance.editor.latex.wrap.label)}
        description={t(($) => $.settings.appearance.editor.latex.wrap.description)}
        checked={wrap}
        onChange={setWrap}
      />
      {wrap ? (
        <SettingsRow
          testId="settings-row-latex-line-width"
          label={t(($) => $.settings.appearance.editor.latex.lineWidth.label)}
          description={t(($) => $.settings.appearance.editor.latex.lineWidth.description)}
          control={
            <TickSlider
              label={t(($) => $.settings.appearance.editor.latex.lineWidth.label)}
              testId="settings-latex-line-width"
              min={LATEX_FORMATTER_LINE_WIDTH_RANGE.min}
              max={LATEX_FORMATTER_LINE_WIDTH_RANGE.max}
              step={LATEX_FORMATTER_LINE_WIDTH_RANGE.step}
              labelEvery={40}
              value={lineWidth}
              onValueChange={setLineWidth}
              format={String}
            />
          }
        />
      ) : null}
    </section>
  );
}

function TypstEditorSettings() {
  const { t } = useTranslation(["common", "settings"]);
  const formatOnSave = useSettingsStore((state) => state.typstFormatOnSave);
  const setFormatOnSave = useSettingsStore((state) => state.setTypstFormatOnSave);
  const lineWidth = useSettingsStore((state) => state.typstFormatterLineWidth);
  const setLineWidth = useSettingsStore((state) => state.setTypstFormatterLineWidth);
  const indent = useSettingsStore((state) => state.typstFormatterIndent);
  const setIndent = useSettingsStore((state) => state.setTypstFormatterIndent);
  const inlayHints = useSettingsStore((state) => state.typstInlayHints);
  const setInlayHints = useSettingsStore((state) => state.setTypstInlayHints);
  const lint = useSettingsStore((state) => state.typstLint);
  const setLint = useSettingsStore((state) => state.setTypstLint);

  return (
    <section className="space-y-3 pt-3" aria-labelledby="settings-editor-typst-heading">
      <SectionHeading id="settings-editor-typst-heading">
        {t(($) => $.settings.appearance.editor.typst.title)}
      </SectionHeading>
      <SettingsToggleRow
        testId="settings-row-typst-format-on-save"
        label={t(($) => $.settings.appearance.editor.typst.formatOnSave.label)}
        description={t(($) => $.settings.appearance.editor.typst.formatOnSave.description)}
        checked={formatOnSave}
        onChange={setFormatOnSave}
      />
      <SettingsRow
        testId="settings-row-typst-line-width"
        label={t(($) => $.settings.appearance.editor.typst.lineWidth.label)}
        description={t(($) => $.settings.appearance.editor.typst.lineWidth.description)}
        control={
          <TickSlider
            label={t(($) => $.settings.appearance.editor.typst.lineWidth.label)}
            testId="settings-typst-line-width"
            min={TYPST_FORMATTER_LINE_WIDTH_RANGE.min}
            max={TYPST_FORMATTER_LINE_WIDTH_RANGE.max}
            step={TYPST_FORMATTER_LINE_WIDTH_RANGE.step}
            labelEvery={40}
            value={lineWidth}
            onValueChange={setLineWidth}
            format={String}
          />
        }
      />
      <SettingsRow
        testId="settings-row-typst-indent"
        label={t(($) => $.settings.appearance.editor.typst.indent.label)}
        description={t(($) => $.settings.appearance.editor.typst.indent.description)}
        control={
          <TickSlider
            label={t(($) => $.settings.appearance.editor.typst.indent.label)}
            testId="settings-typst-indent"
            min={TYPST_FORMATTER_INDENT_RANGE.min}
            max={TYPST_FORMATTER_INDENT_RANGE.max}
            step={TYPST_FORMATTER_INDENT_RANGE.step}
            labelEvery={1}
            value={indent}
            onValueChange={setIndent}
            format={String}
          />
        }
      />
      <SettingsToggleRow
        testId="settings-row-typst-inlay-hints"
        label={t(($) => $.settings.appearance.editor.typst.inlayHints.label)}
        description={t(($) => $.settings.appearance.editor.typst.inlayHints.description)}
        checked={inlayHints}
        onChange={setInlayHints}
      />
      <SettingsToggleRow
        testId="settings-row-typst-lint"
        label={t(($) => $.settings.appearance.editor.typst.lint.label)}
        description={t(($) => $.settings.appearance.editor.typst.lint.description)}
        checked={lint}
        onChange={setLint}
      />
    </section>
  );
}

function TerminalAppearanceTab() {
  const { t } = useTranslation(["common", "settings"]);
  const terminalThemeLabel = (theme: (typeof TERMINAL_COLOR_THEMES)[keyof typeof TERMINAL_COLOR_THEMES]) => {
    if (theme.appearance === "system") return theme.name;
    if (theme.appearance === "light") {
      return t(($) => $.settings.appearance.terminal.colorTheme.optionLight, {
        name: theme.name,
      });
    }
    return t(($) => $.settings.appearance.terminal.colorTheme.optionDark, {
      name: theme.name,
    });
  };
  const terminalFontSize = useSettingsStore((state) => state.terminalFontSize);
  const setTerminalFontSize = useSettingsStore(
    (state) => state.setTerminalFontSize,
  );
  const terminalFontFamily = useSettingsStore(
    (state) => state.terminalFontFamily,
  );
  const setTerminalFontFamily = useSettingsStore(
    (state) => state.setTerminalFontFamily,
  );
  const terminalFontWeight = useSettingsStore(
    (state) => state.terminalFontWeight,
  );
  const setTerminalFontWeight = useSettingsStore(
    (state) => state.setTerminalFontWeight,
  );
  const terminalFontWeightBold = useSettingsStore(
    (state) => state.terminalFontWeightBold,
  );
  const setTerminalFontWeightBold = useSettingsStore(
    (state) => state.setTerminalFontWeightBold,
  );
  const terminalCursorStyle = useSettingsStore(
    (state) => state.terminalCursorStyle,
  );
  const setTerminalCursorStyle = useSettingsStore(
    (state) => state.setTerminalCursorStyle,
  );
  const terminalCursorBlink = useSettingsStore(
    (state) => state.terminalCursorBlink,
  );
  const setTerminalCursorBlink = useSettingsStore(
    (state) => state.setTerminalCursorBlink,
  );
  const terminalStartWithProject = useSettingsStore(
    (state) => state.terminalStartWithProject,
  );
  const setTerminalStartWithProject = useSettingsStore(
    (state) => state.setTerminalStartWithProject,
  );
  const terminalColorTheme = useSettingsStore(
    (state) => state.terminalColorTheme,
  );
  const followsAppTheme = terminalColorTheme === "system";
  const setTerminalColorTheme = useSettingsStore(
    (state) => state.setTerminalColorTheme,
  );
  const terminalBackground = useSettingsStore(
    (state) => state.terminalBackground,
  );
  const setTerminalBackground = useSettingsStore(
    (state) => state.setTerminalBackground,
  );
  const terminalForeground = useSettingsStore(
    (state) => state.terminalForeground,
  );
  const setTerminalForeground = useSettingsStore(
    (state) => state.setTerminalForeground,
  );
  const terminalCursorColor = useSettingsStore(
    (state) => state.terminalCursorColor,
  );
  const setTerminalCursorColor = useSettingsStore(
    (state) => state.setTerminalCursorColor,
  );

  return (
    <div className="space-y-3">
      <SettingsRow
        label={t(($) => $.settings.appearance.terminal.fontSize.label)}
        description={t(($) => $.settings.appearance.terminal.fontSize.description)}
        control={
          <TickSlider
            label={t(($) => $.settings.appearance.terminal.fontSize.label)}
            testId="settings-terminal-font-size"
            min={8}
            max={32}
            step={1}
            labelEvery={4}
            value={terminalFontSize}
            onValueChange={setTerminalFontSize}
            format={(size) => t(($) => $.settings.appearance.fontSizeOption, { size })}
          />
        }
      />

      <SettingsRow
        label={t(($) => $.settings.appearance.terminal.font.label)}
        description={t(($) => $.settings.appearance.terminal.font.description)}
        control={
          <Select value={terminalFontFamily} onValueChange={setTerminalFontFamily}>
            <SelectTrigger
              className="w-[168px]"
              aria-label={t(($) => $.settings.appearance.terminal.font.ariaLabel)}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TERMINAL_FONTS.map((font) => (
                <SelectItem key={font.name} value={font.value}>
                  {font.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <SettingsRow
        label={t(($) => $.settings.appearance.terminal.fontWeight.label)}
        description={t(($) => $.settings.appearance.terminal.fontWeight.description)}
        control={
          <Select
            value={String(terminalFontWeight)}
            onValueChange={(value) => setTerminalFontWeight(Number(value))}
          >
            <SelectTrigger
              className="w-[100px]"
              aria-label={t(($) => $.settings.appearance.terminal.fontWeight.label)}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[400, 500, 600, 700].map((weight) => (
                <SelectItem key={weight} value={String(weight)}>
                  {weight}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <SettingsRow
        label={t(($) => $.settings.appearance.terminal.fontWeightBold.label)}
        description={t(($) => $.settings.appearance.terminal.fontWeightBold.description)}
        control={
          <Select
            value={String(terminalFontWeightBold)}
            onValueChange={(value) => setTerminalFontWeightBold(Number(value))}
          >
            <SelectTrigger
              className="w-[100px]"
              aria-label={t(($) => $.settings.appearance.terminal.fontWeightBold.label)}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[600, 700, 800, 900].map((weight) => (
                <SelectItem key={weight} value={String(weight)}>
                  {weight}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <SettingsRow
        label={t(($) => $.settings.appearance.terminal.cursorStyle.label)}
        description={t(($) => $.settings.appearance.terminal.cursorStyle.description)}
        control={
          <Select
            value={terminalCursorStyle}
            onValueChange={(value) =>
              setTerminalCursorStyle(value as TerminalCursorStyle)
            }
          >
            <SelectTrigger
              className="w-[120px]"
              aria-label={t(($) => $.settings.appearance.terminal.cursorStyle.ariaLabel)}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="block">
                {t(($) => $.settings.appearance.terminal.cursorStyle.block)}
              </SelectItem>
              <SelectItem value="underline">
                {t(($) => $.settings.appearance.terminal.cursorStyle.underline)}
              </SelectItem>
              <SelectItem value="bar">
                {t(($) => $.settings.appearance.terminal.cursorStyle.bar)}
              </SelectItem>
            </SelectContent>
          </Select>
        }
      />

      <SettingsToggleRow
        label={t(($) => $.settings.appearance.terminal.cursorBlink.label)}
        description={t(($) => $.settings.appearance.terminal.cursorBlink.description)}
        checked={terminalCursorBlink}
        onChange={setTerminalCursorBlink}
      />

      <SettingsToggleRow
        label={t(($) => $.settings.appearance.terminal.startWithProject.label)}
        description={t(($) => $.settings.appearance.terminal.startWithProject.description)}
        checked={terminalStartWithProject}
        onChange={setTerminalStartWithProject}
      />

      <TerminalBehaviorRows />

      <SettingsRow
        label={t(($) => $.settings.appearance.terminal.colorTheme.label)}
        description={t(($) => $.settings.appearance.terminal.colorTheme.description)}
        control={
          <Select
            value={terminalColorTheme}
            onValueChange={(value) =>
              setTerminalColorTheme(value as TerminalColorThemeId)
            }
          >
            <SelectTrigger
              className="w-[180px]"
              aria-label={t(($) => $.settings.appearance.terminal.colorTheme.ariaLabel)}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.values(TERMINAL_COLOR_THEMES).map((theme) => (
                <SelectItem key={theme.id} value={theme.id}>
                  {terminalThemeLabel(theme)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <div className="rounded-lg border bg-card p-3">
        <div className="text-sm font-medium">
          {t(($) => $.settings.appearance.terminal.colors.label)}
        </div>
        <div className="mb-3 mt-1 text-xs text-muted-foreground">
          {followsAppTheme
            ? t(($) => $.settings.appearance.terminal.colors.followingAppTheme)
            : t(($) => $.settings.appearance.terminal.colors.description)}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            {
              id: "background",
              label: t(($) => $.settings.appearance.terminal.colors.background),
              ariaLabel: t(($) => $.settings.appearance.terminal.colors.backgroundAriaLabel),
              value: terminalBackground,
              onChange: setTerminalBackground,
            },
            {
              id: "foreground",
              label: t(($) => $.settings.appearance.terminal.colors.foreground),
              ariaLabel: t(($) => $.settings.appearance.terminal.colors.foregroundAriaLabel),
              value: terminalForeground,
              onChange: setTerminalForeground,
            },
            {
              id: "cursor",
              label: t(($) => $.settings.appearance.terminal.colors.cursor),
              ariaLabel: t(($) => $.settings.appearance.terminal.colors.cursorAriaLabel),
              value: terminalCursorColor,
              onChange: setTerminalCursorColor,
            },
          ].map((field) => (
            <div key={field.id} className="flex items-center gap-2 text-xs">
              <DisabledHint
                disabled={followsAppTheme}
                hint={t(($) => $.settings.appearance.terminal.colors.followingAppTheme)}
              >
                <ColorPicker
                  ariaLabel={field.ariaLabel}
                  disabled={followsAppTheme}
                  value={field.value}
                  onChange={field.onChange}
                />
              </DisabledHint>
              <span>{field.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PdfDarkColorsRow() {
  const { t } = useTranslation(["common", "settings"]);
  const editor = useThemeTokenEditor();
  return (
    <SettingsRow
      testId="settings-row-pdf-dark-colors"
      label={t(($) => $.settings.appearance.preview.darkColors.label)}
      description={t(($) => $.settings.appearance.preview.darkColors.description)}
      details={
        <div className="mt-2 space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <ThemeTokenField editor={editor} mode={editor.theme} token="pdf-dark-page" />
            <ThemeTokenField editor={editor} mode={editor.theme} token="pdf-dark-text" />
          </div>
          {editor.message ? <output className="block text-xs text-muted-foreground">{editor.message}</output> : null}
        </div>
      }
    />
  );
}

function PreviewOpensOnRow() {
  const { t } = useTranslation(["settings"]);
  const live = useSettingsStore((state) => state.livePages);
  const opensOn = useSettingsStore((state) => state.previewOpensOn);
  const setOpensOn = useSettingsStore((state) => state.setPreviewOpensOn);
  if (!live) return null;
  return (
    <SettingsRow
      testId="settings-row-preview-opens-on"
      label={t(($) => $.settings.appearance.preview.opensOn.label)}
      description={t(($) => $.settings.appearance.preview.opensOn.description)}
      control={
        <Select value={opensOn} onValueChange={(value) => setOpensOn(value as PreviewOpensOn)}>
          <SelectTrigger className="w-[180px]" aria-label={t(($) => $.settings.appearance.preview.opensOn.label)}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PREVIEW_OPENS_ON.map((tab) => (
              <SelectItem key={tab} value={tab}>
                {t(($) => $.settings.appearance.preview.opensOn.tabs[tab])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  );
}

function PdfPreviewTab() {
  const { t } = useTranslation(["common", "settings"]);
  const pdfDarkMode = useSettingsStore((state) => state.pdfDarkMode);
  const setPdfDarkMode = useSettingsStore((state) => state.setPdfDarkMode);
  const hoverPreview = useSettingsStore((state) => state.hoverPreview);
  const setHoverPreview = useSettingsStore((state) => state.setHoverPreview);
  const htmlDarkMode = useSettingsStore((state) => state.htmlDarkMode);
  const setHtmlDarkMode = useSettingsStore((state) => state.setHtmlDarkMode);
  const pdfReview = useSettingsStore((state) => state.pdfReview);
  const setPdfReview = useSettingsStore((state) => state.setPdfReview);
  const scrollSync = useSettingsStore((state) => state.scrollSync);
  const setScrollSync = useSettingsStore((state) => state.setScrollSync);
  const pdfBookSpreads = useSettingsStore((state) => state.pdfBookSpreads);
  const setPdfBookSpreads = useSettingsStore((state) => state.setPdfBookSpreads);
  return (
    <div className="space-y-3">
      <PreviewOpensOnRow />
      <SettingsRow
        testId="settings-row-pdf-dark-mode"
        label={t(($) => $.settings.appearance.preview.darkMode.label)}
        description={t(($) => $.settings.appearance.preview.darkMode.description)}
        control={
          <Select value={pdfDarkMode} onValueChange={(value) => setPdfDarkMode(value as PdfDarkMode)}>
            <SelectTrigger
              className="w-[180px]"
              aria-label={t(($) => $.settings.appearance.preview.darkMode.label)}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PDF_DARK_MODES.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {t(($) => $.settings.appearance.preview.darkMode.modes[mode])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <PdfDarkColorsRow />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.preview.hoverPreview.label)}
        description={t(($) => $.settings.appearance.preview.hoverPreview.description)}
        checked={hoverPreview}
        onChange={setHoverPreview}
      />
      <SettingsToggleRow
        label={t(($) => $.settings.appearance.preview.scrollSync.label)}
        description={t(($) => $.settings.appearance.preview.scrollSync.description)}
        checked={scrollSync}
        onChange={setScrollSync}
      />
      <SettingsToggleRow
        testId="settings-pdf-review"
        label={t(($) => $.settings.appearance.preview.review.label)}
        description={t(($) => $.settings.appearance.preview.review.description)}
        checked={pdfReview}
        onChange={setPdfReview}
      />
      <SettingsToggleRow
        testId="settings-pdf-book-spreads"
        label={t(($) => $.settings.appearance.preview.bookSpreads.label)}
        description={t(($) => $.settings.appearance.preview.bookSpreads.description)}
        checked={pdfBookSpreads}
        onChange={setPdfBookSpreads}
      />
      <PdfSyncSettings />
      <SettingsGroup title={t(($) => $.settings.appearance.preview.html.title)}>
        <SettingsRow
          testId="settings-row-html-dark-mode"
          label={t(($) => $.settings.appearance.preview.html.darkMode.label)}
          description={t(($) => $.settings.appearance.preview.html.darkMode.description)}
          control={
            <Select value={htmlDarkMode} onValueChange={(value) => setHtmlDarkMode(value as PdfDarkMode)}>
              <SelectTrigger
                className="w-[180px]"
                aria-label={t(($) => $.settings.appearance.preview.html.darkMode.label)}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PDF_DARK_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {t(($) => $.settings.appearance.preview.darkMode.modes[mode])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      </SettingsGroup>
    </div>
  );
}

function FileManagementTab() {
  const { t } = useTranslation(["common", "settings"]);
  const homeProjectLayout = useSettingsStore((state) => state.homeProjectLayout);
  const setHomeProjectLayout = useSettingsStore(
    (state) => state.setHomeProjectLayout,
  );
  const defaultView = useSettingsStore((state) => state.defaultView);
  const setDefaultView = useSettingsStore((state) => state.setDefaultView);
  const openInTree = useSettingsStore((state) => state.openInTree);
  const setOpenInTree = useSettingsStore((state) => state.setOpenInTree);
  const fileMarkers = useSettingsStore((state) => state.fileMarkers);
  const setFileMarkers = useSettingsStore((state) => state.setFileMarkers);
  const hiddenFilePatterns = useSettingsStore((state) => state.hiddenFilePatterns);
  const addHiddenFilePattern = useSettingsStore(
    (state) => state.addHiddenFilePattern,
  );
  const removeHiddenFilePattern = useSettingsStore(
    (state) => state.removeHiddenFilePattern,
  );
  const [pattern, setPattern] = useState("");
  const [hiddenFilesOpen, setHiddenFilesOpen] = useState(false);

  const submitPattern = (event: FormEvent) => {
    event.preventDefault();
    const nextPattern = pattern.trim();
    if (!nextPattern) return;
    addHiddenFilePattern(nextPattern);
    setPattern("");
  };

  return (
    <div className="space-y-3">
      <SettingsRow
        testId="settings-row-default-home-view"
        label={t(($) => $.settings.appearance.files.homeView.label)}
        description={t(($) => $.settings.appearance.files.homeView.description)}
        control={
          <LayoutToggle
            value={homeProjectLayout}
            onChange={setHomeProjectLayout}
            groupLabel={t(($) => $.settings.appearance.files.homeView.label)}
            tone="primary"
            className="bg-muted"
          />
        }
      />

      <SettingsRow
        testId="settings-row-open-projects-in"
        label={t(($) => $.settings.appearance.files.openIn.label)}
        description={t(($) => $.settings.appearance.files.openIn.description)}
        control={
          <Select
            value={defaultView}
            onValueChange={(value) => setDefaultView(value as typeof defaultView)}
          >
            <SelectTrigger className="w-[200px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LAYOUT_OPTIONS.map((option) => (
                <SelectItem key={option.preset} value={option.preset}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <SettingsToggleRow
        label={t(($) => $.settings.appearance.files.showTree.label)}
        description={t(($) => $.settings.appearance.files.showTree.description)}
        checked={openInTree}
        onChange={setOpenInTree}
      />

      <SettingsRow
        testId="settings-row-file-markers"
        label={t(($) => $.settings.appearance.files.markers.label)}
        description={t(($) => $.settings.appearance.files.markers.description)}
        control={
          <Select value={fileMarkers} onValueChange={(value) => setFileMarkers(value as typeof fileMarkers)}>
            <SelectTrigger className="w-[140px]" aria-label={t(($) => $.settings.appearance.files.markers.label)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="icons">{t(($) => $.settings.appearance.files.markers.icons)}</SelectItem>
              <SelectItem value="badges">{t(($) => $.settings.appearance.files.markers.badges)}</SelectItem>
            </SelectContent>
          </Select>
        }
      />

      <ZenModeSettings />

      <section className="overflow-hidden rounded-lg border bg-card" aria-labelledby="hidden-files-heading">
        <button
          type="button"
          aria-expanded={hiddenFilesOpen}
          aria-controls={hiddenFilesOpen ? "hidden-files-panel" : undefined}
          data-testid="hidden-files-toggle"
          onClick={() => setHiddenFilesOpen((open) => !open)}
          className="flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-accent/40 focus-visible:bg-focus focus-visible:text-focus-foreground"
        >
          <span className="min-w-0 flex-1">
            <span id="hidden-files-heading" className="block text-sm font-medium">
              {t(($) => $.settings.appearance.files.hidden.title)}
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {t(($) => $.settings.appearance.files.hidden.description)}
            </span>
          </span>
          <ChevronRight
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground motion-safe:transition-transform",
              hiddenFilesOpen && "rotate-90",
            )}
          />
        </button>

        <Collapse open={hiddenFilesOpen} id="hidden-files-panel" className="border-t p-4">
        <form onSubmit={submitPattern} className="flex gap-2">
          <Input
            {...LITERAL_INPUT}
            value={pattern}
            onChange={(event) => setPattern(event.target.value)}
            placeholder={t(($) => $.settings.appearance.files.hidden.placeholder)}
            aria-label={t(($) => $.settings.appearance.files.hidden.inputAriaLabel)}
          />
          <Button
            type="submit"
            variant="secondary"
            size="icon"
            aria-label={t(($) => $.settings.appearance.files.hidden.addAriaLabel)}
            disabled={!pattern.trim()}
            className="shrink-0 text-muted-foreground"
          >
            <Plus className="size-4" aria-hidden />
          </Button>
        </form>

        <div className="mt-4 divide-y" data-testid="hidden-file-pattern-list">
          {hiddenFilePatterns.map((hiddenPattern) => (
            <div
              key={hiddenPattern}
              className="flex min-h-9 items-center justify-between gap-3 py-2 text-sm"
            >
              <code className="break-all text-xs text-muted-foreground">
                {hiddenPattern}
              </code>
              <Button
                danger
                type="button"
                variant="ghostPrimary"
                size="xs"
                onClick={() => removeHiddenFilePattern(hiddenPattern)}
                className="shrink-0"
                aria-label={t(
                  ($) => $.settings.appearance.files.hidden.removeAriaLabel,
                  { pattern: hiddenPattern },
                )}
              >
                {t(($) => $.common.actions.remove)}
              </Button>
            </div>
          ))}
        </div>
        </Collapse>
      </section>
    </div>
  );
}

const APPEARANCE_TAB_IDS: readonly AppearanceTabId[] = APPEARANCE_TABS.map((tab) => tab.id);

function isAppearanceTab(value: unknown, notesEnabled: boolean): value is AppearanceTabId {
  return APPEARANCE_TAB_IDS.includes(value as AppearanceTabId) && (value !== "notes" || notesEnabled);
}

export function AppearanceSection() {
  const { t } = useTranslation(["common", "settings"]);
  const requestedTab = useSettingsStore((state) => state.settingsInitialAppearanceTab);
  const setRequestedTab = useSettingsStore((state) => state.setSettingsInitialAppearanceTab);
  const notesEnabled = useSettingsStore((state) => state.notes);
  const [chosenTab, setChosenTab] = useSettingsTab<AppearanceTabId>(
    "appearance",
    () => (isAppearanceTab(requestedTab, notesEnabled) ? requestedTab : "app"),
    APPEARANCE_TAB_IDS,
  );
  const activeTab = chosenTab === "notes" && !notesEnabled ? "app" : chosenTab;
  const tabs = APPEARANCE_TABS.filter((tab) => tab.id !== "notes" || notesEnabled);
  useEffect(() => {
    if (!isAppearanceTab(requestedTab, notesEnabled)) return;
    setChosenTab(requestedTab);
    setRequestedTab(null);
  }, [notesEnabled, requestedTab, setRequestedTab, setChosenTab]);
  const resetAppearancePreferences = useSettingsStore(
    (state) => state.resetAppearancePreferences,
  );
  const appearanceChanged = useSettingsStore((state) =>
    sectionDiffersFromDefaults("appearance", state),
  );
  const { preference, setPreference } = useTheme();
  const themeCustomized = useThemeCustomized();
  return (
    <div className="space-y-4">
      <Tabs
        value={activeTab}
        onValueChange={setChosenTab}
        className="space-y-4"
      >
        <TabsList scrollable data-testid="appearance-tab-strip">
          {tabs.map((tab) => (
            <TabsTrigger
              key={tab.id}
              value={tab.id}
              data-testid={`appearance-tab-${tab.id}`}
            >
              {tab.label()}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="app">
          <AppAppearanceTab />
        </TabsContent>
        <TabsContent value="folders">
          <FolderAppearanceTab />
        </TabsContent>
        <TabsContent value="editor">
          <EditorAppearanceTab />
        </TabsContent>
        <TabsContent value="visual">
          <VisualAppearanceTab />
        </TabsContent>
        <TabsContent value="terminal">
          <TerminalAppearanceTab />
        </TabsContent>
        <TabsContent value="pdf">
          <PdfPreviewTab />
        </TabsContent>
        <TabsContent value="files">
          <FileManagementTab />
        </TabsContent>
        {notesEnabled ? (
          <TabsContent value="notes">
            <Suspense
              fallback={
                <LoadingState
                  size="compact"
                  label={t(($) => $.common.state.loading)}
                  testId="settings-appearance-notes-loading"
                  className="h-40 justify-center"
                />
              }
            >
              <NotesAppearanceTab />
            </Suspense>
          </TabsContent>
        ) : null}
      </Tabs>
      <ResetToDefaults
        sectionName={t(($) => $.settings.appearance.sectionName)}
        onReset={() => {
          resetAppearancePreferences();
          resetThemeCustomization();
          applyTheme(currentTheme());
          setPreference("system");
        }}
        changed={appearanceChanged || preference !== "system" || themeCustomized}
      />
    </div>
  );
}
