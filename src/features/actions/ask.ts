import type { ActionRecord, Question, Step } from "@oleafly/actions";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { create } from "zustand";
import { logError } from "@/lib/log";
import { useSettingsStore } from "@/store/settings";
import type { RunContext } from "./context";

/** Why a run asks before it starts programs. */
export type ApprovalReason = "project" | "changed" | "always" | "confirm" | "values" | "once";

export interface AskRequest {
  action: Pick<ActionRecord, "name" | "icon" | "labels" | "source">;
  steps: readonly Step[];
  questions: readonly Question[];
  context: RunContext;
  answers: Readonly<Record<string, string>>;
  /** Set when the user has to look at the commands first. */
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
  /** Says why the text shows here instead of where the action wanted it. */
  note: string;
}

interface AskStore {
  /** Counts the questions, so each one starts with its own answers. */
  asked: number;
  request: AskRequest | null;
  settle: ((answer: AskAnswer | null) => void) | null;
  /** Name of the action that waits for a trusted folder. */
  trust: { name: string; settle: (trusted: boolean) => void } | null;
  result: ActionResult | null;
}

export const useAskStore = create<AskStore>(() => ({ asked: 0, request: null, settle: null, trust: null, result: null }));

/** The command palette would lie over the question, and a shortcut can come from the PDF's own window. */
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
