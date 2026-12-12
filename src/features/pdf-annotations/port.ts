import type { PdfTextSelectionInfo, SynctexRect } from "@oleafly/preview";
import type { AiReviewDone, AiReviewStart, AiReviewStatus } from "@/features/pdf-review/ai-review-run";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import type { PdfAnnotation, PdfAnnotationQuote, PdfAnnotationSource } from "@/lib/tauri";
import type { EditMode, EditOutcome } from "./apply";
import type { CompiledText } from "./place";

type Checkpoint = CompileSuccessCheckpoint | null;

export type LocateRequest = { quote: PdfAnnotationQuote; checkpoint: Checkpoint } & (
  | Pick<PdfTextSelectionInfo, "start" | "end">
  | { region: SynctexRect }
);

export type CommentSelection = Pick<PdfTextSelectionInfo, "page" | "text" | "before" | "after" | "start" | "end">;

export type CommentOutcome = "opened" | "noSource" | "closed";

export type SendOutcome = "sent" | "noProvider";

export type SectionHeadings = (path: string, line: number) => string | null;

export interface AnnotationPort {
  useAiReview: (projectId: string) => AiReviewStatus | null;
  useAiReviewDone: (projectId: string) => AiReviewDone | null;
  usePlacesHere: (projectId: string) => boolean;
  projectName: () => string;
  locate: (projectId: string, request: LocateRequest) => Promise<PdfAnnotationSource | null>;
  compiledText: (projectId: string, path: string, checkpoint: Checkpoint) => Promise<CompiledText | null>;
  typesetLines: (
    projectId: string,
    path: string,
    startLine: number,
    endLine: number,
    checkpoint: Checkpoint,
  ) => Promise<SynctexRect[] | null>;
  commentOn: (projectId: string, selection: CommentSelection, checkpoint: Checkpoint) => Promise<CommentOutcome>;
  send: (projectId: string, annotations: readonly PdfAnnotation[]) => Promise<SendOutcome>;
  edit: (projectId: string, annotation: PdfAnnotation, mode: EditMode) => Promise<EditOutcome>;
  sectionHeadings: () => Promise<SectionHeadings | null>;
  startAiReview: (projectId: string) => Promise<AiReviewStart>;
  stopAiReview: (projectId: string) => void;
}
