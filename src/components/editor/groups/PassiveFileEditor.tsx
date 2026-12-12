import { CodeMirrorEditor, type EditorHost, type EditorStateCache } from "@oleafly/editor/CodeMirrorEditor";
import { useRef, useState } from "react";
import { isEditorMutationLocked } from "@/lib/editor-mutation-lease";
import { useFilesStore } from "@/store/files";
import { useFileMode } from "@/store/visual-mode";
import { editorAccessibility, editorAccessibleName } from "../cm/editor-a11y";
import { EDITOR_HOST } from "../CodeMirrorEditor";

const EXTENSIONS = [editorAccessibility];
const named = (path: string | null) => [editorAccessibleName(path)];

function usePathVersion(path: string): number {
  const content = useFilesStore((s) => s.files[path]?.content);
  const docVersion = useFilesStore((s) => s.docVersion);
  const seen = useRef({ content, docVersion, version: 0 });
  if (seen.current.content !== content || seen.current.docVersion !== docVersion) {
    seen.current = { content, docVersion, version: seen.current.version + 1 };
  }
  return seen.current.version;
}

function passiveHost(path: string): EditorHost {
  return {
    ...EDITOR_HOST,
    useActivePath: () => path,
    getActivePath: () => path,
    useDocVersion: () => usePathVersion(path),
    useVisualMode: () => useFileMode(path) === "visual",
    isEditLocked: () => isEditorMutationLocked(useFilesStore.getState().projectId),
    useEditLocked: undefined,
    saveActive: undefined,
    registerMutationOwner: undefined,
  };
}

export function PassiveFileEditor({ path, cache }: Readonly<{ path: string; cache: EditorStateCache }>) {
  const [host] = useState(() => passiveHost(path));
  return (
    <div data-passive-editor={path} className="relative min-h-0 flex-1">
      <CodeMirrorEditor passive cache={cache} host={host} extraExtensions={EXTENSIONS} extraExtensionsForPath={named} />
    </div>
  );
}
