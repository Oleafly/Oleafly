import { createContext, useState } from "react";
import type { AttachmentMeta } from "@/store/chats";

export function attachmentKind(meta: AttachmentMeta) {
  if (meta.kind) return meta.kind;
  if (meta.mediaType.startsWith("image/")) return "image";
  if (meta.mediaType === "application/pdf") return "pdf";
  return "text";
}

export function galleryImages(lists: Iterable<readonly AttachmentMeta[] | undefined>): AttachmentMeta[] {
  const images: AttachmentMeta[] = [];
  for (const list of lists) {
    for (const meta of list ?? []) {
      if (meta.sha256 && attachmentKind(meta) === "image") images.push(meta);
    }
  }
  return images;
}

export const AttachmentGalleryContext = createContext<readonly AttachmentMeta[] | null>(null);

export function useGallery(count: number, start: number) {
  const [chosen, setChosen] = useState(start);
  const index = Math.min(chosen, count - 1);
  const nav =
    count > 1
      ? {
          position: index + 1,
          count,
          onPrevious: index > 0 ? () => setChosen(index - 1) : undefined,
          onNext: index < count - 1 ? () => setChosen(index + 1) : undefined,
        }
      : undefined;
  return { index, nav };
}
