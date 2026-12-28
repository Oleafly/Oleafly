import type { SnippetRecord } from "@oleafly/snippets";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { KeysField } from "@/components/settings/automation/KeysField";
import { keysKeptBy, keysTakenFrom } from "@/features/snippets/key-bindings";
import { snippetName } from "@/features/snippets/records";
import { rivalForKeys } from "@/features/snippets/rival-keys";
import type { ShortcutBinding } from "@/store/shortcuts";

/** `scope` is the snippet as it would be saved. It says where the shortcut works, so what it shares keys with. */
export function SnippetKeysField({
  id,
  value,
  scope,
  onChange,
}: Readonly<{ id: string; value: string; scope: SnippetRecord; onChange: (keys: string) => void }>) {
  const { t } = useTranslation(["automation", "settings"]);
  const refusal = useCallback(
    (binding: ShortcutBinding) => {
      const owner = keysKeptBy(binding);
      if (owner === null) return null;
      return owner ? t(($) => $.settings.shortcuts.error.conflict, { action: owner }) : t(($) => $.automation.keys.reserved);
    },
    [t],
  );
  const remark = useCallback(
    (binding: ShortcutBinding) => {
      const rival = rivalForKeys(scope, binding);
      if (rival) return t(($) => $.automation.keys.usedBySnippet, { name: snippetName(rival) });
      const replaced = keysTakenFrom(binding, scope.languages);
      return replaced ? t(($) => $.automation.keys.replaces, { action: replaced }) : null;
    },
    [scope, t],
  );
  return <KeysField id={id} value={value} onChange={onChange} refusal={refusal} remark={remark} testId="snippet-keys" />;
}
