import { setPdfLogger } from "@oleafly/preview/controller";
import { logError } from "@/lib/log";

setPdfLogger((scope, message) => void logError(scope, message));

export {
  gotoRect,
  gotoPdfPage,
  pageClickToBp,
  pdfPageText,
  pdfPageBox,
  pdfClientRect,
  pdfPointAt,
  pdfScroller,
  renderPdfClip,
  scrollWithinPane,
  type PaneInsets,
  type PdfTextRun,
} from "@oleafly/preview/controller";
