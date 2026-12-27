import { Fragment, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, Wrench, X } from "lucide-react";
import { keyActionLabel } from "@/components/settings/shortcuts/key-labels";
import { Button } from "@/components/ui/button";
import { Input, SEARCH_INPUT } from "@/components/ui/input";
import { KbdShortcut } from "@/components/ui/kbd";
import { ModalShell } from "@/components/ui/modal-shell";
import { SectionHeading } from "@/components/ui/section-heading";
import { Tooltip } from "@/components/ui/tooltip";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { i18n } from "@/i18n";
import {
  BUILT_IN_KEY_IDS,
  BUILT_IN_KEYS,
  type BuiltInKeyCategory,
  type BuiltInKeyId,
  type BuiltInKeyLanguage,
  builtInKeyLabelId,
} from "@/lib/built-in-keys";
import { sourceLanguageForPath } from "@/lib/document-engine";
import {
  BUILT_INS_WITH_AN_ACTION,
  editorActionKeysIn,
  takenEditorKeys,
  untakenBuiltInKeys,
} from "@/lib/editor-action-keys";
import { keyText } from "@/lib/keyboard";
import {
  EDITOR_KEY_DEFINITIONS,
  type EditorKeyBindings,
  useEditorKeymapStore,
} from "@/store/editor-keymap";
import { useActionStore } from "@/features/actions/store";
import { snippetName } from "@/features/snippets/records";
import { useSnippetStore } from "@/features/snippets/store";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import {
  bindingKey,
  shortcutDefinitionsInEffect,
  type ShortcutId,
  useShortcutStore,
} from "@/store/shortcuts";

type ReferenceCategory =
  | "compile"
  | "navigation"
  | "view"
  | "terminal"
  | "actions"
  | "snippets"
  | "files"
  | "editor"
  | "latex"
  | "typst"
  | "markdown"
  | "codeIntelligence"
  | "pdf"
  | "notes"
  | "assistant"
  | "settings";

const CATEGORY_ORDER: readonly ReferenceCategory[] = [
  "compile",
  "navigation",
  "view",
  "terminal",
  "actions",
  "snippets",
  "files",
  "editor",
  "latex",
  "typst",
  "markdown",
  "codeIntelligence",
  "pdf",
  "notes",
  "assistant",
  "settings",
];

const APP_CATEGORY: Readonly<Record<ShortcutId, ReferenceCategory>> = {
  recompile: "compile",
  compileOnly: "compile",
  forwardSync: "compile",
  commandPalette: "navigation",
  searchDocuments: "navigation",
  shortcutReference: "navigation",
  openFolder: "navigation",
  newProject: "navigation",
  newWindow: "navigation",
  toggleSidebar: "view",
  toggleEditor: "view",
  togglePreview: "view",
  toggleAssistant: "view",
  toggleDiffPanel: "view",
  assistantModelPicker: "assistant",
  assistantEffort: "assistant",
  startDictation: "assistant",
  toggleZenMode: "view",
  zoomIn: "view",
  zoomOut: "view",
  resetZoom: "view",
  toggleTerminal: "terminal",
  newTerminal: "terminal",
  closeTerminal: "terminal",
  nextTerminal: "terminal",
  previousTerminal: "terminal",
  splitTerminalSideBySide: "terminal",
  splitTerminalStacked: "terminal",
  copyPath: "files",
  copyRelativePath: "files",
  revealInFileManager: "files",
  nextTab: "navigation",
  previousTab: "navigation",
  focusNextPart: "navigation",
  focusPreviousPart: "navigation",
  openActions: "actions",
  runLastAction: "actions",
  openSettings: "settings",
  notesQuickSwitcher: "notes",
  notesTodayNote: "notes",
  notesGraph: "notes",
  notesLocalGraph: "notes",
  notesOutline: "notes",
  notesAskAgent: "notes",
  notesNewNote: "notes",
  notesSearch: "notes",
  notesBookmark: "notes",
  notesCopyLink: "notes",
  notesProperties: "notes",
  notesQuickCapture: "notes",
  notesCopyBlockLink: "notes",
  notesBack: "notes",
  notesForward: "notes",
};

interface ReferenceRow {
  id: string;
  category: ReferenceCategory;
  label: string;
  keys: readonly string[];
}

function categoryLabel(category: ReferenceCategory): string {
  if (category === "files") return i18n.t(($) => $.workspace.files.title);
  if (category === "actions") return i18n.t(($) => $.shell.actions.label);
  if (category === "snippets") return i18n.t(($) => $.shell.snippets.title);
  if (category === "notes") return i18n.t(($) => $.settings.shortcuts.categories.notes);
  return i18n.t(($) => $.editor.hotkeys.categories[category]);
}

function builtInCategory(category: BuiltInKeyCategory, languages?: readonly BuiltInKeyLanguage[]): ReferenceCategory {
  if (category !== "editor" || languages?.length !== 1) return category;
  return languages[0];
}

type InLanguage = (languages: readonly BuiltInKeyLanguage[] | undefined) => boolean;

function editorKeyRows(
  keys: Readonly<EditorKeyBindings>,
  taken: ReadonlySet<string>,
  inLanguage: InLanguage,
): ReferenceRow[] {
  return EDITOR_KEY_DEFINITIONS.flatMap(({ id, builtIn }) => {
    const fixed: { category: BuiltInKeyCategory; languages?: readonly BuiltInKeyLanguage[] } | null = builtIn
      ? BUILT_IN_KEYS[builtIn]
      : null;
    const shown = editorActionKeysIn(id, keys, taken);
    if (shown.length === 0 || !inLanguage(fixed?.languages)) return [];
    return [
      {
        id: `editor-key-${id}`,
        category: fixed ? builtInCategory(fixed.category, fixed.languages) : ("editor" as const),
        label: keyActionLabel({ kind: "editor", id }),
        keys: shown,
      },
    ];
  });
}

function builtInRows(taken: ReadonlySet<string>, notes: boolean, inLanguage: InLanguage): ReferenceRow[] {
  return BUILT_IN_KEY_IDS.flatMap((id: BuiltInKeyId) => {
    const definition: { category: BuiltInKeyCategory; languages?: readonly BuiltInKeyLanguage[] } = BUILT_IN_KEYS[id];
    if (BUILT_INS_WITH_AN_ACTION.has(id) || (definition.category === "notes" && !notes)) return [];
    if (!inLanguage(definition.languages)) return [];
    const usable = untakenBuiltInKeys(id, taken);
    if (usable.length === 0) return [];
    const labelId = builtInKeyLabelId(id);
    return [
      {
        id: `built-in-${id}`,
        category: builtInCategory(definition.category, definition.languages),
        label: i18n.t(($) => $.settings.shortcuts.builtIn.labels[labelId]),
        keys: usable,
      },
    ];
  });
}

function RowKeys({ keys }: Readonly<{ keys: readonly string[] }>) {
  return (
    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
      {keys.map((key, index) => (
        <Fragment key={key}>
          {index > 0 && (
            <span aria-hidden className="text-xs text-muted-foreground">
              /
            </span>
          )}
          <KbdShortcut keys={key} size="lg" />
        </Fragment>
      ))}
    </span>
  );
}

export function HotkeysModal() {
  const { t } = useTranslation(["common", "editor", "settings", "workspace"]);
  const open = useSettingsStore((s) => s.hotkeysOpen);
  const setOpen = useSettingsStore((s) => s.setHotkeysOpen);
  const setSettingsOpen = useSettingsStore((s) => s.setSettingsOpen);
  const setSettingsInitialSection = useSettingsStore((s) => s.setSettingsInitialSection);
  const notes = useSettingsStore((s) => s.notes);
  const [q, setQ] = useState("");
  const listRef = useScrollTopOnChange(q);
  const editorKeys = useEditorKeymapStore((s) => s.keys);
  const bindings = useShortcutStore((s) => s.bindings);
  const records = useActionStore((s) => s.records);
  const library = useSnippetStore((s) => s.library);
  const activePath = useFilesStore((s) => (open ? s.activePath : null));

  // biome-ignore lint/correctness/useExhaustiveDependencies: t rebuilds the labels when the interface language changes.
  const rows = useMemo(() => {
    const language = sourceLanguageForPath(activePath);
    const inLanguage: InLanguage = (languages) =>
      !languages || activePath === null || (language !== null && languages.includes(language));
    const taken = takenEditorKeys(editorKeys, [bindings.recompile, bindings.compileOnly]);
    const app = shortcutDefinitionsInEffect(notes).flatMap(({ id }) =>
      bindings[id].key
        ? [
            {
              id: `app-${id}`,
              category: APP_CATEGORY[id],
              label: i18n.t(($) => $.settings.shortcuts.actions[id].label),
              keys: [bindingKey(bindings[id])],
            },
          ]
        : [],
    );
    const actions = records.flatMap(({ id, name, keys }) => (keys ? [{ id: `action-${id}`, category: "actions" as const, label: name, keys: [keys] }] : []));
    const snippets = library.records.flatMap((record) =>
      record.keys ? [{ id: `snippet-${record.id}`, category: "snippets" as const, label: snippetName(record), keys: [record.keys] }] : [],
    );
    return [
      ...app,
      ...actions,
      ...snippets,
      ...editorKeyRows(editorKeys, taken, inLanguage),
      ...builtInRows(taken, notes, inLanguage),
    ];
  }, [activePath, bindings, editorKeys, library, notes, records, t]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: t re-runs the filter when the interface language changes.
  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(
      (row) =>
        row.label.toLowerCase().includes(query) ||
        categoryLabel(row.category).toLowerCase().includes(query) ||
        row.keys.some((key) => keyText(key).toLowerCase().includes(query)),
    );
  }, [q, rows, t]);

  const categories = CATEGORY_ORDER.filter((category) => filtered.some((row) => row.category === category));

  if (!open) return null;

  return (
    <ModalShell
      open
      onClose={() => setOpen(false)}
      closeLabel={t(($) => $.editor.hotkeys.close)}
      width="lg"
      labelledBy="hotkeys-title"
      className="flex max-h-[80vh] flex-col overflow-hidden"
    >
      <div className="flex min-h-14 items-center justify-between border-b border-sidebar-border px-5 py-3">
        <h2 id="hotkeys-title" className="text-sm font-semibold">
          {t(($) => $.editor.hotkeys.title)}
        </h2>
        <div className="flex items-center gap-1">
          <Tooltip label={t(($) => $.editor.hotkeys.customize)}>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              onClick={() => {
                setOpen(false);
                setSettingsInitialSection("shortcuts");
                requestAnimationFrame(() => setSettingsOpen(true));
              }}
              aria-label={t(($) => $.editor.hotkeys.openSettings)}
            >
              <Wrench />
            </Button>
          </Tooltip>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => setOpen(false)}
            aria-label={t(($) => $.editor.hotkeys.close)}
          >
            <X />
          </Button>
        </div>
      </div>
      <div className="border-b border-sidebar-border p-3">
        <div className="flex items-center gap-2 rounded-md border border-input bg-background dark:bg-field px-3">
          <Search aria-hidden className="size-4 text-muted-foreground" />
          <Input
            {...SEARCH_INPUT}
            data-modal-initial-focus
            aria-label={t(($) => $.editor.hotkeys.searchLabel)}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t(($) => $.editor.hotkeys.searchPlaceholder)}
            className="h-10 w-full rounded-none border-0 bg-transparent px-0 text-sm shadow-none placeholder:text-muted-foreground"
          />
        </div>
      </div>
      <div ref={listRef} className="flex-1 overflow-auto p-4">
        {categories.map((category, index) => (
          <section
            key={category}
            aria-labelledby={`hotkeys-${category}`}
            className={index > 0 ? "mb-4 border-t border-sidebar-border pt-4" : "mb-4"}
          >
            <SectionHeading as="h3" id={`hotkeys-${category}`} className="mb-1.5">
              {categoryLabel(category)}
            </SectionHeading>
            <ul>
              {filtered
                .filter((row) => row.category === category)
                .map((row) => (
                  <li key={row.id} data-testid={row.id} className="flex items-center justify-between gap-4 py-1.5">
                    <span className="text-sm">{row.label}</span>
                    <RowKeys keys={row.keys} />
                  </li>
                ))}
            </ul>
          </section>
        ))}
        <output className="block text-center text-sm text-muted-foreground">
          {filtered.length === 0 && <span className="block py-8">{t(($) => $.editor.hotkeys.empty)}</span>}
        </output>
      </div>
    </ModalShell>
  );
}
