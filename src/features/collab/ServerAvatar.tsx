import { Server } from "lucide-react";
import { COLOURFUL_QUILL, LeafLogo } from "@/components/layout/LeafLogo";
import { Avatar } from "@/components/ui/avatar";
import { OLEAFLY_SERVER } from "./default-server";
import { sameServer } from "./links/app-link";

export function ServerAvatar({
  url,
  id = url,
  name,
  imageUrl,
}: Readonly<{ url: string; id?: string; name: string; imageUrl?: string | null }>) {
  if (sameServer(url, OLEAFLY_SERVER.url)) {
    return (
      <span
        data-slot="avatar"
        data-testid="oleafly-server-avatar"
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-full border bg-background"
      >
        <LeafLogo className="size-5" colours={COLOURFUL_QUILL} />
      </span>
    );
  }
  return <Avatar person={{ id, name, imageUrl }} size="md" fallbackIcon={<Server />} />;
}
