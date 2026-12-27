import { sharesDocuments, type SnippetRecord } from "@oleafly/snippets";
import type { ShortcutBinding } from "@/store/shortcuts";
import { snippetWithKeys } from "./key-bindings";

/** Another snippet that these keys could mean in the same place. */
export function rivalForKeys(record: SnippetRecord, binding: ShortcutBinding): SnippetRecord | undefined {
  return snippetWithKeys(binding, (other) => !(other.id === record.id && other.collection === record.collection) && sharesDocuments(record, other));
}
