import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, Wrench, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, SEARCH_INPUT } from "@/components/ui/input";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Tooltip } from "@/components/ui/tooltip";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { shortcutParts, useShortcutStore, type ShortcutBinding, type ShortcutId } from "@/store/shortcuts";
import { FILE_PATH_SHORTCUTS, filePathActionLabel } from "@/components/files/file-path-actions";
import {
  EDITOR_KEY_DEFINITIONS,
  editorKeyTokens,
  useEditorKeymapStore,
  type EditorKeyId,
} from "@/store/editor-keymap";
import { i18n } from "@/i18n";
import { sourceLanguageForPath, type SourceLanguage } from "@/lib/document-engine";
import { shortcut } from "@/lib/utils";
import { ModalShell } from "@/components/ui/modal-shell";
import { SectionHeading } from "@/components/ui/section-heading";

const keyLabel = (keys: string) => (keys.includes("Ctrl") ? keys : shortcut(keys));

function modifierTokens(combination: string): string[] {
  const tokens: string[] = [];
  let remaining = combination;
  for (const modifier of ["⌘", "⇧", "⌥"]) {
    if (!remaining.startsWith(modifier)) continue;
    tokens.push(modifier === "⇧" ? "Shift" : modifier);
    remaining = remaining.slice(modifier.length);
  }
  if (remaining) tokens.push(remaining === "↵" ? "Enter" : remaining);
  return tokens;
}

function combinationTokens(combination: string): string[] {
  if (combination.includes("+")) return combination.split("+");
  if (combination.includes("-")) return combination.split("-");
  return modifierTokens(combination);
}

function shortcutTokens(keys: string, mac: boolean): string[] {
  if (keys === "⌘/Ctrl-click") return [mac ? "⌘" : "Ctrl", "Click"];
  if (keys.includes("Toolbar →")) return keys.split(" → ");
  const normalized = keyLabel(keys);
  const [combination, command] = normalized.split(" → ");
  const tokens = combinationTokens(combination);
  if (command) tokens.push("→", command);
  return tokens;
}

function ShortcutKeys({
  keys,
  tokens: explicit,
}: Readonly<{ keys: string; tokens?: readonly string[] }>) {
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  const tokens = explicit ?? shortcutTokens(keys, mac);

  return (
    <KbdGroup className="shrink-0">
      {tokens.map((token) => (
        <Kbd
          key={token}
          className="h-7 min-w-7 rounded-md border bg-background px-2 text-sm text-foreground"
        >
          {token}
        </Kbd>
      ))}
    </KbdGroup>
  );
}

interface ShortcutRow {
  id: string;
  category: () => string;
  keys: string;
  desc: () => string;
  tokens?: readonly string[];
  languages?: readonly SourceLanguage[];
}

function editorKeyRows(keys: Readonly<Record<EditorKeyId, string>>): ShortcutRow[] {
  return EDITOR_KEY_DEFINITIONS.flatMap(({ id }) => {
    const tokens = editorKeyTokens(keys[id]);
    if (tokens.length === 0) return [];
    return [
      {
        id: `editor-key-${id}`,
        category: () => i18n.t(($) => $.editor.hotkeys.categories.editor),
        keys: tokens.join(" "),
        desc: () => i18n.t(($) => $.settings.shortcuts.editorKeys.labels[id]),
        tokens,
      },
    ];
  });
}

const SHORTCUTS: ShortcutRow[] = [
  {
    id: "recompile",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.compile),
    keys: "⌘↵",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.recompile),
  },
  {
    id: "recompile-palette",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.compile),
    keys: "⌘K → Recompile",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.viaCommandPalette),
  },
  {
    id: "inline-ai",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.editor),
    keys: "⌘L",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.askAiEditSelection),
  },
  {
    id: "bold",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.editor),
    keys: "⌘B",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.bold),
  },
  {
    id: "italic",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.editor),
    keys: "⌘I",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.italic),
  },
  {
    id: "find-replace",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.editor),
    keys: "⌘F",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.findAndReplace),
  },
  {
    id: "undo",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.editor),
    keys: "⌘Z",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.undo),
  },
  {
    id: "redo",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.editor),
    keys: "⌘⇧Z",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.redo),
  },
  {
    id: "autocomplete",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.editor),
    keys: "Ctrl-Space",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.triggerAutocomplete),
  },
  {
    id: "slash-menu",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.editor),
    keys: "/",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.slashCommandMenu),
    languages: ["latex", "typst"],
  },
  {
    id: "indent",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.editor),
    keys: "Tab",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.indentOrAccept),
  },
  {
    id: "typst-continue-list",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.typst),
    keys: "↵",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.typstContinueList),
    languages: ["typst"],
  },
  {
    id: "typst-item-new-line",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.typst),
    keys: "⇧↵",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.typstItemNewLine),
    languages: ["typst"],
  },
  {
    id: "typst-remove-marker",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.typst),
    keys: "Backspace",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.typstRemoveMarker),
    languages: ["typst"],
  },
  {
    id: "typst-indent-item",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.typst),
    keys: "Tab",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.typstIndentItem),
    languages: ["typst"],
  },
  {
    id: "typst-outdent-item",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.typst),
    keys: "⇧Tab",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.typstOutdentItem),
    languages: ["typst"],
  },
  {
    id: "typst-math-pair",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.typst),
    keys: "$ Space",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.typstMathPair),
    tokens: ["$", "Space"],
    languages: ["typst"],
  },
  {
    id: "typst-wrap-selection",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.typst),
    keys: "* _ ` $",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.typstWrapSelection),
    tokens: ["*", "_", "`", "$"],
    languages: ["typst"],
  },
  {
    id: "typst-format-document",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.typst),
    keys: "⇧⌥F",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.formatDocument),
    languages: ["typst"],
  },
  {
    id: "definition-f12",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.codeIntelligence),
    keys: "F12",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.goToDefinition),
  },
  {
    id: "definition-click",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.codeIntelligence),
    keys: "⌘/Ctrl-click",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.goToDefinition),
  },
  {
    id: "references",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.codeIntelligence),
    keys: "⇧F12",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.findReferences),
  },
  {
    id: "rename",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.codeIntelligence),
    keys: "F2",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.renameSymbol),
  },
  {
    id: "command-palette",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.navigation),
    keys: "⌘K",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.commandPalette),
  },
  {
    id: "search-documents",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.navigation),
    keys: "⌘⇧F",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.searchAllDocuments),
  },
  {
    id: "synctex-forward",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.navigation),
    keys: "⌘⇧J",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.goToPdf),
  },
  {
    id: "synctex-inverse",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.pdf),
    keys: "⌘/Ctrl-click",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.jumpToSource),
  },
  {
    id: "commit-push",
    category: () => i18n.t(($) => $.editor.hotkeys.categories.git),
    keys: "Toolbar → Git icon",
    desc: () => i18n.t(($) => $.editor.hotkeys.actions.commitAndPush),
  },
];

function boundRow(
  id: string,
  binding: ShortcutBinding,
  category: () => string,
  desc: () => string,
): ShortcutRow {
  const tokens = shortcutParts(binding).map((part) => (part === "⇧" ? "Shift" : part));
  return { id, category, keys: tokens.join(" "), desc, tokens };
}

function boundRows(bindings: Readonly<Record<ShortcutId, ShortcutBinding>>): ShortcutRow[] {
  return [
    boundRow(
      "open-settings",
      bindings.openSettings,
      () => i18n.t(($) => $.editor.hotkeys.categories.settings),
      () => i18n.t(($) => $.editor.hotkeys.actions.openSettings),
    ),
    ...FILE_PATH_SHORTCUTS.map((id) =>
      boundRow(id, bindings[id], () => i18n.t(($) => $.workspace.files.title), () => filePathActionLabel(id)),
    ),
  ];
}

export function HotkeysModal() {
  const { t } = useTranslation(["common", "editor", "workspace"]);
  const open = useSettingsStore((s) => s.hotkeysOpen);
  const setOpen = useSettingsStore((s) => s.setHotkeysOpen);
  const setSettingsOpen = useSettingsStore((s) => s.setSettingsOpen);
  const setSettingsInitialSection = useSettingsStore((s) => s.setSettingsInitialSection);
  const [q, setQ] = useState("");
  const listRef = useScrollTopOnChange(q);
  const editorKeys = useEditorKeymapStore((s) => s.keys);
  const bindings = useShortcutStore((s) => s.bindings);
  const activePath = useFilesStore((s) => (open ? s.activePath : null));

  const rows = useMemo(() => {
    const language = sourceLanguageForPath(activePath);
    const shown = SHORTCUTS.filter(
      (row) =>
        !row.languages ||
        activePath === null ||
        (language !== null && row.languages.includes(language)),
    );
    return [...shown, ...boundRows(bindings), ...editorKeyRows(editorKeys)];
  }, [activePath, bindings, editorKeys]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: t re-runs the filter when the interface language changes.
  const filtered = useMemo(
    () =>
      rows.filter(
        (s) =>
          s.desc().toLowerCase().includes(q.toLowerCase()) ||
          s.category().toLowerCase().includes(q.toLowerCase()) ||
          s.keys.toLowerCase().includes(q.toLowerCase())
      ),
    [q, rows, t]
  );

  const categories = useMemo(
    () => Array.from(new Set(filtered.map((s) => s.category()))),
    [filtered]
  );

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
        <div className="flex items-center gap-2 rounded-md border border-input bg-background px-3">
          <Search className="size-4 text-muted-foreground" />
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
        {categories.map((cat, ci) => (
          <div key={cat} className={ci > 0 ? "mb-4 border-t border-sidebar-border pt-4" : "mb-4"}>
            <SectionHeading as="div" className="mb-1.5">
              {cat}
            </SectionHeading>
            {filtered
              .filter((s) => s.category() === cat)
              .map((s) => (
                <div key={s.id} className="flex items-center justify-between py-1.5">
                  <span className="text-sm">{s.desc()}</span>
                  <ShortcutKeys keys={s.keys} tokens={s.tokens} />
                </div>
              ))}
          </div>
        ))}
        {filtered.length === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {t(($) => $.editor.hotkeys.empty)}
          </p>
        )}
      </div>
    </ModalShell>
  );
}
