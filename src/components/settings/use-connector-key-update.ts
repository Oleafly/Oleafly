import { useState } from "react";
import { logError } from "@/lib/log";
import { setConnectorKey } from "@/lib/tauri";
import { toast } from "@/lib/toast";

export function useConnectorKeyUpdate(scope: string) {
  const [announcement, setAnnouncement] = useState("");

  const updateCredential = async (
    connector: string,
    value: string,
    setPending: (pending: boolean) => void,
    apply: () => void,
    doneMessage: string,
    failedMessage: string,
  ) => {
    setPending(true);
    setAnnouncement("");
    try {
      await setConnectorKey(connector, value);
      apply();
      setAnnouncement(doneMessage);
    } catch (error) {
      void logError(`${scope} ${connector}`, error);
      toast.error(failedMessage);
    } finally {
      setPending(false);
    }
  };

  return { announcement, updateCredential };
}
