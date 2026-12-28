import { useTranslation } from "react-i18next";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { openFolderWithPicker } from "@/features/open-folder";
import { CHROME_GLASS, cn } from "@/lib/utils";
import { useOpenFolderFlowStore } from "@/store/open-folder-flow";
import { useShortcutKey } from "@/store/shortcuts";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { Spinner } from "@/components/ui/spinner";

export const TOOLBAR_BUTTON = cn(
  CHROME_GLASS,
  "size-10 rounded-2xl p-0 text-muted-foreground hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground dark:focus-visible:bg-focus",
);

export function OpenFolderButton() {
  const { t } = useTranslation(["library"]);
  const opening = useOpenFolderFlowStore((state) => state.opening);
  const keys = useShortcutKey("openFolder");
  return (
    <Tooltip label={t(($) => $.library.home.openFolder)} keys={keys}>
      <Button
        data-testid="open-folder-button"
        variant="ghost"
        size="icon"
        disabled={opening}
        aria-label={t(($) => $.library.home.openFolder)}
        aria-keyshortcuts={ariaKeyShortcuts(keys)}
        className={TOOLBAR_BUTTON}
        onClick={() => void openFolderWithPicker()}
      >
        {opening ? (
          <Spinner />
        ) : (
          <FolderOpen aria-hidden="true" className="size-4" />
        )}
      </Button>
    </Tooltip>
  );
}
