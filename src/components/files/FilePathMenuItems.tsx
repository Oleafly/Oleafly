import { ClipboardCopy, FolderOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { ToolbarMenuKeys } from "@/components/ui/toolbar-overflow";
import {
  FILE_PATH_ACTIONS,
  FILE_PATH_SHORTCUTS,
  filePathActionLabel,
} from "@/components/files/file-path-actions";
import { shortcutLabel, useShortcutStore } from "@/store/shortcuts";

export function FilePathMenuItems({ path, icons = false }: Readonly<{ path: string; icons?: boolean }>) {
  useTranslation(["workspace"]);
  const bindings = useShortcutStore((s) => s.bindings);
  const shown = path ? FILE_PATH_SHORTCUTS : FILE_PATH_SHORTCUTS.filter((id) => id !== "copyRelativePath");
  return (
    <>
      {shown.map((id) => {
        const Icon = id === "revealInFileManager" ? FolderOpen : ClipboardCopy;
        const keys = path ? shortcutLabel(bindings[id]) : undefined;
        return (
          <ContextMenuItem key={id} aria-keyshortcuts={keys} onClick={() => FILE_PATH_ACTIONS[id](path)}>
            {icons ? <Icon className="mr-2 size-4" /> : null}
            {filePathActionLabel(id)}
            {keys && <ToolbarMenuKeys keys={keys} hidden />}
          </ContextMenuItem>
        );
      })}
    </>
  );
}
