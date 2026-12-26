import { type FocusEvent, type KeyboardEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw, TriangleAlert } from "lucide-react";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { builtInLabel, keyActionLabel } from "@/components/settings/shortcuts/key-labels";
import { announce } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Kbd, KbdShortcut } from "@/components/ui/kbd";
import { TONES } from "@/components/ui/tones";
import { useDismiss } from "@/components/ui/use-dismiss";
import { useInitialFocus } from "@/components/ui/use-initial-focus";
import { actionWithKeys } from "@/features/actions/key-bindings";
import { saveAction } from "@/features/actions/store";
import { clearSnippetKeys, snippetsWithKeys } from "@/features/snippets/key-bindings";
import { snippetName } from "@/features/snippets/records";
import { i18n } from "@/i18n";
import { describeError } from "@/lib/app-error";
import { type BuiltInKeyCategory, isHistoryKey } from "@/lib/built-in-keys";
import { keyText } from "@/lib/keyboard";
import {
  actionsUsingKey,
  assignKey,
  builtInUsingKey,
  type KeyAction,
  keyOfAction,
  type KeysInUse,
  resetActionKey,
  worksInEditor,
} from "@/lib/keymap-conflicts";
import {
  NATIVE_MENU_SHORTCUTS,
  nativeAccelerator,
  useNativeShortcutsPaused,
  usesNativeDockMenu,
} from "@/lib/native-dock-shortcuts";
import { terminalChordAction, terminalPlatform } from "@/lib/terminal-keys";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { EDITOR_KEY_DEFINITIONS, type EditorKeyId, editorKeyFromEvent } from "@/store/editor-keymap";
import {
  bindingFromEvent,
  bindingKey,
  bindingModifiers,
  originalBindings,
  reservedShortcutAction,
  sameShortcutBinding,
  SHORTCUT_DEFINITIONS,
  type ShortcutBinding,
  type ShortcutId,
  useShortcutStore,
} from "@/store/shortcuts";

interface Pressed {
  readonly key: string;
  readonly binding: ShortcutBinding | null;
}

/** One of the user's own actions or snippets with the key, which gives it up when it is used here. */
interface KeyHolder {
  readonly name: string;
  readonly release: () => Promise<void>;
}

// What stands in the way of a key. `taken` lists the actions that lose it when
// someone moves it here; without it the key can't be used at all.
interface Obstacle {
  readonly message: string;
  readonly taken?: readonly KeyAction[];
  readonly holders?: readonly KeyHolder[];
}

// The editor hands these keys on, whatever else it would do with them.
const COMPILES: ReadonlySet<ShortcutId> = new Set(["recompile", "compileOnly"]);

function takenMessage(label: string): string {
  return i18n.t(($) => $.settings.shortcuts.error.conflict, { action: label });
}

function pressedBy(action: KeyAction, event: globalThis.KeyboardEvent): Pressed | null {
  const binding = bindingFromEvent(event);
  if (action.kind === "app") return binding && { key: bindingKey(binding), binding };
  const key = editorKeyFromEvent(event);
  return key ? { key, binding } : null;
}

function terminalObstacle(binding: ShortcutBinding): Obstacle | null {
  const kept = terminalChordAction({ key: binding.key, ...bindingModifiers(binding) }, terminalPlatform());
  if (!kept) return null;
  if (kept === "find") return { message: takenMessage(i18n.t(($) => $.workspace.terminal.find.label)) };
  return { message: takenMessage(i18n.t(($) => $.settings.shortcuts.terminalKeys[kept])) };
}

function appBuiltInObstacle(id: ShortcutId, { key, binding }: Pressed): Obstacle | null {
  const scope = SHORTCUT_DEFINITIONS.find((definition) => definition.id === id)?.scope;
  if (!binding || sameShortcutBinding(binding, originalBindings()[id])) return null;
  if (scope === "dock") return terminalObstacle(binding);
  const matters = (category: BuiltInKeyCategory) => (scope === "notes" ? category === "notes" : category !== "notes");
  const builtIn = builtInUsingKey(key, matters);
  if (!builtIn) return null;
  const movable = COMPILES.has(id) && !isHistoryKey(key);
  return { message: takenMessage(builtInLabel(builtIn)), ...(movable ? { taken: [] } : {}) };
}

function editorBuiltInObstacle(id: EditorKeyId, key: string): Obstacle | null {
  const own = EDITOR_KEY_DEFINITIONS.find((definition) => definition.id === id)?.builtIn;
  const builtIn = builtInUsingKey(
    key,
    (category, builtInId) => builtInId !== own && (category === "editor" || category === "codeIntelligence"),
  );
  if (!builtIn) return null;
  return {
    message: takenMessage(builtInLabel(builtIn)),
    ...(isHistoryKey(key) ? {} : { taken: [] }),
  };
}

// The user's actions run anywhere in a project, but not in Notes.
function onlyInNotes(action: KeyAction): boolean {
  return action.kind === "app" && SHORTCUT_DEFINITIONS.find(({ id }) => id === action.id)?.scope === "notes";
}

// Snippets have their keys only while the document has the focus.
function holdersOf(action: KeyAction, binding: ShortcutBinding): KeyHolder[] {
  const userAction = onlyInNotes(action) ? undefined : actionWithKeys(binding);
  const snippets = action.kind === "editor" || worksInEditor(action.id) ? snippetsWithKeys(binding) : [];
  return [
    ...(userAction ? [{ name: userAction.name, release: () => saveAction({ ...userAction, keys: "" }) }] : []),
    ...snippets.map((snippet) => ({ name: snippetName(snippet), release: () => clearSnippetKeys(snippet) })),
  ];
}

function obstacleFor(action: KeyAction, pressed: Pressed, inUse: KeysInUse): Obstacle | null {
  const reserved = pressed.binding && reservedShortcutAction(pressed.binding);
  if (reserved) {
    return {
      message: i18n.t(($) => $.settings.shortcuts.error.reserved, {
        shortcut: i18n.t(($) => $.settings.shortcuts.reserved[reserved]),
      }),
    };
  }
  if (action.kind === "app" && usesNativeDockMenu() && NATIVE_MENU_SHORTCUTS.has(action.id)) {
    if (!pressed.binding || !nativeAccelerator(pressed.binding)) {
      return { message: i18n.t(($) => $.settings.shortcuts.error.nativeKey) };
    }
  }
  const others = actionsUsingKey(pressed.key, action, inUse);
  if (others.length > 0) return { message: takenMessage(keyActionLabel(others[0])), taken: others };
  const holders = pressed.binding ? holdersOf(action, pressed.binding) : [];
  if (holders.length > 0) return { message: takenMessage(holders[0].name), taken: [], holders };
  return action.kind === "app" ? appBuiltInObstacle(action.id, pressed) : editorBuiltInObstacle(action.id, pressed.key);
}

// Shows the key just pressed when it needs an answer, so the question sits next to it.
function RecordingChip({ label }: Readonly<{ label: string }>) {
  return (
    <Kbd className="h-8 min-w-32 rounded-md border border-primary bg-primary/10 px-3 text-sm text-primary">{label}</Kbd>
  );
}

function KeyQuestion({
  id,
  message,
  onUse,
  onCancel,
  onLeave,
}: Readonly<{
  id: string;
  message: string;
  onUse?: () => void;
  onCancel: () => void;
  onLeave: (to: Element) => void;
}>) {
  const { t } = useTranslation(["common", "settings"]);
  const fromEither = {
    onKeyDown: (event: KeyboardEvent) => event.key === "Escape" && onCancel(),
    onBlur: ({ relatedTarget }: FocusEvent) => relatedTarget && onLeave(relatedTarget),
  };
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
      <p id={id} role="alert" className="flex min-w-40 flex-1 items-start gap-2 text-xs">
        <TriangleAlert aria-hidden className={cn("mt-px size-3.5 shrink-0", TONES.amber.icon)} />
        <span className="min-w-0 break-words">{message}</span>
      </p>
      {onUse && (
        <span className="flex shrink-0 items-center gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onCancel} {...fromEither}>
            {t(($) => $.common.actions.cancel)}
          </Button>
          <Button type="button" size="sm" aria-keyshortcuts="Enter" data-use-key onClick={onUse} {...fromEither}>
            {t(($) => $.settings.shortcuts.conflicts.useHere)}
          </Button>
        </span>
      )}
    </div>
  );
}

export function KeyChips({ keys }: Readonly<{ keys: readonly string[] }>) {
  return (
    <span className="flex flex-wrap items-center justify-end gap-2.5">
      {keys.map((key) => (
        <KbdShortcut key={key} keys={key} size="lg" />
      ))}
    </span>
  );
}

export function KeyActionRow({
  action,
  keys,
  description,
  inUse,
  testId,
}: Readonly<{
  action: KeyAction;
  keys: readonly string[];
  description?: string;
  inUse: KeysInUse;
  testId: string;
}>) {
  const { t } = useTranslation(["common", "settings", "workspace"]);
  const [recording, setRecording] = useState(false);
  const [blocked, setBlocked] = useState<{ pressed: Pressed; obstacle: Obstacle } | null>(null);
  useNativeShortcutsPaused(recording);
  const captureRef = useInitialFocus<HTMLButtonElement>(recording);
  const questionRef = useRef<HTMLFieldSetElement>(null);
  const label = keyActionLabel(action);
  const notSet = t(($) => $.settings.shortcuts.application.unbound);
  const promptId = `${testId}-prompt`;
  const messageId = `${testId}-message`;

  const stopRecording = () => {
    setRecording(false);
    setBlocked(null);
  };

  useDismiss(recording, [captureRef, questionRef], stopRecording);

  // The buttons in the question go away with it, so focus goes back to the key.
  const answer = (then: () => void) => {
    captureRef.current?.focus({ preventScroll: true });
    then();
  };

  const record = ({ key, binding }: Pressed, { taken = [], holders = [] }: Partial<Obstacle> = {}) => {
    for (const other of taken) assignKey(other, "");
    for (const { release } of holders) release().catch((error: unknown) => toast.error(describeError(error)));
    if (action.kind === "app" && binding) useShortcutStore.getState().setBinding(action.id, binding);
    else assignKey(action, key);
    stopRecording();
    const recorded = t(($) => $.settings.shortcuts.application.recorded, { action: label, shortcut: keyText(key) });
    const names = [...taken.map(keyActionLabel), ...holders.map(({ name }) => name)];
    const lost = names.map((name) => t(($) => $.settings.shortcuts.editorKeys.cleared, { action: name }));
    announce([recorded, ...lost].join(". "));
  };

  const capture = (event: KeyboardEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const plain = !(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey);
    if (event.key === "Tab" && !event.shiftKey && blocked?.obstacle.taken) {
      questionRef.current?.querySelector<HTMLElement>("[data-use-key]")?.focus();
      return;
    }
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Tab") event.currentTarget.blur();
      stopRecording();
      return;
    }
    if (plain && event.key === "Enter") {
      if (blocked?.obstacle.taken) record(blocked.pressed, blocked.obstacle);
      return;
    }
    if (plain && (event.key === "Backspace" || event.key === "Delete")) {
      assignKey(action, "");
      stopRecording();
      announce(t(($) => $.settings.shortcuts.editorKeys.cleared, { action: label }));
      return;
    }
    const pressed = pressedBy(action, event.nativeEvent);
    if (!pressed) return;
    const obstacle = obstacleFor(action, pressed, inUse);
    if (obstacle) setBlocked({ pressed, obstacle });
    else record(pressed);
  };

  const reset = () => {
    resetActionKey(action);
    const restored = keyOfAction(action);
    announce(
      restored
        ? t(($) => $.settings.shortcuts.application.resetDone, { action: label, shortcut: keyText(restored) })
        : t(($) => $.settings.shortcuts.editorKeys.cleared, { action: label }),
    );
  };

  const taken = blocked?.obstacle.taken;
  const question = blocked && (
    <fieldset
      ref={questionRef}
      className="min-w-0"
      aria-labelledby={messageId}
      data-modal-escape-inner=""
    >
      <KeyQuestion
        id={messageId}
        message={blocked.obstacle.message}
        onUse={taken && (() => answer(() => record(blocked.pressed, blocked.obstacle)))}
        onCancel={() => answer(stopRecording)}
        onLeave={(to) => {
          if (!questionRef.current?.contains(to) && to !== captureRef.current) stopRecording();
        }}
      />
    </fieldset>
  );
  const prompt = recording && !taken && (
    <p id={promptId} className="mt-1 flex flex-wrap gap-x-3 text-xs">
      <span className="text-primary">{t(($) => $.settings.shortcuts.application.prompt)}</span>
      <span className="text-muted-foreground">{t(($) => $.settings.shortcuts.editorKeys.clearHint)}</span>
    </p>
  );

  return (
    <SettingsRow
      testId={testId}
      label={label}
      description={description}
      details={prompt}
      footer={question}
      control={
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            ref={captureRef}
            onKeyDown={recording ? capture : undefined}
            data-modal-escape-inner={recording ? "" : undefined}
            aria-describedby={recording ? cn(!taken && promptId, blocked && messageId) : undefined}
            aria-label={
              recording
                ? t(($) => $.settings.shortcuts.application.recordAriaLabel, { action: label })
                : t(($) => $.settings.shortcuts.application.editAriaLabel, {
                    action: label,
                    shortcut: keys.length > 0 ? keys.map(keyText).join(", ") : notSet,
                  })
            }
            onClick={() => {
              setRecording(true);
              setBlocked(null);
            }}
            className={cn(
              "rounded-md focus-visible:text-foreground focus-visible:[&_kbd]:border-primary",
              // The chip already has the focus border, and the usual fill would hide its text.
              recording && "focus-visible:bg-transparent",
            )}
          >
            {recording && (
              <RecordingChip
                label={blocked ? keyText(blocked.pressed.key) : t(($) => $.settings.shortcuts.application.recording)}
              />
            )}
            {!recording && keys.length > 0 && <KeyChips keys={keys} />}
            {!recording && keys.length === 0 && <span className="px-1 text-xs text-muted-foreground">{notSet}</span>}
          </button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t(($) => $.settings.shortcuts.application.resetAriaLabel, { action: label })}
            onClick={reset}
          >
            <RotateCcw data-icon="inline-start" />
          </Button>
        </div>
      }
    />
  );
}
