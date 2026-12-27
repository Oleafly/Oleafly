import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { actionWithKeys, appKeyOwner } from "@/features/actions/key-bindings";
import { snippetWithKeys } from "@/features/snippets/key-bindings";
import { snippetName } from "@/features/snippets/records";
import type { ShortcutBinding } from "@/store/shortcuts";
import { KeysField } from "./KeysField";

export function ActionKeysField({ id, value, self, onChange }: Readonly<{ id: string; value: string; self: string; onChange: (keys: string) => void }>) {
  const { t } = useTranslation(["automation", "settings"]);
  const refusal = useCallback(
    (binding: ShortcutBinding) => {
      const snippet = snippetWithKeys(binding);
      const owner = appKeyOwner(binding) ?? (snippet ? snippetName(snippet) : null);
      if (owner === null) return null;
      return owner ? t(($) => $.settings.shortcuts.error.conflict, { action: owner }) : t(($) => $.automation.keys.reserved);
    },
    [t],
  );
  const remark = useCallback(
    (binding: ShortcutBinding) => {
      const action = actionWithKeys(binding, self);
      return action ? t(($) => $.automation.keys.usedByAction, { name: action.name }) : null;
    },
    [self, t],
  );
  return <KeysField id={id} value={value} onChange={onChange} refusal={refusal} remark={remark} testId="action-keys" />;
}
