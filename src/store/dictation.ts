import { create } from "zustand";
import {
  AUTO_LANGUAGE,
  cancelDictationDownload,
  DEFAULT_MICROPHONE,
  DICTATION_MODELS,
  type DictationModelId,
  type DictationModelInfo,
  dictationModels,
  downloadDictationModel,
  removeDictationModel,
} from "@/lib/dictation";
import { readJson, writeJson } from "@/lib/local-storage";
import { logError } from "@/lib/log";
import { followStorage } from "@/lib/storage-sync";

export type DictationEnterAction = "insert" | "send";

export interface DictationPreferences {
  model: DictationModelId;
  language: string;
  device: string;
  enter: DictationEnterAction;
  hold: boolean;
}

export type SharedDictation = Omit<DictationPreferences, "device">;

export const DICTATION_ENTER_ACTIONS: readonly DictationEnterAction[] = ["insert", "send"];

const KEY = "oleafly.dictation";

export const DEFAULT_DICTATION: DictationPreferences = {
  model: "base",
  language: AUTO_LANGUAGE,
  device: DEFAULT_MICROPHONE,
  enter: "insert",
  hold: false,
};

function text(value: unknown, fallback: string): string {
  return typeof value === "string" && value !== "" ? value : fallback;
}

function parse(value: unknown): DictationPreferences {
  const saved = (value && typeof value === "object" ? value : {}) as Partial<Record<keyof DictationPreferences, unknown>>;
  const model = DICTATION_MODELS.find((id) => id === saved.model) ?? DEFAULT_DICTATION.model;
  return {
    model,
    language: text(saved.language, DEFAULT_DICTATION.language),
    device: text(saved.device, DEFAULT_DICTATION.device),
    enter: saved.enter === "send" ? "send" : "insert",
    hold: saved.hold === true,
  };
}

function load(): DictationPreferences {
  return readJson(KEY, DEFAULT_DICTATION, parse);
}

function preferences(state: DictationPreferences): DictationPreferences {
  return { model: state.model, language: state.language, device: state.device, enter: state.enter, hold: state.hold };
}

interface DictationState extends DictationPreferences {
  models: DictationModelInfo[] | null;
  progress: Partial<Record<DictationModelId, number>>;
  failures: Partial<Record<DictationModelId, string>>;
  setPreference(patch: Partial<DictationPreferences>): void;
  refreshModels(): Promise<void>;
  download(model: DictationModelId): Promise<boolean>;
  cancelDownload(model: DictationModelId): void;
  remove(model: DictationModelId): Promise<void>;
}

function without<T>(record: Partial<Record<DictationModelId, T>>, model: DictationModelId) {
  const next = { ...record };
  delete next[model];
  return next;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const useDictationStore = create<DictationState>((set, get) => ({
  ...load(),
  models: null,
  progress: {},
  failures: {},
  setPreference: (patch) => {
    const next = { ...preferences(get()), ...patch };
    writeJson(KEY, next);
    set(next);
  },
  refreshModels: async () => {
    try {
      set({ models: await dictationModels() });
    } catch (error) {
      void logError("list dictation models", error);
    }
  },
  download: async (model) => {
    if (get().progress[model] !== undefined) return false;
    set((state) => ({ progress: { ...state.progress, [model]: 0 }, failures: without(state.failures, model) }));
    try {
      return await downloadDictationModel(model, ({ receivedBytes, totalBytes }) => {
        if (totalBytes > 0) set((state) => ({ progress: { ...state.progress, [model]: receivedBytes / totalBytes } }));
      });
    } catch (error) {
      set((state) => ({ failures: { ...state.failures, [model]: message(error) } }));
      return false;
    } finally {
      set((state) => ({ progress: without(state.progress, model) }));
      await get().refreshModels();
    }
  },
  cancelDownload: (model) => {
    cancelDictationDownload(model).catch((error: unknown) => void logError("cancel a dictation model download", error));
  },
  remove: async (model) => {
    try {
      await removeDictationModel(model);
    } catch (error) {
      set((state) => ({ failures: { ...state.failures, [model]: message(error) } }));
    }
    await get().refreshModels();
  },
}));

followStorage([KEY], () => useDictationStore.setState(load()));
