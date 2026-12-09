import { useCallback, useEffect, useRef } from "react";
import type { PdfLoadState } from "@/components/pdf/PdfViewer";
import { sameCompileOutput } from "@/lib/compile-checkpoint";
import { logError } from "@/lib/log";
import { FORWARD_HOLD_MS, type PreviewForwardJump } from "@/lib/preview-forward";
import type { SurfaceDocument } from "./PdfDocumentSurface";

export function useForwardJumps(
  document: SurfaceDocument | null,
  loadState: PdfLoadState,
): (jump: PreviewForwardJump) => void {
  const pending = useRef<{ jump: PreviewForwardJump; until: number } | null>(null);
  const shown = useRef({ document, loadState });
  shown.current = { document, loadState };
  const draw = useCallback(() => {
    const held = pending.current;
    if (!held) return;
    if (Date.now() > held.until) {
      pending.current = null;
      return;
    }
    const { document: current, loadState: loaded } = shown.current;
    if (!current?.checkpoint || !sameCompileOutput(current.checkpoint, held.jump.checkpoint)) return;
    if (loaded.status !== "ready" || loaded.documentIdentity !== current.identity) return;
    pending.current = null;
    const { hit, spot, typst } = held.jump;
    void import("@/features/synctex-forward")
      .then(({ showForwardTarget }) => showForwardTarget({ hit, spot, typst }))
      .catch((error: unknown) => logError("synctex forward", error));
  }, []);
  useEffect(() => {
    void document;
    void loadState;
    draw();
  }, [document, loadState, draw]);
  useEffect(
    () => () => {
      pending.current = null;
    },
    [],
  );
  return useCallback(
    (jump: PreviewForwardJump) => {
      pending.current = { jump, until: Date.now() + FORWARD_HOLD_MS };
      draw();
    },
    [draw],
  );
}
