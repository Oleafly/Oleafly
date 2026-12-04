import { type MouseEvent, type ReactNode, Suspense } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { lazy } from "@/lib/preloadable";
import { getEditorView } from "./cm/controller";

export const EditorContextMenuItems = lazy(
  () => import("./EditorContextMenuItems").then((module) => ({ default: module.EditorContextMenuItems })),
  { warm: true },
);

function placeCursorAtContextPoint(event: MouseEvent<HTMLDivElement>) {
  const view = getEditorView();
  const position = view?.posAtCoords({
    x: event.clientX,
    y: event.clientY,
  });
  if (view && position != null) {
    const selection = view.state.selection.main;
    if (!selection.empty && position >= selection.from && position <= selection.to) return;
    view.dispatch({ selection: { anchor: position } });
  }
}

export function EditorContextMenu({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild onContextMenu={placeCursorAtContextPoint}>
        <div className="h-full">{children}</div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <Suspense fallback={null}>
          <EditorContextMenuItems />
        </Suspense>
      </ContextMenuContent>
    </ContextMenu>
  );
}
