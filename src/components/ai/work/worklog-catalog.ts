import worklog from "@/i18n/locales/en/worklog.json" with { type: "json" };
import { i18n, loadNamespace } from "@/i18n";
import { useCatalogUpdates } from "@/i18n/use-catalog-updates";
import { logError } from "@/lib/log";

function register() {
  if (!i18n.hasResourceBundle("en", "worklog")) i18n.addResourceBundle("en", "worklog", worklog, true, false);
  loadNamespace("worklog").catch((error: unknown) => void logError("load the work log strings", error));
}

if (i18n.isInitialized) register();
else i18n.on("initialized", register);

export function worklogCatalogStamp(): string {
  const language = i18n.language;
  return `${language}:${i18n.hasResourceBundle(language, "worklog")}`;
}

export function useWorklogCatalog(): string {
  useCatalogUpdates("worklog");
  return worklogCatalogStamp();
}
