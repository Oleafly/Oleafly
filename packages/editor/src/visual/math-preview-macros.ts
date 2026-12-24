import { StateEffect } from "@codemirror/state";

export const setMathPreviewMacros = StateEffect.define<Readonly<Record<string, string>>>();
