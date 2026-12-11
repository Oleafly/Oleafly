import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { useTauriSubscription, useWindowEvent } from "@/hooks/use-tauri-event";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { cancelQuitFlush, confirmQuitFlush, reloadViews } from "@/lib/tauri";
import { cancelWindowClose, confirmWindowClose } from "@/lib/tauri-windows";
import { logError } from "@/lib/log";
import { lazy } from "@/lib/preloadable";
import { notifyError } from "@/lib/toast";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { registerProjectLeaveGuard } from "@/lib/project-leave-guards";
import type { TerminalStopReason } from "@/lib/terminal-lifecycle";
import { registerUpdateInstallGuard } from "@/lib/update-install-guard";
import {
  answerQuitRequest,
  claimQuitRequests,
  flushForQuitWithDeadline,
  QUIT_FLUSH_REQUESTED,
  WINDOW_CLOSE_REQUESTED,
} from "@/lib/quit-flush";

function stay(action: LeaveAction, scope: string) {
  const cancel = action === "close" ? cancelWindowClose : cancelQuitFlush;
  return cancel().catch((cancelError) => logError(scope, cancelError));
}

const RELOAD_VIEWS_REQUESTED = "menu://reload-views";

type LeaveAction = "quit" | "restart" | "reload" | "close";

function actionFor(restart: boolean): LeaveAction {
  return restart ? "restart" : "quit";
}

const TerminalPrompts = lazy(() =>
  import("@/components/dock/TerminalPrompts").then((module) => ({ default: module.TerminalPrompts })),
);

async function leave(action: LeaveAction): Promise<void> {
  if (action === "reload") await reloadViews();
  else if (action === "close") await confirmWindowClose();
  else await confirmQuitFlush(action === "restart");
}

export function QuitGuard() {
  const { t } = useTranslation(["shell"]);
  const [failure, setFailure] = useState<{ message: string; action: LeaveAction } | null>(null);
  const [installing, setInstalling] = useState(false);
  const [prompting, setPrompting] = useState(false);
  const installingRef = useRef(false);
  const native = isTauri();
  const guardInstalls = useCallback(
    () =>
      registerUpdateInstallGuard((busy) => {
        installingRef.current = busy;
        setInstalling(busy);
      }),
    [],
  );
  useTauriSubscription(native ? guardInstalls : null, "prepare updates");

  useEffect(() => (native ? claimQuitRequests() : undefined), [native]);

  const terminalsMayStop = useCallback(async (reason: TerminalStopReason, projectId?: string): Promise<boolean> => {
    try {
      const { confirmStopTerminals } = await import("@/lib/terminal-lifecycle");
      return await confirmStopTerminals({ reason, projectId, mountPrompts: () => setPrompting(true) });
    } catch (error) {
      void logError("ask about running terminals", error);
      return true;
    }
  }, []);

  useEffect(
    () =>
      native
        ? registerProjectLeaveGuard(({ reason, projectId }) =>
            reason === "close" ? terminalsMayStop("close-project", projectId) : Promise.resolve(true),
          )
        : undefined,
    [native, terminalsMayStop],
  );

  const leaveOnceTerminalsMayStop = async (action: LeaveAction) => {
    if (action === "reload" || (await terminalsMayStop(action === "close" ? "close-project" : action))) await leave(action);
    else await stay(action, "stay for running terminals");
  };

  const saveThenLeave = (action: LeaveAction) =>
    answerQuitRequest(() =>
      flushForQuitWithDeadline()
        .then(() => leaveOnceTerminalsMayStop(action))
        .catch(async (error: unknown) => {
          setFailure({
            message: error instanceof Error ? error.message : String(error),
            action,
          });
          if (action !== "reload") await stay(action, "hold quit after failed save");
        }),
    );

  useWindowEvent<boolean>(
    QUIT_FLUSH_REQUESTED,
    (payload) => {
      if (installingRef.current) return;
      saveThenLeave(actionFor(payload === true));
    },
    native,
  );

  useWindowEvent(
    WINDOW_CLOSE_REQUESTED,
    () => {
      if (installingRef.current) return;
      saveThenLeave("close");
    },
    native,
  );

  useWindowEvent(
    RELOAD_VIEWS_REQUESTED,
    () => {
      if (installingRef.current) return;
      saveThenLeave("reload");
    },
    native,
  );

  const reason = failure?.message ?? "";
  const failureCopy = {
    quit: {
      description: t(($) => $.shell.quitGuard.failure.descriptionQuit, { reason }),
      confirm: t(($) => $.shell.quitGuard.failure.quitAnyway),
    },
    restart: {
      description: t(($) => $.shell.quitGuard.failure.descriptionRestart, { reason }),
      confirm: t(($) => $.shell.quitGuard.failure.restartAnyway),
    },
    reload: {
      description: t(($) => $.shell.quitGuard.failure.descriptionReload, { reason }),
      confirm: t(($) => $.shell.quitGuard.failure.reloadAnyway),
    },
    close: {
      description: t(($) => $.shell.quitGuard.failure.descriptionClose, { reason }),
      confirm: t(($) => $.shell.quitGuard.failure.closeAnyway),
    },
  }[failure?.action ?? "quit"];

  return (
    <>
    {prompting && (
      <Suspense fallback={null}>
        <TerminalPrompts />
      </Suspense>
    )}
    <Dialog open={installing}>
      <DialogContent closeDisabled onEscapeKeyDown={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}>
        <DialogTitle>{t(($) => $.shell.quitGuard.installing.title)}</DialogTitle>
        <DialogDescription>{t(($) => $.shell.quitGuard.installing.description)}</DialogDescription>
      </DialogContent>
    </Dialog>
    <ConfirmationDialog
      open={failure !== null}
      title={t(($) => $.shell.quitGuard.failure.title)}
      description={failureCopy.description}
      confirmLabel={failureCopy.confirm}
      cancelLabel={t(($) => $.shell.quitGuard.failure.stay)}
      destructive
      onConfirm={() => {
        const action = failure?.action ?? "quit";
        setFailure(null);
        void leaveOnceTerminalsMayStop(action).catch((error) =>
          notifyError(`${action} anyway`, error),
        );
      }}
      onCancel={() => {
        const action = failure?.action ?? "quit";
        setFailure(null);
        if (action === "reload") return;
        void stay(action, "stay after failed save");
      }}
    />
    </>
  );
}
