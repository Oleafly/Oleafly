import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { inLatexIgnoredRegion, mathContextAt } from "@oleafly/editor";
import { invoke } from "@tauri-apps/api/core";
import { i18n } from "@/i18n";
import { decodeAppError, describeError } from "@/lib/app-error";
import { sourceLanguageForPath } from "@/lib/document-engine";
import { logError } from "@/lib/log";
import { pickOpenPath } from "@/lib/native-file-dialog";
import { currentDictionaryLocale } from "@/lib/proofreading/effective-locale";
import { toast } from "@/lib/toast";

export interface Meaning {
  readonly kind: string | null;
  readonly words: readonly string[];
}

export interface Synonyms {
  readonly available: boolean;
  readonly meanings: readonly Meaning[];
}

export interface AskedWord {
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

const WORD = /^\p{L}[\p{L}\p{M}'’-]*(?: \p{L}[\p{L}\p{M}'’-]*){0,2}$/u;
const LETTER_BEFORE_COMMAND = /[\\@#]/u;

export function askedWord(state: EditorState, path: string | null): AskedWord | null {
  const { from, to, empty, head } = state.selection.main;
  const range = empty ? state.wordAt(head) : { from, to };
  if (!range || range.to - range.from < 2 || range.to - range.from > 60) return null;
  const text = state.sliceDoc(range.from, range.to);
  if (!WORD.test(text)) return null;
  const language = sourceLanguageForPath(path);
  const before = range.from > 0 ? state.sliceDoc(range.from - 1, range.from) : "";
  if (language !== "markdown" && LETTER_BEFORE_COMMAND.test(before)) return null;
  if (language === "latex" && (inLatexIgnoredRegion(state, range.from + 1) || mathContextAt(state, range.from).inMath)) {
    return null;
  }
  return { from: range.from, to: range.to, text };
}

export function withCaseOf(sample: string, word: string): string {
  const upper = sample.toLocaleUpperCase();
  if (sample.length > 1 && sample === upper && sample !== sample.toLocaleLowerCase()) return word.toLocaleUpperCase();
  const first = [...sample][0] ?? "";
  if (first === first.toLocaleLowerCase()) return word;
  const [start = "", ...rest] = [...word];
  return start.toLocaleUpperCase() + rest.join("");
}

export function lookUpSynonyms(word: string, locale = currentDictionaryLocale()): Promise<Synonyms> {
  return invoke<Synonyms>("word_synonyms", { locale, word });
}

export function replaceWithSynonym(view: EditorView, asked: AskedWord, synonym: string): void {
  if (view.state.readOnly || view.state.sliceDoc(asked.from, asked.to) !== asked.text) return;
  const insert = withCaseOf(asked.text, synonym);
  view.dispatch({
    changes: { from: asked.from, to: asked.to, insert },
    selection: { anchor: asked.from + insert.length },
    userEvent: "input.replace",
  });
  view.focus();
}

export async function addThesaurusFile(): Promise<void> {
  try {
    const path = await pickOpenPath({
      multiple: false,
      filters: [{ name: i18n.t(($) => $.editor.synonyms.fileKind), extensions: ["oxt", "dat"] }],
    });
    if (typeof path !== "string") return;
    const added = await invoke<string[]>("add_thesaurus", { path, locale: currentDictionaryLocale() });
    toast.success(i18n.t(($) => $.editor.synonyms.added, { languages: added.map((id) => id.replace("_", "-")).join(", ") }));
  } catch (error) {
    void logError("add a thesaurus", error);
    toast.error(decodeAppError(error) ? describeError(error) : i18n.t(($) => $.editor.synonyms.addFailed));
  }
}
