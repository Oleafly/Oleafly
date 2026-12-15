import { Channel, invoke } from "@tauri-apps/api/core";
import { currentLocale } from "@/i18n";

export type DictationModelId = "base" | "small" | "large-v3-turbo";

export const DICTATION_MODELS: readonly DictationModelId[] = ["base", "small", "large-v3-turbo"];

export type DictationModelState = "missing" | "downloading" | "ready";

export interface DictationModelInfo {
  id: DictationModelId;
  bytes: number;
  state: DictationModelState;
}

export interface DictationStatus {
  supported: boolean;
  unsupported?: "system" | "processor" | null;
  privacySettings: boolean;
}

export interface DictationDevice {
  id: string;
  name: string;
}

export interface DictationDownloadProgress {
  phase: "downloading" | "verifying" | "extracting" | "done";
  receivedBytes: number;
  totalBytes: number;
}

export type DictationEvent =
  | { kind: "level"; level: number; elapsedMs: number }
  | { kind: "limit" }
  | { kind: "interrupted"; message: string }
  | { kind: "transcribing"; chunk: number; chunks: number }
  | { kind: "partial"; text: string };

export type DictationFailure =
  | { code: "microphoneDenied" }
  | { code: "noMicrophone" }
  | { code: "modelMissing"; model: DictationModelId; bytes: number }
  | { code: "busy" }
  | { code: "notRecording" }
  | { code: "cancelled" }
  | { code: "failed"; message: string };

export const AUTO_LANGUAGE = "auto";

export const DEFAULT_MICROPHONE = "default";

export interface DictationOptions {
  model: DictationModelId;
  device: string;
  language: string;
}

const FAILURE_CODES = new Set(["microphoneDenied", "noMicrophone", "modelMissing", "busy", "notRecording", "cancelled", "failed"]);

export function dictationFailure(error: unknown): DictationFailure {
  if (error && typeof error === "object" && FAILURE_CODES.has(String((error as { code?: unknown }).code))) {
    return error as DictationFailure;
  }
  return { code: "failed", message: error instanceof Error ? error.message : String(error) };
}

const UNSUPPORTED: DictationStatus = { supported: false, privacySettings: false };
let status: Promise<DictationStatus> | null = null;

export function dictationStatus(): Promise<DictationStatus> {
  status ??= invoke<DictationStatus>("dictation_status").catch(() => UNSUPPORTED);
  return status;
}

export const dictationModels = () => invoke<DictationModelInfo[]>("dictation_models");

export async function downloadDictationModel(
  model: DictationModelId,
  onProgress: (progress: DictationDownloadProgress) => void,
): Promise<boolean> {
  const channel = new Channel<DictationDownloadProgress>();
  channel.onmessage = onProgress;
  try {
    return await invoke<boolean>("dictation_download_model", { model, onProgress: channel });
  } finally {
    channel.onmessage = () => {};
  }
}

export const cancelDictationDownload = (model: DictationModelId) =>
  invoke<void>("dictation_cancel_download", { model });

export const removeDictationModel = (model: DictationModelId) => invoke<void>("dictation_remove_model", { model });

export const dictationDevices = () => invoke<DictationDevice[]>("dictation_devices");

const WHISPER_NAMES: Readonly<Record<string, string>> = { nb: "no" };

function interfaceLanguage(): string | null {
  const base = currentLocale().split("-")[0].toLowerCase();
  const code = WHISPER_NAMES[base] ?? base;
  return WHISPER_LANGUAGES.includes(code) ? code : null;
}

export async function startDictation(
  options: DictationOptions,
  onEvent: (event: DictationEvent) => void,
): Promise<() => void> {
  const channel = new Channel<DictationEvent>();
  channel.onmessage = onEvent;
  const detach = () => {
    channel.onmessage = () => {};
  };
  try {
    await invoke<void>("dictation_start", {
      model: options.model,
      device: options.device === DEFAULT_MICROPHONE ? null : options.device,
      language: options.language === AUTO_LANGUAGE ? null : options.language,
      fallbackLanguage: interfaceLanguage(),
      onEvent: channel,
    });
  } catch (error) {
    detach();
    throw error;
  }
  return detach;
}

export const stopDictation = () => invoke<string>("dictation_stop");

export const cancelDictation = () => invoke<void>("dictation_cancel");

export const openMicrophonePrivacySettings = () => invoke<void>("dictation_open_privacy_settings");

export const WHISPER_LANGUAGES: readonly string[] = [
  "en", "zh", "de", "es", "ru", "ko", "fr", "ja", "pt", "tr", "pl", "ca", "nl", "ar", "sv", "it", "id", "hi", "fi", "vi",
  "he", "uk", "el", "ms", "cs", "ro", "da", "hu", "ta", "no", "th", "ur", "hr", "bg", "lt", "la", "mi", "ml", "cy", "sk",
  "te", "fa", "lv", "bn", "sr", "az", "sl", "kn", "et", "mk", "br", "eu", "is", "hy", "ne", "mn", "bs", "kk", "sq", "sw",
  "gl", "mr", "pa", "si", "km", "sn", "yo", "so", "af", "oc", "ka", "be", "tg", "sd", "gu", "am", "yi", "lo", "uz", "fo",
  "ht", "ps", "tk", "nn", "mt", "sa", "lb", "my", "bo", "tl", "mg", "as", "tt", "haw", "ln", "ha", "ba", "jw", "su", "yue",
];

const DISPLAY_CODES: Readonly<Record<string, string>> = { jw: "jv" };

export function whisperLanguageName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale, "en"], { type: "language" }).of(DISPLAY_CODES[code] ?? code) ?? code;
  } catch {
    return code;
  }
}

export function formatDictationTime(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function modelMegabytes(bytes: number): number {
  return Math.round(bytes / 1024 / 1024);
}

interface DictationTarget {
  start(): void;
  finish(): void;
  shell(): HTMLElement | null;
}

const PENDING_MS = 5_000;
const RETRY_MS = 100;
const targets = new Map<string, DictationTarget>();
let lastActive: string | null = null;
let started: DictationTarget | null = null;
let pendingUntil = 0;
let retrying = false;

function shown(target: DictationTarget): boolean {
  const shell = target.shell();
  return Boolean(shell?.isConnected) && shell?.checkVisibility?.() !== false;
}

function chosenTarget(): DictationTarget | null {
  const focused = document.activeElement;
  for (const target of targets.values()) {
    if (focused && target.shell()?.contains(focused) && shown(target)) return target;
  }
  const recent = lastActive ? targets.get(lastActive) : undefined;
  if (recent && shown(recent)) return recent;
  for (const target of targets.values()) if (shown(target)) return target;
  return null;
}

export function registerDictationTarget(id: string, target: DictationTarget): () => void {
  targets.set(id, target);
  return () => {
    if (targets.get(id) === target) targets.delete(id);
    if (lastActive === id) lastActive = null;
  };
}

export function markDictationTarget(id: string): void {
  lastActive = id;
}

function startChosen(): boolean {
  const target = chosenTarget();
  if (!target) return false;
  pendingUntil = 0;
  started = target;
  target.start();
  return true;
}

function retryPending() {
  if (pendingUntil <= Date.now() || startChosen()) {
    retrying = false;
    return;
  }
  setTimeout(retryPending, RETRY_MS);
}

export function releaseDictation(): void {
  pendingUntil = 0;
  const target = started;
  started = null;
  target?.finish();
}

export function requestDictation(): boolean {
  if (startChosen()) return true;
  pendingUntil = Date.now() + PENDING_MS;
  if (!retrying) {
    retrying = true;
    setTimeout(retryPending, RETRY_MS);
  }
  return false;
}
