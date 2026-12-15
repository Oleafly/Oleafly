import { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CodeField } from "@/components/tools/CodeField";
import { ErrorState, LoadingState } from "@/components/ui/empty";
import { useEditorThemeId } from "@/hooks/use-editor-theme";
import { logError } from "@/lib/log";
import { readAppLog } from "@/lib/tauri";

const FULL_LOG_BYTES = 4 * 1024 * 1024;
const plainText = () => [];

export function LogWindow() {
  const { t } = useTranslation(["settings"]);
  const themeId = useEditorThemeId();
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    readAppLog(FULL_LOG_BYTES)
      .then((log) => {
        if (live) setText(log);
      })
      .catch((error: unknown) => {
        void logError("read the app log", error);
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const showEnd = useCallback((view: EditorView | null) => {
    view?.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.length, { y: "end" }) });
  }, []);

  if (failed) return <ErrorState message={t(($) => $.settings.logs.loadFailed)} className="h-screen" />;
  if (text === null) return <LoadingState label={t(($) => $.settings.logs.loading)} className="h-screen" />;
  return (
    <CodeField
      value={text}
      readOnly
      language={plainText}
      themeId={themeId}
      ariaLabel={t(($) => $.settings.logs.windowTitle)}
      testId="app-log-window"
      onView={showEnd}
      className="h-screen bg-background [&_.cm-editor]:h-full [&_.cm-scroller]:overflow-auto"
    />
  );
}
