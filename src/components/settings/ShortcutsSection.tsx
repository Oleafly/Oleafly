import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import { announce } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Kbd, KbdShortcut } from "@/components/ui/kbd";
import { useDismiss } from "@/components/ui/use-dismiss";
import { useInitialFocus } from "@/components/ui/use-initial-focus";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ResetToDefaults } from "@/components/settings/ResetToDefaults";
import { useSettingsStore } from "@/store/settings";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { QuickCaptureSettings } from "@/components/settings/QuickCaptureSettings";
import { useSettingsTab } from "@/components/settings/use-settings-tab";
import { i18n } from "@/i18n";
import {
  BUILT_IN_KEY_IDS,
  BUILT_IN_KEYS,
  type BuiltInKeyCategory,
  type BuiltInKeyId,
  type BuiltInKeyLanguage,
  builtInKeyLabelId,
  builtInKeys,
} from "@/lib/built-in-keys";
import { keyText, parseKeyChord } from "@/lib/keyboard";
import {
  NATIVE_MENU_SHORTCUTS,
  nativeAccelerator,
  useNativeShortcutsPaused,
  usesNativeDockMenu,
} from "@/lib/native-dock-shortcuts";
import { type TerminalChordAction, terminalChordAction, terminalPlatform } from "@/lib/terminal-keys";
import {
  bindingFromEvent,
  bindingKey,
  bindingModifiers,
  reservedShortcutAction,
  sameShortcutBinding,
  SHORTCUT_DEFINITIONS,
  shortcutDefinitionsInEffect,
  shortcutLabel,
  shortcutScopesOverlap,
  shortcutsDifferFromDefaults,
  type ShortcutBinding,
  type ShortcutDefinition,
  type ShortcutId,
  useShortcutStore,
} from "@/store/shortcuts";
import {
  EDITOR_KEY_DEFINITIONS,
  editorKeyFromEvent,
  editorKeysDifferFromDefaults,
  sameEditorKey,
  useEditorKeymapStore,
  type EditorKeyId,
} from "@/store/editor-keymap";

const KEY_RANGE = /^(\d)–(\d)$/u;

function chordBindings(key: string): ShortcutBinding[] {
  const chord = parseKeyChord(key);
  if (!chord || chord.key === "Click") return [];
  const range = KEY_RANGE.exec(chord.key);
  const names = range
    ? Array.from({ length: Number(range[2]) - Number(range[1]) + 1 }, (_, index) => String(Number(range[1]) + index))
    : [chord.key === "Space" ? " " : chord.key];
  return names.map((name) => ({
    key: name,
    mod: chord.modifiers.includes("Mod") || chord.modifiers.includes("Cmd"),
    ctrl: chord.modifiers.includes("Ctrl"),
    shift: chord.modifiers.includes("Shift"),
    alt: chord.modifiers.includes("Alt"),
  }));
}

function terminalKeyTaken(next: ShortcutBinding): TerminalChordAction | null {
  return terminalChordAction({ key: next.key, ...bindingModifiers(next) }, terminalPlatform());
}

const BUILT_IN_TABS: readonly BuiltInKeyCategory[] = ["editor", "codeIntelligence", "pdf", "notes"];

function builtInLabel(id: BuiltInKeyId): string {
  const labelId = builtInKeyLabelId(id);
  return i18n.t(($) => $.settings.shortcuts.builtIn.labels[labelId]);
}

function EditorKeyRows() {
  const { t } = useTranslation(["common", "settings"]);
  const keys = useEditorKeymapStore((state) => state.keys);
  const setKey = useEditorKeymapStore((state) => state.setKey);
  const resetKey = useEditorKeymapStore((state) => state.resetKey);
  const appBindings = useShortcutStore((state) => state.bindings);
  const [editing, setEditing] = useState<EditorKeyId | null>(null);
  useNativeShortcutsPaused(editing !== null);
  const [error, setError] = useState("");
  const captureRef = useInitialFocus<HTMLButtonElement>(editing !== null);

  useDismiss(editing !== null, [captureRef], () => {
    setEditing(null);
    setError("");
  });

  const actionLabel = (id: EditorKeyId) =>
    t(($) => $.settings.shortcuts.editorKeys.labels[id]);

  const conflictLabel = (candidate: string, current: EditorKeyId): string => {
    const app = SHORTCUT_DEFINITIONS.find(
      ({ id, scope }) => scope === undefined && sameEditorKey(bindingKey(appBindings[id]), candidate),
    );
    if (app) return t(($) => $.settings.shortcuts.actions[app.id].label);
    const editor = EDITOR_KEY_DEFINITIONS.find(
      ({ id }) => id !== current && sameEditorKey(keys[id], candidate),
    );
    return editor ? actionLabel(editor.id) : "";
  };

  const capture = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!editing) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Tab") event.currentTarget.blur();
      setEditing(null);
      setError("");
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      setKey(editing, "");
      setEditing(null);
      setError("");
      announce(t(($) => $.settings.shortcuts.editorKeys.cleared, { action: actionLabel(editing) }));
      return;
    }
    const next = editorKeyFromEvent(event.nativeEvent);
    const asBinding = bindingFromEvent(event.nativeEvent);
    if (!next) return;
    const reserved = asBinding ? reservedShortcutAction(asBinding) : null;
    if (reserved) {
      setError(
        t(($) => $.settings.shortcuts.error.reserved, {
          shortcut: t(($) => $.settings.shortcuts.reserved[reserved]),
        }),
      );
      return;
    }
    const conflict = conflictLabel(next, editing);
    if (conflict) {
      setError(t(($) => $.settings.shortcuts.error.conflict, { action: conflict }));
      return;
    }
    setKey(editing, next);
    setEditing(null);
    setError("");
    announce(t(($) => $.settings.shortcuts.application.recorded, { action: actionLabel(editing), shortcut: keyText(next) }));
  };

  return (
    <section className="flex flex-col gap-2" aria-labelledby="editor-keys">
      <div>
        <h3 id="editor-keys" className="sr-only">
          {t(($) => $.settings.shortcuts.editorKeys.heading)}
        </h3>
        <p className="text-xs text-muted-foreground">
          {t(($) => $.settings.shortcuts.editorKeys.intro)}
        </p>
      </div>
      {EDITOR_KEY_DEFINITIONS.map((definition) => {
        const active = editing === definition.id;
        const label = actionLabel(definition.id);
        const current = keys[definition.id];
        const messageId = `editor-key-message-${definition.id}`;
        return (
          <SettingsRow
            key={definition.id}
            testId={`editor-key-row-${definition.id}`}
            label={label}
            details={
              <>
                {active && error && (
                  <p id={messageId} role="alert" className="mt-1 text-xs text-destructive">
                    {error}
                  </p>
                )}
                {active && !error && (
                  <p id={messageId} className="mt-1 text-xs text-primary">
                    {`${t(($) => $.settings.shortcuts.application.prompt)} ${t(
                      ($) => $.settings.shortcuts.editorKeys.clearHint,
                    )}`}
                  </p>
                )}
              </>
            }
            control={
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  ref={active ? captureRef : undefined}
                  onKeyDown={active ? capture : undefined}
                  data-modal-escape-inner={active ? "" : undefined}
                  aria-describedby={active ? messageId : undefined}
                  aria-label={
                    active
                      ? t(($) => $.settings.shortcuts.application.recordAriaLabel, {
                          action: label,
                        })
                      : t(($) => $.settings.shortcuts.application.editAriaLabel, {
                          action: label,
                          shortcut: current ? keyText(current) : t(($) => $.settings.shortcuts.editorKeys.unbound),
                        })
                  }
                  onClick={() => {
                    setEditing(definition.id);
                    setError("");
                  }}
                  className="rounded-md focus-visible:text-foreground focus-visible:[&_kbd]:border-primary"
                >
                  {active && <RecordingChip label={t(($) => $.settings.shortcuts.application.recording)} />}
                  {!active && current && <KbdShortcut keys={current} size="lg" />}
                  {!active && !current && (
                    <span className="text-xs text-muted-foreground">
                      {t(($) => $.settings.shortcuts.editorKeys.unbound)}
                    </span>
                  )}
                </button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t(($) => $.settings.shortcuts.application.resetAriaLabel, {
                    action: label,
                  })}
                  onClick={() => {
                    resetKey(definition.id);
                    const restored = useEditorKeymapStore.getState().keys[definition.id];
                    announce(
                      restored
                        ? t(($) => $.settings.shortcuts.application.resetDone, { action: label, shortcut: keyText(restored) })
                        : t(($) => $.settings.shortcuts.editorKeys.cleared, { action: label }),
                    );
                  }}
                >
                  <RotateCcw data-icon="inline-start" />
                </Button>
              </div>
            }
          />
        );
      })}
    </section>
  );
}

function ApplicationShortcutRow({
  id,
  inEffect,
}: Readonly<{ id: ShortcutId; inEffect: readonly ShortcutDefinition[] }>) {
  const { t } = useTranslation(["common", "settings", "workspace"]);
  const bindings = useShortcutStore((state) => state.bindings);
  const setBinding = useShortcutStore((state) => state.setBinding);
  const resetBinding = useShortcutStore((state) => state.resetBinding);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  useNativeShortcutsPaused(recording);
  const captureRef = useInitialFocus<HTMLButtonElement>(recording);
  const label = t(($) => $.settings.shortcuts.actions[id].label);

  const stopRecording = () => {
    setRecording(false);
    setError("");
  };

  useDismiss(recording, [captureRef], stopRecording);

  const conflictLabel = (next: ShortcutBinding): string => {
    const scope = SHORTCUT_DEFINITIONS.find((definition) => definition.id === id)?.scope;
    const app = inEffect.find(
      (definition) =>
        definition.id !== id &&
        shortcutScopesOverlap(definition.scope, scope) &&
        sameShortcutBinding(bindings[definition.id], next),
    );
    if (app) return t(($) => $.settings.shortcuts.actions[app.id].label);
    if (scope === "dock") {
      const terminal = terminalKeyTaken(next);
      if (terminal === "find") return t(($) => $.workspace.terminal.find.label);
      return terminal ? t(($) => $.settings.shortcuts.terminalKeys[terminal]) : "";
    }
    const builtIn = BUILT_IN_KEY_IDS.find((builtInId) => {
      const { category }: { category: BuiltInKeyCategory } = BUILT_IN_KEYS[builtInId];
      return (
        (scope === "notes" ? category === "notes" : category !== "notes") &&
        builtInKeys(builtInId).some((key) => chordBindings(key).some((binding) => sameShortcutBinding(binding, next)))
      );
    });
    return builtIn ? builtInLabel(builtIn) : "";
  };

  const capture = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Tab") event.currentTarget.blur();
      stopRecording();
      return;
    }
    const next = bindingFromEvent(event.nativeEvent);
    if (!next) return;
    const reserved = reservedShortcutAction(next);
    if (reserved) {
      setError(
        t(($) => $.settings.shortcuts.error.reserved, {
          shortcut: t(($) => $.settings.shortcuts.reserved[reserved]),
        }),
      );
      return;
    }
    if (usesNativeDockMenu() && NATIVE_MENU_SHORTCUTS.has(id) && !nativeAccelerator(next)) {
      setError(t(($) => $.settings.shortcuts.error.nativeKey));
      return;
    }
    const conflict = conflictLabel(next);
    if (conflict) {
      setError(t(($) => $.settings.shortcuts.error.conflict, { action: conflict }));
      return;
    }
    setBinding(id, next);
    stopRecording();
    announce(t(($) => $.settings.shortcuts.application.recorded, { action: label, shortcut: shortcutLabel(next) }));
  };
  const messageId = `shortcut-message-${id}`;

  return (
    <SettingsRow
      label={label}
      description={t(($) => $.settings.shortcuts.actions[id].description)}
      details={
        <>
          {recording && error && (
            <p id={messageId} role="alert" className="mt-1 text-xs text-destructive">
              {error}
            </p>
          )}
          {recording && !error && (
            <p id={messageId} className="mt-1 text-xs text-primary">
              {t(($) => $.settings.shortcuts.application.prompt)}
            </p>
          )}
        </>
      }
      control={
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            ref={recording ? captureRef : undefined}
            onKeyDown={recording ? capture : undefined}
            data-modal-escape-inner={recording ? "" : undefined}
            aria-describedby={recording ? messageId : undefined}
            aria-label={
              recording
                ? t(($) => $.settings.shortcuts.application.recordAriaLabel, { action: label })
                : t(($) => $.settings.shortcuts.application.editAriaLabel, {
                    action: label,
                    shortcut: shortcutLabel(bindings[id]),
                  })
            }
            onClick={() => {
              setRecording(true);
              setError("");
            }}
            className="rounded-md focus-visible:text-foreground focus-visible:[&_kbd]:border-primary"
          >
            {recording ? (
              <RecordingChip label={t(($) => $.settings.shortcuts.application.recording)} />
            ) : (
              <BindingChip binding={bindings[id]} />
            )}
          </button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t(($) => $.settings.shortcuts.application.resetAriaLabel, { action: label })}
            onClick={() => {
              resetBinding(id);
              announce(
                t(($) => $.settings.shortcuts.application.resetDone, {
                  action: label,
                  shortcut: shortcutLabel(useShortcutStore.getState().bindings[id]),
                }),
              );
            }}
          >
            <RotateCcw data-icon="inline-start" />
          </Button>
        </div>
      }
    />
  );
}

const SHORTCUT_TABS: readonly string[] = ["application", ...BUILT_IN_TABS];

const TAB_TEST_IDS: Readonly<Record<BuiltInKeyCategory, string>> = {
  editor: "shortcuts-tab-editor",
  codeIntelligence: "shortcuts-tab-code-intelligence",
  pdf: "shortcuts-tab-pdf",
  notes: "shortcuts-tab-notes",
};

function RecordingChip({ label }: Readonly<{ label: string }>) {
  return (
    <Kbd className="h-8 min-w-32 rounded-md border border-primary bg-primary/10 px-3 text-sm text-primary">{label}</Kbd>
  );
}

function BindingChip({ binding }: Readonly<{ binding: ShortcutBinding }>) {
  if (binding.key) return <KbdShortcut keys={bindingKey(binding)} size="lg" />;
  return <span className="px-1 text-xs text-muted-foreground">{shortcutLabel(binding)}</span>;
}

function builtInIdsFor(category: BuiltInKeyCategory): BuiltInKeyId[] {
  return BUILT_IN_KEY_IDS.filter((id) => {
    const definition: { category: BuiltInKeyCategory; languages?: readonly BuiltInKeyLanguage[] } = BUILT_IN_KEYS[id];
    return definition.category === category && !definition.languages?.includes("markdown") && builtInKeys(id).length > 0;
  });
}

function BuiltInKeysList({ keys }: Readonly<{ keys: readonly string[] }>) {
  return (
    <span className="flex flex-wrap items-center justify-end gap-1.5">
      {keys.map((key) => (
        <KbdShortcut key={key} keys={key} size="lg" />
      ))}
    </span>
  );
}

export function ShortcutsSection() {
  const { t } = useTranslation(["common", "settings"]);
  const [chosenTab, setTab] = useSettingsTab("shortcuts", "application", SHORTCUT_TABS);
  const resetAll = useShortcutStore((state) => state.resetAll);
  const resetEditorKeys = useEditorKeymapStore((state) => state.resetAll);
  const bindingsChanged = useShortcutStore((state) =>
    shortcutsDifferFromDefaults(state.bindings),
  );
  const editorKeysChanged = useEditorKeymapStore((state) =>
    editorKeysDifferFromDefaults(state.keys),
  );
  const notesEnabled = useSettingsStore((state) => state.notes);
  const categories = BUILT_IN_TABS.filter((category) => notesEnabled || category !== "notes");
  const tab = categories.find((category) => category === chosenTab) ?? "application";
  const shown = shortcutDefinitionsInEffect(notesEnabled);
  const appShortcuts = shown.filter((definition) => definition.scope !== "notes");
  const noteShortcuts = shown.filter((definition) => definition.scope === "notes");

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm text-muted-foreground">
          {t(($) => $.settings.shortcuts.intro)}
        </p>
      </div>
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="application" data-testid="shortcuts-tab-application">
            {t(($) => $.settings.shortcuts.tabs.application)}
          </TabsTrigger>
          {categories.map((category) => (
            <TabsTrigger
              key={category}
              value={category}
              data-testid={TAB_TEST_IDS[category]}
            >
              {t(($) => $.settings.shortcuts.categories[category])}
            </TabsTrigger>
          ))}
        </TabsList>
      <TabsContent value="application">
      <section className="flex flex-col gap-2" aria-labelledby="application-shortcuts">
        <h3 id="application-shortcuts" className="sr-only">
          {t(($) => $.settings.shortcuts.application.heading)}
        </h3>
        {appShortcuts.map((definition) => (
          <ApplicationShortcutRow key={definition.id} id={definition.id} inEffect={shown} />
        ))}
      </section>
      </TabsContent>
      {categories.map((category) => (
        <TabsContent key={category} value={category}>
        <section className="flex flex-col gap-2" aria-labelledby={`shortcut-category-${category}`}>
          {category === "editor" && <EditorKeyRows />}
          {category === "notes" &&
            noteShortcuts.map((definition) => (
              <ApplicationShortcutRow key={definition.id} id={definition.id} inEffect={shown} />
            ))}
          {category === "notes" && <QuickCaptureSettings />}
          <div>
            <h3
              id={`shortcut-category-${category}`}
              className="sr-only"
            >
              {t(($) => $.settings.shortcuts.categories[category])}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(($) => $.settings.shortcuts.builtIn.managed)}
            </p>
          </div>
          {builtInIdsFor(category).map((id) => (
            <SettingsRow key={id} label={builtInLabel(id)} control={<BuiltInKeysList keys={builtInKeys(id)} />} />
          ))}
        </section>
        </TabsContent>
      ))}
      </Tabs>
      <ResetToDefaults
        sectionName={t(($) => $.settings.shortcuts.reset.sectionName)}
        onReset={() => {
          resetAll();
          resetEditorKeys();
        }}
        changed={bindingsChanged || editorKeysChanged}
      />
    </div>
  );
}
