import type { Action, ActionRecord } from "@oleafly/actions";
import { create } from "zustand";
import { useSettingsStore } from "@/store/settings";

export interface ActionDraft {
  record: ActionRecord | null;
  start: Partial<Action>;
  serial: number;
}

interface AutomationSettings {
  tab: "snippets" | "actions";
  draft: ActionDraft | null;
  importing: boolean;
  unsaved: boolean;
  leaving: (() => void) | null;
}

export const useAutomationSettings = create<AutomationSettings>(() => ({ tab: "snippets", draft: null, importing: false, unsaved: false, leaving: null }));

export const closeActionEditor = (): void => useAutomationSettings.setState({ draft: null, unsaved: false, leaving: null });

export function leaveActionEditor(then: () => void = () => {}): void {
  const { draft, unsaved } = useAutomationSettings.getState();
  const go = () => {
    closeActionEditor();
    then();
  };
  if (draft && unsaved) useAutomationSettings.setState({ leaving: go });
  else go();
}

function open(patch: Partial<AutomationSettings>): void {
  leaveActionEditor(() => {
    useAutomationSettings.setState({ importing: false, tab: "actions", ...patch });
    useSettingsStore.getState().openSettingsAt("snippets");
  });
}

export const openActionSettings = (): void => open({});
export const openActionImport = (): void => open({ importing: true });
let drafts = 0;

export const editActionRecord = (record: ActionRecord): void => open({ draft: { record, start: record, serial: ++drafts } });
export const newAction = (start: Partial<Pick<Action, "name" | "steps" | "group">> = {}): void => open({ draft: { record: null, start, serial: ++drafts } });
