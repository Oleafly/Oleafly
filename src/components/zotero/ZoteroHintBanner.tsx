import { Settings2, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { InlineAlert } from "@/components/ui/inline-alert";
import { WorkspaceBannerButton } from "@/components/ui/workspace-banner";
import { zoteroHintText } from "@/lib/zotero/hint";
import { cn } from "@/lib/utils";
import { openIntegrationSettings } from "@/lib/open-integration-settings";
import { useZoteroLibraryStore } from "@/store/zotero-library";

export function ZoteroHintBanner({
  className,
  onOpenSettings,
}: Readonly<{ className?: string; onOpenSettings?: () => void }>) {
  const { t } = useTranslation("references");
  const status = useZoteroLibraryStore((state) => state.status);
  const text = zoteroHintText(status);
  if (!text) return null;
  return (
    <output data-testid="zotero-hint" className={cn("block", className)}>
      <InlineAlert
        tone="warning"
        bordered
        live={false}
        icon={TriangleAlert}
        className="rounded-lg py-1.5 pl-3"
        actions={
          <WorkspaceBannerButton
            tone="warning"
            onClick={() => {
              onOpenSettings?.();
              openIntegrationSettings("zotero");
            }}
          >
            <Settings2 aria-hidden className="size-3.5" />
            {t(($) => $.references.zotero.hint.action)}
          </WorkspaceBannerButton>
        }
      >
        {text}
      </InlineAlert>
    </output>
  );
}
