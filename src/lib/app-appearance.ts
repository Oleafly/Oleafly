import { useEffect } from "react";
import { applyCommentColor } from "@/lib/comment-color";
import { applyAccentColor, currentTheme, subscribeTheme, type Theme } from "@/lib/theme";
import { applyThemeCustomization, readThemeCustomization } from "@/lib/theme-customization";
import { findThemePreset } from "@/lib/theme-presets";
import { useSettingsStore } from "@/store/settings";

export function useAppAppearance(): void {
  const accentColor = useSettingsStore((s) => s.accentColor);
  const appThemeLight = useSettingsStore((s) => s.appThemeLight);
  const appThemeDark = useSettingsStore((s) => s.appThemeDark);
  const commentColor = useSettingsStore((s) => s.commentColor);

  useEffect(() => {
    const apply = (theme: Theme) => {
      const preset = findThemePreset(theme, theme === "dark" ? appThemeDark : appThemeLight);
      applyThemeCustomization(theme, readThemeCustomization(), preset);
      applyAccentColor(theme, accentColor, preset);
    };
    apply(currentTheme());
    return subscribeTheme(apply);
  }, [accentColor, appThemeLight, appThemeDark]);

  useEffect(() => {
    applyCommentColor(commentColor);
  }, [commentColor]);
}

export function AppAppearance(): null {
  useAppAppearance();
  return null;
}
