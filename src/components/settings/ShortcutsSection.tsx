import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { QuickCaptureSettings } from "@/components/settings/QuickCaptureSettings";
import { ResetToDefaults } from "@/components/settings/ResetToDefaults";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { KeyActionRow, KeyChips } from "@/components/settings/shortcuts/KeyActionRow";
import { KeyConflictNotice } from "@/components/settings/shortcuts/KeyConflictNotice";
import { KeymapProfileMenu } from "@/components/settings/shortcuts/KeymapProfileMenu";
import { builtInLabel } from "@/components/settings/shortcuts/key-labels";
import { useSettingsTab } from "@/components/settings/use-settings-tab";
import { SectionHeading } from "@/components/ui/section-heading";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  BUILT_IN_KEY_IDS,
  BUILT_IN_KEYS,
  type BuiltInKeyCategory,
  type BuiltInKeyId,
  type BuiltInKeyLanguage,
  builtInKeys,
} from "@/lib/built-in-keys";
import {
  BUILT_INS_WITH_AN_ACTION,
  editorActionKeysIn,
  takenEditorKeys,
  untakenBuiltInKeys,
} from "@/lib/editor-action-keys";
import { findKeyConflicts, type KeysInUse } from "@/lib/keymap-conflicts";
import { KEYMAP_PRESET_NAMES } from "@/lib/keymap-presets";
import { EDITOR_KEY_DEFINITIONS, EDITOR_KEY_GROUPS, type EditorKeyGroup, useEditorKeymapStore } from "@/store/editor-keymap";
import { useKeymapChanged, useKeymapProfileStore } from "@/store/keymap-profiles";
import { useSettingsStore } from "@/store/settings";
import { bindingKey, type ShortcutDefinition, shortcutDefinitionsInEffect, useShortcutStore } from "@/store/shortcuts";

const BUILT_IN_TABS: readonly BuiltInKeyCategory[] = ["editor", "codeIntelligence", "pdf", "notes"];
const SHORTCUT_TABS: readonly string[] = ["application", ...BUILT_IN_TABS];

const TAB_TEST_IDS: Readonly<Record<BuiltInKeyCategory, string>> = {
  editor: "shortcuts-tab-editor",
  codeIntelligence: "shortcuts-tab-code-intelligence",
  pdf: "shortcuts-tab-pdf",
  notes: "shortcuts-tab-notes",
};

function builtInIdsFor(category: BuiltInKeyCategory): BuiltInKeyId[] {
  return BUILT_IN_KEY_IDS.filter((id) => {
    const definition: { category: BuiltInKeyCategory; languages?: readonly BuiltInKeyLanguage[] } = BUILT_IN_KEYS[id];
    return (
      definition.category === category &&
      !definition.languages?.includes("markdown") &&
      !BUILT_INS_WITH_AN_ACTION.has(id)
    );
  });
}

// Only the source editor hands its fixed keys to a recorded one.
function shownBuiltInKeys(id: BuiltInKeyId, category: BuiltInKeyCategory, taken: ReadonlySet<string>): string[] {
  return category === "editor" || category === "codeIntelligence" ? untakenBuiltInKeys(id, taken) : builtInKeys(id);
}

function AppShortcutRows({
  definitions,
  inUse,
}: Readonly<{ definitions: readonly ShortcutDefinition[]; inUse: KeysInUse }>) {
  const { t } = useTranslation(["settings"]);
  return definitions.map(({ id }) => {
    const key = bindingKey(inUse.bindings[id]);
    return (
      <KeyActionRow
        key={id}
        action={{ kind: "app", id }}
        keys={key ? [key] : []}
        description={t(($) => $.settings.shortcuts.actions[id].description)}
        inUse={inUse}
        testId={`shortcut-row-${id}`}
      />
    );
  });
}

function EditorKeyRows({ inUse, taken }: Readonly<{ inUse: KeysInUse; taken: ReadonlySet<string> }>) {
  const { t } = useTranslation(["editor", "settings"]);
  const heading = (group: EditorKeyGroup) =>
    group === "math"
      ? t(($) => $.editor.toolbar.math)
      : t(($) => $.settings.shortcuts.editorKeys.groups[group]);
  return (
    <>
      <p className="text-xs text-muted-foreground">{t(($) => $.settings.shortcuts.editorKeys.intro)}</p>
      {EDITOR_KEY_GROUPS.map((group) => (
        <section key={group} aria-labelledby={`editor-keys-${group}`} className="flex flex-col gap-2 pt-2">
          <SectionHeading as="h3" id={`editor-keys-${group}`}>
            {heading(group)}
          </SectionHeading>
          {EDITOR_KEY_DEFINITIONS.filter((definition) => definition.group === group).map(({ id }) => (
            <KeyActionRow
              key={id}
              action={{ kind: "editor", id }}
              keys={editorActionKeysIn(id, inUse.keys, taken)}
              inUse={inUse}
              testId={`editor-key-row-${id}`}
            />
          ))}
        </section>
      ))}
    </>
  );
}

function BuiltInKeyRows({ category, taken }: Readonly<{ category: BuiltInKeyCategory; taken: ReadonlySet<string> }>) {
  return builtInIdsFor(category).map((id) => {
    const keys = shownBuiltInKeys(id, category, taken);
    return keys.length > 0 ? <SettingsRow key={id} label={builtInLabel(id)} control={<KeyChips keys={keys} />} /> : null;
  });
}

export function ShortcutsSection() {
  const { t } = useTranslation(["common", "settings"]);
  const [chosenTab, setTab] = useSettingsTab("shortcuts", "application", SHORTCUT_TABS);
  const notesEnabled = useSettingsStore((state) => state.notes);
  const bindings = useShortcutStore((state) => state.bindings);
  const keys = useEditorKeymapStore((state) => state.keys);
  const base = useKeymapProfileStore((state) => state.base);
  const changed = useKeymapChanged();
  const inUse = useMemo<KeysInUse>(
    () => ({ bindings, keys, inEffect: shortcutDefinitionsInEffect(notesEnabled) }),
    [bindings, keys, notesEnabled],
  );
  const conflicts = useMemo(() => findKeyConflicts(inUse), [inUse]);
  const taken = useMemo(() => takenEditorKeys(keys, [bindings.recompile, bindings.compileOnly]), [bindings, keys]);
  const categories = BUILT_IN_TABS.filter((category) => notesEnabled || category !== "notes");
  const tab = categories.find((category) => category === chosenTab) ?? "application";
  const forNotes = (definition: ShortcutDefinition) => definition.scope === "notes";

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t(($) => $.settings.shortcuts.intro)}</p>
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <div className="flex items-center gap-4">
          <TabsList scrollable>
            <TabsTrigger value="application" data-testid="shortcuts-tab-application">
              {t(($) => $.settings.shortcuts.tabs.application)}
            </TabsTrigger>
            {categories.map((category) => (
              <TabsTrigger key={category} value={category} data-testid={TAB_TEST_IDS[category]}>
                {t(($) => $.settings.shortcuts.categories[category])}
              </TabsTrigger>
            ))}
          </TabsList>
          <KeymapProfileMenu />
        </div>
        <KeyConflictNotice conflicts={conflicts} />
        <TabsContent value="application">
          <section className="flex flex-col gap-2" aria-labelledby="application-shortcuts">
            <h3 id="application-shortcuts" className="sr-only">
              {t(($) => $.settings.shortcuts.application.heading)}
            </h3>
            <AppShortcutRows definitions={inUse.inEffect.filter((definition) => !forNotes(definition))} inUse={inUse} />
          </section>
        </TabsContent>
        {categories.map((category) => (
          <TabsContent key={category} value={category}>
            <section className="flex flex-col gap-2" aria-labelledby={`shortcut-category-${category}`}>
              {category === "editor" && <EditorKeyRows inUse={inUse} taken={taken} />}
              {category === "notes" && <AppShortcutRows definitions={inUse.inEffect.filter(forNotes)} inUse={inUse} />}
              {category === "notes" && <QuickCaptureSettings />}
              <div className={category === "editor" ? "pt-2" : undefined}>
                <h3 id={`shortcut-category-${category}`} className="sr-only">
                  {t(($) => $.settings.shortcuts.categories[category])}
                </h3>
                <p className="text-xs text-muted-foreground">{t(($) => $.settings.shortcuts.builtIn.managed)}</p>
              </div>
              <BuiltInKeyRows category={category} taken={taken} />
            </section>
          </TabsContent>
        ))}
      </Tabs>
      <ResetToDefaults
        sectionName={t(($) => $.settings.shortcuts.reset.sectionName)}
        confirmationDescription={
          base === "oleafly"
            ? undefined
            : t(($) => $.settings.shortcuts.profiles.undoConfirm, { name: KEYMAP_PRESET_NAMES[base] })
        }
        onReset={() => useKeymapProfileStore.getState().reset()}
        changed={changed}
      />
    </div>
  );
}
