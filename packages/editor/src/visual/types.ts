import type { TypstFormsPort } from "../typst-forms";

export interface VisualImage {
  url: string;
  kind: "raster" | "svg" | "pdf";
}

export type VisualPicture = { url: string } | { error: string };

export interface VisualRange {
  from: number;
  to: number;
}

export type VisualReferenceKind = "label" | "citation";

export interface VisualPorts {
  resolveImage(path: string): Promise<VisualImage | null>;
  openFigureEditor?(range: VisualRange): void;
  renderPicture?(source: string, preamble: string): Promise<VisualPicture>;
  referenceKind?(key: string): VisualReferenceKind | null;
  typstForms?: TypstFormsPort;
}
