import type { SnippetLanguage, SnippetLibrary, SnippetRecord } from "@oleafly/snippets";
// This file loads at every start. The rest of the package loads with its first use.
import { snippetForKeys, snippetsByKeys } from "@oleafly/snippets/keys";
import { getEditorView } from "@/components/editor/cm/controller";
import { getWysiwygEditor, isWysiwygActive } from "@/components/editor/wysiwyg/controller";
import { bindingOf } from "@/features/actions/key-bindings";
import { logError } from "@/lib/log";
import { projectCovered } from "@/lib/project-covered";
import { useFilesStore } from "@/store/files";
import { matchesShortcut, type ShortcutBinding } from "@/store/shortcuts";
import { useTourStore } from "@/store/tours";
import { keysKeptBy } from "./key-bindings";
import { snippetDialectForPath, snippetLanguageForPath } from "./language";
import { useSnippetStore } from "./store";

interface Bound {
  binding: ShortcutBinding;
  records: readonly SnippetRecord[];
}

type Inserter = typeof import("./insert-at-cursor");

let bound: { library: SnippetLibrary | null; keys: readonly Bound[] } = { library: null, keys: [] };
let inserter: Inserter | null = null;

function boundKeys(): readonly Bound[] {
  const { library } = useSnippetStore.getState();
  if (bound.library !== library) {
    const keys = [...snippetsByKeys(library)].flatMap(([text, records]): Bound[] => {
      const binding = bindingOf(text);
      return binding ? [{ binding, records }] : [];
    });
    bound = { library, keys };
    if (keys.length > 0) prepare().catch((error: unknown) => void logError("load the snippets' shortcuts", error));
  }
  return bound.keys;
}

function prepare(): Promise<Inserter> {
  return import("./insert-at-cursor").then((loaded) => {
    inserter = loaded;
    return loaded;
  });
}

/** Snippets go where text is written: into the document, not into a field or a search bar around it. */
function writesInEditor(event: KeyboardEvent): boolean {
  const target = event.target;
  if (!(target instanceof Node)) return false;
  if (isWysiwygActive()) {
    const visual = getWysiwygEditor();
    return visual?.isEditable === true && visual.view.dom.contains(target);
  }
  const view = getEditorView();
  return view !== null && !view.state.readOnly && view.contentDOM.contains(target);
}

/** Picks between the snippets that share a shortcut, by the text at the cursor. */
type Choice = (fits: (record: SnippetRecord, language: SnippetLanguage) => boolean) => SnippetRecord;

/** What these keys can mean in the open file. Keys that the app or an action has stay with them. */
export function snippetsForKey(event: KeyboardEvent): Choice | null {
  const matching = boundKeys().filter(({ binding }) => matchesShortcut(event, binding));
  if (matching.length === 0 || keysKeptBy(matching[0].binding) !== null) return null;
  const path = useFilesStore.getState().activePath;
  const language = snippetLanguageForPath(path);
  if (!language) return null;
  const records = matching.flatMap((entry) => entry.records);
  const dialect = snippetDialectForPath(path);
  const first = snippetForKeys(records, language, dialect, () => true);
  return first && ((fits) => snippetForKeys(records, language, dialect, (record) => fits(record, language)) ?? first);
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing) return;
  if (!event.ctrlKey && !event.metaKey && !event.altKey && !/^F\d/u.test(event.key)) return;
  if (boundKeys().length === 0 || !writesInEditor(event) || useTourStore.getState().activeTourId || projectCovered()) return;
  const choose = snippetsForKey(event);
  if (!choose) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  const insert = (loaded: Inserter) => loaded.insertSnippetAtCursor(choose(loaded.fitsAtCursor).id, "key");
  if (inserter) insert(inserter);
  else prepare().then(insert).catch((error: unknown) => void logError("insert a snippet from its keys", error));
}

/** Listens before the editor does, so a key you gave a snippet does what you chose. */
export function listenForSnippetKeys(): () => void {
  window.addEventListener("keydown", onKeyDown, true);
  // The first press must not wait for code to load, so it loads with the first shortcut.
  const stopWatching = useSnippetStore.subscribe(() => boundKeys());
  boundKeys();
  return () => {
    window.removeEventListener("keydown", onKeyDown, true);
    stopWatching();
  };
}
