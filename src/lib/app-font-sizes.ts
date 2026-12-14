export const APP_FONT_SIZE_RANGE = { min: 13, max: 20, step: 0.5 } as const;

export function appFontSizeOf(value: unknown, fallback = 16): number {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0) return fallback;
  const { min, max, step } = APP_FONT_SIZE_RANGE;
  return Math.round(Math.min(max, Math.max(min, size)) / step) * step;
}
