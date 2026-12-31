export const STOPPED_MARKER = "_Stopped._";
export const STEP_LIMIT_MARKER =
  "_Reached the step safety limit. You can continue by sending another message._";
export const TOKEN_LIMIT_MARKER =
  "_Reached the token limit for this turn. Send another message to continue._";
export const OUTPUT_LIMIT_MARKER =
  "_The reply reached the model's output limit. Send another message to continue._";

export const ERRORS_LEFT_MARKER =
  "_Some compile errors are left. Send another message to fix them next._";
export const REPEATED_MARKER =
  "_The model kept repeating the same step, so Oleafly stopped it. Send another message, or pick a larger model._";

const MARKERS = {
  stopped: STOPPED_MARKER,
  stepLimit: STEP_LIMIT_MARKER,
  tokenLimit: TOKEN_LIMIT_MARKER,
  outputLimit: OUTPUT_LIMIT_MARKER,
  errorsLeft: ERRORS_LEFT_MARKER,
  repeated: REPEATED_MARKER,
};

export type MarkerLabels = Readonly<Record<keyof typeof MARKERS, string>>;

const MARKER_LABELS = Object.entries(MARKERS) as [keyof typeof MARKERS, string][];

export function isMarker(text: string): boolean {
  return MARKER_LABELS.some(([, marker]) => marker === text);
}

export function appendMarker(content: string, marker: string): string {
  return (content ? `${content}\n\n` : "") + marker;
}

export function localizeMarkers(content: string, labels: MarkerLabels): string {
  if (!MARKER_LABELS.some(([, marker]) => content.includes(marker))) return content;
  return content
    .split("\n\n")
    .map((paragraph) => {
      const found = MARKER_LABELS.find(([, marker]) => paragraph.trim() === marker);
      return found ? `_${labels[found[0]]}_` : paragraph;
    })
    .join("\n\n");
}
