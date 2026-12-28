import type { ActionRecord, Question, Step } from "@oleafly/actions";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { create } from "zustand";
import { logError } from "@/lib/log";
import { useSettingsStore } from "@/store/settings";
import type { RunContext } from "./context";

export type ApprovalReason = "project" | "changed" | "always" | "confirm" | "values" | "once";

export interface AskRequest {
  action: Pick<ActionRecord, "name" | "icon" | "labels" | "source">;
  steps: readonly Step[];
  questions: readonly Question[];
  context: RunContext;
  answers: Readonly<Record<string, string>>;
  reason: ApprovalReason | null;
}

export interface AskAnswer {
  answers: Record<string, string>;
  remember: boolean;
}

export interface ActionResult {
  name: string;
  icon: string;
  text: string;
  note: string;
}

interface AskStore {
  asked: number;
  request: AskRequest | null;
  settle: ((answer: AskAnswer | null) => void) | null;
  trust: { name: string; settle: (trusted: boolean) => void } | null;
  result: ActionResult | null;
}

export const useAskStore = create<AskStore>(() => ({ asked: 0, request: null, settle: null, trust: null, result: null }));

function comeForward(): void {
  useSettingsStore.getState().setPaletteOpen(false);
  if (isTauri() && !document.hasFocus()) getCurrentWindow().setFocus().catch((error: unknown) => void logError("show an action's question", error));
}

export function askToRun(request: AskRequest): Promise<AskAnswer | null> {
  useAskStore.getState().settle?.(null);
  comeForward();
  return new Promise((resolve) => {
    useAskStore.setState({
      asked: useAskStore.getState().asked + 1,
      request,
      settle: (answer) => {
        useAskStore.setState({ request: null, settle: null });
        resolve(answer);
      },
    });
  });
}

export function askForTrust(name: string): Promise<boolean> {
  useAskStore.getState().trust?.settle(false);
  comeForward();
  return new Promise((resolve) => {
    useAskStore.setState({
      trust: {
        name,
        settle: (trusted) => {
          useAskStore.setState({ trust: null });
          resolve(trusted);
        },
      },
    });
  });
}

export function showResult(result: ActionResult): void {
  comeForward();
  useAskStore.setState({ result });
}

export const closeResult = (): void => useAskStore.setState({ result: null });

export function closeAllAsks(): void {
  const { settle, trust } = useAskStore.getState();
  settle?.(null);
  trust?.settle(false);
  closeResult();
}
