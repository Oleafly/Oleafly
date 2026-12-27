import { Braces, Download, FileSearch, ListTree, Plus, RotateCcw, Settings2, Workflow } from "lucide-react";
import { type AppContext, type CommandContribution, registerCommand } from "@oleafly/registry";
import { newAction, openActionImport, openActionSettings } from "@/features/actions/open-settings";
import { i18n } from "@/i18n";
import { logError } from "@/lib/log";
import { projectCovered } from "@/lib/project-covered";
import { useSettingsStore } from "@/store/settings";
import { shortcutKey } from "@/store/shortcuts";

const actions = () => i18n.t(($) => $.shell.actions.label);
const inProject = (ctx: AppContext) => ctx.projectId !== null && !projectCovered();

/** The ways into the palette's own lists come first. */
export function registerActionCommands() {
  const palette = (command: Omit<CommandContribution, "surfaces" | "group">) => registerCommand({ group: actions, when: inProject, ...command, surfaces: ["palette"] });

  palette({
    id: "actions.search",
    page: "actions",
    label: () => i18n.t(($) => $.shell.actions.searchActions),
    icon: () => <Workflow className="size-4" />,
    slash: ["actions", "run"],
    order: -8,
    run: () => {},
  });
  palette({
    id: "actions.snippets",
    page: "snippets",
    label: () => i18n.t(($) => $.shell.actions.searchSnippets),
    icon: () => <Braces className="size-4" />,
    slash: ["snippets"],
    order: -7,
    run: () => {},
  });
  palette({
    id: "actions.log",
    page: "runs",
    label: () => i18n.t(($) => $.shell.actions.log),
    icon: () => <ListTree className="size-4" />,
    slash: ["log", "output"],
    order: -6,
    run: () => useSettingsStore.getState().showActionOutput(),
  });
  palette({
    id: "actions.files",
    page: "files",
    label: () => i18n.t(($) => $.shell.actions.files),
    icon: () => <FileSearch className="size-4" />,
    slash: ["files"],
    order: -5,
    run: () => {},
  });
  palette({
    id: "actions.again",
    label: () => i18n.t(($) => $.shell.actions.runLast),
    icon: () => <RotateCcw className="size-4" />,
    keys: () => shortcutKey("runLastAction"),
    order: -4,
    run: () => void import("@/features/actions/runner").then((runner) => runner.runLastAgain()).catch((error: unknown) => void logError("run the last action", error)),
  });
  palette({
    id: "actions.new",
    label: () => i18n.t(($) => $.shell.actions.newAction),
    icon: () => <Plus className="size-4" />,
    when: () => true,
    order: 113,
    run: () => newAction(),
  });
  palette({
    id: "actions.import",
    label: () => i18n.t(($) => $.shell.actions.importActions),
    keywords: "texmaker texstudio latex workshop",
    icon: () => <Download className="size-4" />,
    when: () => true,
    order: 114,
    run: openActionImport,
  });
  palette({
    id: "actions.manage",
    label: () => i18n.t(($) => $.shell.actions.manage),
    icon: () => <Settings2 className="size-4" />,
    when: () => true,
    order: 115,
    run: openActionSettings,
  });
}
