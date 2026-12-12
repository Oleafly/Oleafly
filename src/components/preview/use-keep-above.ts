import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { readString, writeString } from "@/lib/local-storage";
import { logError } from "@/lib/log";
import { isMac } from "@/lib/utils";
import type { PdfWindowToggle } from "./PdfToolbarControls";

export const KEEP_ABOVE_KEY = "oleafly.preview.keepAbove";

export function useKeepAbove(): PdfWindowToggle | null {
  const [enabled, setStored] = useState(() => readString(KEEP_ABOVE_KEY) !== "false");
  useEffect(() => {
    if (!isMac || !isTauri()) return;
    invoke("preview_keep_above", { keep: enabled }).catch((error: unknown) =>
      logError("keep the PDF window above its project window", error),
    );
  }, [enabled]);
  if (!isMac) return null;
  return {
    enabled,
    setEnabled: (next) => {
      writeString(KEEP_ABOVE_KEY, String(next));
      setStored(next);
    },
  };
}
