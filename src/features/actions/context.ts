import { type ActionVariable, matchingFiles, type Question, type StepFolder, type TemplateValues } from "@oleafly/actions";
import { getEditorView } from "@/components/editor/cm/controller";
import { getWysiwygEditor, isWysiwygActive } from "@/components/editor/wysiwyg/controller";
import { dirname } from "@/lib/path-utils";
import { useFilesStore } from "@/store/files";
import type { ActionFolders } from "./ipc";

export interface EditorSpot {
  path: string;
  text: string;
  from: number;
  to: number;
  line: number;
  column: number;
  word: string;
  /** The Markdown Visual editor, which has no source positions. */
  visual: boolean;
}

/** Where the user is as an action starts. Later steps still use this. */
export function editorSpot(): EditorSpot | null {
  const path = useFilesStore.getState().activePath;
  if (!path) return null;
  if (isWysiwygActive()) {
    const editor = getWysiwygEditor();
    if (!editor) return null;
    const { from, to } = editor.state.selection;
    return { path, text: editor.state.doc.textBetween(from, to, "\n"), from, to, line: 1, column: 1, word: "", visual: true };
  }
  const view = getEditorView();
  if (!view) return null;
  const { from, to, head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  const word = view.state.wordAt(head);
  return {
    path,
    text: view.state.sliceDoc(from, to),
    from,
    to,
    line: line.number,
    column: head - line.from + 1,
    word: word ? view.state.sliceDoc(word.from, word.to) : "",
    visual: false,
  };
}

const isAbsolute = (path: string): boolean => /^(?:[A-Za-z]:)?\//u.test(path);
const stem = (path: string): string => path.replace(/\.[^./]+$/u, "");

/** Runs start in different folders, so every path is written from the one its step runs in. */
export function pathFrom(folder: string, path: string, project: string): string {
  if (isAbsolute(path)) return path;
  if (isAbsolute(folder)) return `${project}/${path}`;
  const from = folder.split("/").filter(Boolean);
  const to = path.split("/").filter(Boolean);
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared += 1;
  const relative = [...from.slice(shared).map(() => ".."), ...to.slice(shared)].join("/");
  // A file called `--shell-escape.tex` is a file, never an option.
  if (relative.startsWith("-")) return `./${relative}`;
  return relative || ".";
}

function folderFrom(folder: string, target: string, project: string): string {
  if (folder === target) return ".";
  if (target === "") return isAbsolute(folder) ? project : folder.split("/").filter(Boolean).map(() => "..").join("/");
  return pathFrom(folder, target, project);
}

export interface RunContext {
  projectId: string;
  projectName: string;
  mainDoc: string;
  files: readonly string[];
  folders: ActionFolders;
  spot: EditorSpot | null;
}

export function runContext(projectId: string, folders: ActionFolders): RunContext {
  const { projectName, mainDoc, tree } = useFilesStore.getState();
  return {
    projectId,
    projectName: projectName ?? "",
    mainDoc,
    files: tree.filter((entry) => !entry.is_dir).map((entry) => entry.path),
    folders,
    spot: editorSpot(),
  };
}

export function stepFolder(folder: StepFolder, { spot, mainDoc, folders }: RunContext): string {
  if (folder === "build") return folders.build;
  if (folder === "file") return dirname(spot?.path ?? mainDoc);
  return "";
}

function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

const PATH_QUESTIONS: ReadonlySet<Question["kind"]> = new Set(["file", "image"]);

export function valuesFor(folder: StepFolder, context: RunContext, answers: Readonly<Record<string, string>>, questions: readonly Question[]): TemplateValues {
  const { spot, folders, mainDoc, projectName, files } = context;
  const from = stepFolder(folder, context);
  const path = (target: string) => (target ? pathFrom(from, target, folders.project) : "");
  const open = spot?.path ?? mainDoc;
  const variables: Record<ActionVariable, string> = {
    MAIN_FILE: path(mainDoc),
    MAIN_NAME: stem(path(mainDoc)),
    OPEN_FILE: path(open),
    OPEN_NAME: stem(path(open)),
    PDF_FILE: path(`${folders.build}/${folders.buildName}.pdf`),
    BUILD_FOLDER: folderFrom(from, folders.build, folders.project),
    BUILD_NAME: folders.buildName,
    LINE: String(spot?.line ?? 1),
    COLUMN: String(spot?.column ?? 1),
    WORD: spot?.word ?? "",
    SELECTION: spot?.text ?? "",
    CURRENT_DATE: today(),
    PROJECT_FOLDER: folders.project,
    PROJECT_NAME: projectName,
  };
  const paths = new Set(questions.filter((question) => PATH_QUESTIONS.has(question.kind)).map((question) => question.number));
  return {
    variables,
    answers: Object.fromEntries(Object.entries(answers).map(([number, answer]) => [number, paths.has(number) ? path(answer) : answer])),
    files: (pattern) => matchingFiles(pattern, files).map(path),
  };
}

/** What a step sees of the document as `OLEAFLY_*`, so a script needs no arguments. */
export function environmentOf({ variables }: TemplateValues): Record<string, string> {
  return Object.fromEntries(
    // Environment variables have a size limit on every system. Long selections go through standard input.
    Object.entries(variables).map(([name, value]) => [`OLEAFLY_${name}`, (name === "SELECTION" ? value.slice(0, 8000) : value).replaceAll("\0", "")]),
  );
}
