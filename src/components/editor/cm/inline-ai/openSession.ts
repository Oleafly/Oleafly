import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { type Session, useInlineEditStore } from "@/store/inlineEdit";

export function resolveTargetRange(
  state: EditorState,
): { from: number; to: number; original: string } {
  const selection = state.selection.main;
  const { from, to } = selection.empty ? state.doc.lineAt(selection.head) : selection;
  const text = state.doc.sliceString(from, to);
  const original = text.trim();
  const start = from + text.indexOf(original);
  return { from: start, to: start + original.length, original };
}

function sessionInFlight(): boolean {
  const session = useInlineEditStore.getState().session;
  return session !== null && session.phase !== "withdrawn";
}

export function openInlineEdit(view: EditorView): void {
  if (view.state.readOnly) return;
  if (sessionInFlight()) return;
  const { from, to, original } = resolveTargetRange(view.state);
  if (!original.trim()) return;
  view.dispatch({ selection: { anchor: to } });
  useInlineEditStore.getState().open({ from, to, original });
}

export interface InlineEditSettled {
  accepted: boolean;
  original: string;
  proposed: string;
}

function followSettled(view: EditorView, onSettled: (settled: InlineEditSettled) => void): void {
  let last: Session | null = useInlineEditStore.getState().session;
  let reviewed = view.state.doc;
  const unsubscribe = useInlineEditStore.subscribe(({ session }) => {
    const previous = last;
    last = session;
    if (session?.phase === "reviewing" && previous?.phase !== "reviewing") reviewed = view.state.doc;
    if (session && session.phase !== "prompting") return;
    if (session && previous?.phase !== "withdrawn") return;
    unsubscribe();
    const proposed = previous?.proposed ?? "";
    const accepted =
      session === null &&
      previous?.phase === "reviewing" &&
      view.state.doc !== reviewed &&
      view.state.sliceDoc(previous.from, previous.from + proposed.length) === proposed;
    onSettled({ accepted, original: previous?.original ?? "", proposed });
  });
}

export function openInlineEditWithInstruction(
  view: EditorView,
  instruction: string,
  onSettled?: (settled: InlineEditSettled) => void,
): boolean {
  if (view.state.readOnly) return false;
  const store = useInlineEditStore.getState();
  if (sessionInFlight()) return false;
  const { from, to, original } = resolveTargetRange(view.state);
  if (!original.trim()) return false;
  view.dispatch({ selection: { anchor: to } });
  store.open({ from, to, original, instruction, autoRun: true });
  if (onSettled) followSettled(view, onSettled);
  return true;
}

export function toggleInlineEdit(view: EditorView): void {
  if (useInlineEditStore.getState().session) {
    useInlineEditStore.getState().reset();
    return;
  }
  openInlineEdit(view);
}
