import { inSourceTable } from "@oleafly/editor";
import type { CopiedColumns, TableCommand, TableResult } from "@oleafly/editor/table-tools";
import { getEditorView } from "@/components/editor/cm/controller";
import { i18n } from "@/i18n";
import { readClipboardText, writeClipboardText } from "@/lib/clipboard";
import { notifyError, toast } from "@/lib/toast";

export type SourceTableAction = TableCommand | "copyColumn" | "cutColumn" | "pasteColumn";

export const TABLE_ACTION_GROUPS: readonly (readonly SourceTableAction[])[] = [
  ["rowAbove", "rowBelow", "moveRowUp", "moveRowDown", "deleteRow"],
  ["columnLeft", "columnRight", "moveColumnLeft", "moveColumnRight", "deleteColumn"],
  ["cutColumn", "copyColumn", "pasteColumn"],
  ["alignLeft", "alignCenter", "alignRight"],
  ["alignCells", "bordersBooktabs", "bordersAll", "bordersNone"],
];

let remembered: CopiedColumns | null = null;

export function cursorInTable(): boolean {
  const view = getEditorView();
  return view ? !view.state.readOnly && inSourceTable(view.state) : false;
}

function report(result: TableResult): void {
  if (!result.ok) toast.error(i18n.t(($) => $.editor.tableTools.problems[result.problem]));
}

export async function runTableAction(action: SourceTableAction): Promise<void> {
  const view = getEditorView();
  if (!view || view.state.readOnly) return;
  try {
    const tools = await import("@oleafly/editor/table-tools");
    if (action === "pasteColumn") {
      const text = await readClipboardText();
      if (text.trim()) report(tools.pasteColumns(view, text, remembered));
      else toast.error(i18n.t(($) => $.editor.tableTools.nothingToPaste));
      return;
    }
    if (action !== "copyColumn" && action !== "cutColumn") {
      report(tools.runTableCommand(view, action));
      return;
    }
    const { result, copied } = tools.copyColumns(view, action === "cutColumn");
    if (copied) {
      remembered = copied;
      await writeClipboardText(copied.text);
    }
    report(result);
  } catch (error) {
    notifyError("edit the table", error);
  }
}
