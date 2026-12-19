import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isManagedProjectPath, isReadOnlyLink } from "@/lib/project-paths";
import { useFilesStore } from "@/store/files";

export function useReadOnlyFileKind(path: string | null): "managed" | "linked" | null {
  const manifestHome = useFilesStore((s) => s.manifestHome);
  const linked = useFilesStore((s) => !!path && isReadOnlyLink(path, s.tree));
  if (!path) return null;
  if (isManagedProjectPath(path, manifestHome)) return "managed";
  return linked ? "linked" : null;
}

export function ReadOnlyFileNotice({ kind, path }: Readonly<{ kind: "managed" | "linked"; path: string }>) {
  const { t } = useTranslation(["editor"]);
  return (
    <output
      data-testid={kind === "managed" ? "managed-file-notice" : "linked-file-notice"}
      className="flex items-start gap-2 border-b px-4 py-2 text-sm text-muted-foreground"
    >
      <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>
        {kind === "managed"
          ? t(($) => $.editor.shell.managedFileReadOnly, { file: path })
          : t(($) => $.editor.shell.linkedFileReadOnly, { file: path })}
      </span>
    </output>
  );
}
