import type { SnippetRecord } from "@oleafly/snippets";
import { WrapText } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { logError } from "@/lib/log";
import { useSettingsStore } from "@/store/settings";
import { snippetName } from "./records";
import { useSnippetStore } from "./store";

/** Enough for the ones in use. The others are a search away. */
const SHOWN = 14;

type Insert = typeof import("./insert-at-cursor").insertSnippetAtCursor;

/** Snippets for the selected text, in the editor's own menu. */
export function WrapSubmenu() {
  const { t } = useTranslation(["shell"]);
  const [found, setFound] = useState<{ wrappers: readonly SnippetRecord[]; insert: Insert } | null>(null);
  useEffect(() => {
    let current = true;
    Promise.all([import("./selection"), import("./insert-at-cursor")]).then(
      ([{ wrappersHere }, { insertSnippetAtCursor }]) => {
        const { records } = useSnippetStore.getState().library;
        if (current) setFound({ wrappers: wrappersHere(records).slice(0, SHOWN), insert: insertSnippetAtCursor });
      },
      (error: unknown) => void logError("load the snippets of the editor menu", error),
    );
    return () => {
      current = false;
    };
  }, []);
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger data-testid="context-wrap">
        <WrapText className="mr-2 size-4" /> {t(($) => $.shell.snippets.wrapWith)}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="max-h-[70vh] w-64 overflow-y-auto">
        {found?.wrappers.map((record) => (
          <ContextMenuItem
            key={`${record.collection}:${record.id}`}
            keys={record.keys}
            // The menu gives the editor its focus back first.
            onClick={() => setTimeout(() => found.insert(record.id))}
          >
            <span className="min-w-0 truncate">{snippetName(record)}</span>
          </ContextMenuItem>
        ))}
        {found?.wrappers.length ? <ContextMenuSeparator /> : null}
        <ContextMenuItem onClick={() => useSettingsStore.getState().setSearchOpen(true, "/snippets ")}>{t(($) => $.shell.actions.searchSnippets)}</ContextMenuItem>
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
