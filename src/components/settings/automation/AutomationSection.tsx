import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { SnippetsSection } from "@/components/settings/snippets/SnippetsSection";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAutomationSettings } from "@/features/actions/open-settings";
import { startLoadingActions } from "@/features/actions/store";
import { useSnippetStore } from "@/features/snippets/store";
import { ActionEditor } from "./ActionEditor";
import { ActionLibrary } from "./ActionLibrary";
import { ImportActionsDialog } from "./ImportActionsDialog";

export function AutomationSection() {
  const { t } = useTranslation(["automation"]);
  const tab = useAutomationSettings((state) => state.tab);
  const draft = useAutomationSettings((state) => state.draft);
  useEffect(() => {
    startLoadingActions();
    void useSnippetStore.getState().load();
  }, []);
  if (draft) return <ActionEditor key={draft.serial} from={draft} />;
  return (
    <>
      <Tabs value={tab} onValueChange={(value) => useAutomationSettings.setState({ tab: value === "actions" ? "actions" : "snippets" })} className="space-y-4">
        <TabsList>
          <TabsTrigger value="snippets">{t(($) => $.automation.settings.snippetsTab)}</TabsTrigger>
          <TabsTrigger value="actions">{t(($) => $.automation.settings.actionsTab)}</TabsTrigger>
        </TabsList>
        <TabsContent value="snippets">
          <SnippetsSection />
        </TabsContent>
        <TabsContent value="actions">
          <ActionLibrary />
        </TabsContent>
      </Tabs>
      <ImportActionsDialog />
    </>
  );
}
