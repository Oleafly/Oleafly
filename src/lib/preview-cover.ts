import { invoke } from "@tauri-apps/api/core";
import { modalCoordinator } from "@oleafly/templates/modal-coordinator";
import { watchFloatingLayers } from "@/components/ui/floating-layers";
import { usePreviewDetachedStore } from "@/store/preview-detached";

export function followModalLayers(): () => void {
  let sent: boolean | null = null;
  let layered = false;
  let offLayers: (() => void) | null = null;
  const detached = () => usePreviewDetachedStore.getState().projectId !== null;
  const sync = () => {
    const covered = (modalCoordinator.size() > 0 || layered) && detached();
    if (covered === sent) return;
    sent = covered;
    invoke("preview_owner_covered", { covered }).catch(() => {});
  };
  const followLayers = () => {
    if (typeof document === "undefined") return;
    if (detached() && !offLayers) {
      offLayers = watchFloatingLayers((open) => {
        layered = open;
        sync();
      });
    } else if (!detached() && offLayers) {
      offLayers();
      offLayers = null;
      layered = false;
    }
  };
  const offModal = modalCoordinator.subscribe(sync);
  const offDetached = usePreviewDetachedStore.subscribe(() => {
    followLayers();
    sync();
  });
  followLayers();
  sync();
  return () => {
    offModal();
    offDetached();
    offLayers?.();
    offLayers = null;
    if (sent) invoke("preview_owner_covered", { covered: false }).catch(() => {});
  };
}
