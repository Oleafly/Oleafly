import { i18n } from "@/i18n";
import {
  PROOFREADING_LIMITS,
  PROOFREADING_PROTOCOL_VERSION,
  isProofreadingDictionaryRequest,
  isProofreadingSuggestResult,
  isProofreadingWorkerResponse,
  sameProofreadingIdentity,
  type ProofreadingInput,
  type ProofreadingResult,
  type ProofreadingSuggestion,
  type ProofreadingSurface,
  type ProofreadingWorkerRequest,
} from "@oleafly/editor";
import { useProofreadingStore } from "@/store/proofreading";
import { useSettingsStore } from "@/store/settings";
import { grammarSuppressionsFor } from "@/lib/dictionary";
import { readDictionary } from "@/lib/tauri";
import { logError } from "@/lib/log";
import {
  effectiveDictionaryLocale,
  isBundledDictionary,
  normalizeDictionaryLocale,
} from "./dictionary-catalog";
import { findingsSuppressedHere, wordsIgnoredHere } from "./ignored";
import { usesLanguageTool, withLanguageTool } from "./language-tool";
import "./actions";

type ProofreadingDocumentInput = Omit<
  ProofreadingInput,
  "identity" | "preferences"
> & {
  cacheKey?: string;
  identity: Omit<ProofreadingInput["identity"], "requestGeneration">;
  preferences: Omit<
    ProofreadingInput["preferences"],
    "dialect"
  > & {
    dialect?: ProofreadingInput["preferences"]["dialect"];
  };
};

interface WorkerLike {
  postMessage(message: ProofreadingWorkerRequest): void;
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<unknown>) => void,
  ): void;
  addEventListener(
    type: "error" | "messageerror",
    listener: (event: Event) => void,
  ): void;
  terminate(): void;
}

interface PendingRequest {
  request: ProofreadingInput & {
    requestId: number;
    protocolVersion: typeof PROOFREADING_PROTOCOL_VERSION;
    type: "proofread";
  };
  cacheKey: string;
  lane: string;
  resolve: (result: ProofreadingResult) => void;
  reject: (error: ProofreadingWorkerError) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface RetainedProofreading {
  cacheKey: string;
  projectId: string | null;
  path: string;
  text: string;
  mode: ProofreadingInput["mode"];
  result: ProofreadingResult;
}

class DictionaryDeliveryError extends Error {
  constructor(
    readonly locale: string,
    readonly cause: unknown,
  ) {
    super(`The ${locale} spelling dictionary could not be delivered.`);
    this.name = "DictionaryDeliveryError";
  }
}

export class ProofreadingWorkerError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ProofreadingWorkerError";
  }
}

interface PendingSuggestion {
  resolve: (suggestions: ProofreadingSuggestion[]) => void;
  timeout: ReturnType<typeof setTimeout>;
}

const MAX_DELIVERED_DICTIONARIES = 2;
const SUGGEST_TIMEOUT_MS = 20_000;
const MAX_REMEMBERED_SUGGESTIONS = 500;
const MIN_REQUEST_TIMEOUT_MS = 25_000;
const MAX_REQUEST_TIMEOUT_MS = 120_000;

/**
 * Keep short-document failure detection fast without killing valid
 * book-sized work. Harper and Hunspell both scale with document length, and a
 * combined pass performs both engines. The previous fixed 25-second deadline
 * routinely terminated supported near-500k documents on slower machines
 * before either engine could publish its result.
 */
function requestTimeoutMs(
  request: Pick<ProofreadingInput, "mode" | "text">,
): number {
  const millisecondsPerCharacter =
    request.mode === "combined" ? 0.2 : 0.12;
  return Math.min(
    MAX_REQUEST_TIMEOUT_MS,
    Math.max(
      MIN_REQUEST_TIMEOUT_MS,
      Math.ceil(
        MIN_REQUEST_TIMEOUT_MS +
          request.text.length * millisecondsPerCharacter,
      ),
    ),
  );
}

function laneFor(
  identity: Omit<
    ProofreadingInput["identity"],
    "requestGeneration"
  >,
): string {
  return `${identity.surface}\0${identity.projectId ?? ""}\0${identity.path}`;
}

const IDLE_WORKER_RELEASE_MS = 120_000;

class ProofreadingWorkerClient {
  private worker: WorkerLike | null = null;
  private idleRelease: ReturnType<typeof setTimeout> | null = null;
  private requestId = 0;
  private generation = 0;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly pendingByLane = new Map<string, number>();
  private readonly retained = new Map<
    ProofreadingSurface,
    RetainedProofreading
  >();
  private delivered: string[] = [];
  private heldByWorker = new Set<string>();
  private deliveries = new Map<string, Promise<void>>();
  private readonly pendingSuggestions = new Map<number, PendingSuggestion>();
  private readonly suggestions = new Map<
    string,
    Promise<ProofreadingSuggestion[]>
  >();

  suggest(
    word: string,
    locale: string,
  ): Promise<ProofreadingSuggestion[]> {
    const safeLocale = effectiveDictionaryLocale({ project: locale });
    if (
      word.length === 0 ||
      word.length > PROOFREADING_LIMITS.wordCharacters
    ) {
      return Promise.resolve([]);
    }
    const key = `${safeLocale}\0${word}`;
    const remembered = this.suggestions.get(key);
    if (remembered) {
      this.suggestions.delete(key);
      this.suggestions.set(key, remembered);
      return remembered;
    }
    const promise = this.requestSuggestions(word, safeLocale);
    this.suggestions.set(key, promise);
    while (this.suggestions.size > MAX_REMEMBERED_SUGGESTIONS) {
      const oldest = this.suggestions.keys().next();
      if (oldest.done) break;
      this.suggestions.delete(oldest.value);
    }
    void promise.then((result) => {
      if (result.length === 0 && this.suggestions.get(key) === promise) {
        this.suggestions.delete(key);
      }
    });
    return promise;
  }

  private requestSuggestions(
    word: string,
    locale: string,
  ): Promise<ProofreadingSuggestion[]> {
    this.holdWorker();
    let worker: WorkerLike;
    try {
      worker = this.ensureWorker();
    } catch {
      return Promise.resolve([]);
    }
    const requestId = ++this.requestId;
    return new Promise((resolve) => {
      const timeout = setTimeout(
        () => this.settleSuggestions(requestId, []),
        SUGGEST_TIMEOUT_MS,
      );
      this.pendingSuggestions.set(requestId, { resolve, timeout });
      const post = () => {
        if (!this.pendingSuggestions.has(requestId)) return;
        try {
          worker.postMessage({
            protocolVersion: PROOFREADING_PROTOCOL_VERSION,
            type: "suggest",
            requestId,
            locale,
            word,
          });
        } catch {
          this.settleSuggestions(requestId, []);
        }
      };
      if (!this.needsDictionaryDelivery(locale)) {
        post();
        return;
      }
      void this.deliverDictionary(worker, locale)
        .then(post)
        .catch(() => this.settleSuggestions(requestId, []));
    });
  }

  private settleSuggestions(
    requestId: number,
    suggestions: ProofreadingSuggestion[],
  ): void {
    const pending = this.pendingSuggestions.get(requestId);
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pendingSuggestions.delete(requestId);
    pending.resolve(suggestions);
    this.releaseWorkerWhenIdle();
  }

  private abandonSuggestions(): void {
    for (const requestId of Array.from(this.pendingSuggestions.keys())) {
      this.settleSuggestions(requestId, []);
    }
  }

  proofread(
    input: ProofreadingDocumentInput,
  ): Promise<ProofreadingResult> {
    const { cacheKey = "", ...workerInput } = input;
    const lane = laneFor(workerInput.identity);
    const { projectId, path } = workerInput.identity;
    const identity = {
      ...workerInput.identity,
      requestGeneration: ++this.generation,
    };
    const dictionaryLocale = effectiveDictionaryLocale({
      project: workerInput.preferences.dictionaryLocale,
      global: useSettingsStore.getState().dictionaryLocale,
    });
    const request = {
      protocolVersion: PROOFREADING_PROTOCOL_VERSION,
      type: "proofread" as const,
      requestId: ++this.requestId,
      ...workerInput,
      identity,
      ignoredWords: [...wordsIgnoredHere(projectId, path), ...workerInput.ignoredWords].slice(
        0,
        PROOFREADING_LIMITS.ignoredWords,
      ),
      suppressions: [
        ...findingsSuppressedHere(projectId, path),
        ...(workerInput.suppressions ?? grammarSuppressionsFor(projectId)),
      ].slice(0, PROOFREADING_LIMITS.suppressions),
      preferences: {
        ...workerInput.preferences,
        disabledRules:
          workerInput.preferences.disabledRules ??
          useSettingsStore.getState().harperDisabledRules,
        enabledRules:
          workerInput.preferences.enabledRules ??
          useSettingsStore.getState().harperEnabledRules,
        dialect:
          workerInput.preferences.dialect ??
          useSettingsStore.getState().grammarDialect,
        dictionaryLocale,
        ...(workerInput.mode !== "spelling" && usesLanguageTool(dictionaryLocale) ? { grammarElsewhere: true } : {}),
      },
    };

    this.holdWorker();
    this.supersedeLane(lane);
    useProofreadingStore.getState().begin(identity);

    let worker: WorkerLike;
    try {
      worker = this.ensureWorker();
    } catch {
      const error = new ProofreadingWorkerError(
        i18n.t(($) => $.core.proofreading.couldNotStart),
        "worker_unavailable",
        true,
      );
      useProofreadingStore.getState().fail(identity, error.message);
      return Promise.reject(error);
    }

    const deliverable = worker;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        const pending = this.pending.get(request.requestId);
        if (!pending) return;
        const error = new ProofreadingWorkerError(
          i18n.t(($) => $.core.proofreading.timedOut),
          "timeout",
          true,
        );
        this.rejectRequest(request.requestId, error);
        useProofreadingStore
          .getState()
          .fail(request.identity, error.message);
        this.failWorker(
          new ProofreadingWorkerError(
            i18n.t(($) => $.core.proofreading.restartedAfterTimeout),
            "worker_restarted",
            true,
          ),
        );
      }, requestTimeoutMs(request));
      this.pending.set(request.requestId, {
        request,
        cacheKey,
        lane,
        resolve,
        reject,
        timeout,
      });
      this.pendingByLane.set(lane, request.requestId);
      const locale = request.preferences.dictionaryLocale;
      if (!this.needsDictionaryDelivery(locale)) {
        this.postRequest(deliverable, request);
        return;
      }
      void this.deliverDictionary(deliverable, locale)
        .then(() => {
          if (this.pending.has(request.requestId)) {
            this.postRequest(deliverable, request);
          }
        })
        .catch((cause) => this.failDelivery(deliverable, request, cause));
    });
  }

  private needsDictionaryDelivery(locale: string | undefined): boolean {
    return (
      !!locale &&
      !isBundledDictionary(locale) &&
      !this.delivered.includes(locale)
    );
  }

  private postRequest(
    worker: WorkerLike,
    request: PendingRequest["request"],
  ): void {
    try {
      worker.postMessage(request);
    } catch {
      const error = new ProofreadingWorkerError(
        i18n.t(($) => $.core.proofreading.postFailed),
        "post_message_failed",
        true,
      );
      this.rejectRequest(request.requestId, error);
      useProofreadingStore.getState().fail(request.identity, error.message);
    }
  }

  private failDelivery(
    worker: WorkerLike,
    request: PendingRequest["request"],
    cause: unknown,
  ): void {
    if (!this.pending.has(request.requestId)) return;
    if (cause instanceof DictionaryDeliveryError) {
      this.postRequest(worker, request);
      return;
    }
    const error = new ProofreadingWorkerError(
      i18n.t(($) => $.core.proofreading.postFailed),
      "post_message_failed",
      true,
    );
    this.rejectRequest(request.requestId, error);
    useProofreadingStore.getState().fail(request.identity, error.message, "error");
  }

  private deliverDictionary(
    worker: WorkerLike,
    locale: string,
  ): Promise<void> {
    const inFlight = this.deliveries.get(locale);
    if (inFlight) return inFlight;
    const deliveries = this.deliveries;
    const delivery = this.readAndDeliverDictionary(worker, locale).finally(
      () => {
        if (deliveries.get(locale) === delivery) deliveries.delete(locale);
        this.releaseWorkerWhenIdle();
      },
    );
    deliveries.set(locale, delivery);
    return delivery;
  }

  private async readAndDeliverDictionary(
    worker: WorkerLike,
    locale: string,
  ): Promise<void> {
    let payload: { aff: Uint8Array; dic: Uint8Array };
    try {
      payload = await readDictionary(locale);
    } catch (cause) {
      throw new DictionaryDeliveryError(locale, cause);
    }
    if (this.worker !== worker) return;
    worker.postMessage({
      protocolVersion: PROOFREADING_PROTOCOL_VERSION,
      type: "dictionary",
      locale,
      aff: payload.aff,
      dic: payload.dic,
    });
    this.heldByWorker.add(locale);
    this.delivered = [
      ...this.delivered.filter((entry) => entry !== locale),
      locale,
    ].slice(-MAX_DELIVERED_DICTIONARIES);
  }

  forgetDictionary(locale: string): boolean {
    const safeLocale = normalizeDictionaryLocale(locale);
    for (const key of Array.from(this.suggestions.keys())) {
      if (key.startsWith(`${safeLocale}\0`)) this.suggestions.delete(key);
    }
    if (
      !this.heldByWorker.has(safeLocale) &&
      !this.deliveries.has(safeLocale)
    ) {
      return false;
    }
    this.delivered = this.delivered.filter((entry) => entry !== safeLocale);
    this.heldByWorker.delete(safeLocale);
    this.worker?.terminate();
    this.worker = null;
    this.abandonSuggestions();
    const restartError = new ProofreadingWorkerError(
      i18n.t(($) => $.core.proofreading.restarted),
      "worker_restarted",
      true,
    );
    for (const pending of Array.from(this.pending.values())) {
      this.rejectRequest(pending.request.requestId, restartError);
      useProofreadingStore
        .getState()
        .clear(
          pending.request.identity.surface,
          pending.request.identity.path,
        );
    }
    this.retained.clear();
    return true;
  }

  cancel(surface: ProofreadingSurface, path?: string) {
    try {
      this.worker?.postMessage({
        protocolVersion: PROOFREADING_PROTOCOL_VERSION,
        type: "cancel",
        surface,
        ...(path ? { path } : {}),
      });
    } catch (error) {
      void logError("cancel proofreading", error);
    }
    for (const [requestId, pending] of this.pending) {
      if (
        pending.request.identity.surface === surface &&
        (!path || pending.request.identity.path === path)
      ) {
        this.rejectRequest(
          requestId,
          new ProofreadingWorkerError(
            i18n.t(($) => $.core.proofreading.cancelled),
            "cancelled",
            true,
          ),
        );
      }
    }
    const retained = this.retained.get(surface);
    if (retained && (!path || retained.path === path)) {
      this.retained.delete(surface);
    }
    useProofreadingStore.getState().clear(surface, path);
  }

  retry(surface: ProofreadingSurface) {
    const status = useProofreadingStore.getState()[surface];
    if (
      status.phase !== "unavailable" &&
      status.phase !== "error" &&
      status.phase !== "partial"
    ) {
      return;
    }
    this.worker?.terminate();
    this.worker = null;
    this.abandonSuggestions();
    const restartError = new ProofreadingWorkerError(
      i18n.t(($) => $.core.proofreading.restarted),
      "worker_restarted",
      true,
    );
    for (const pending of this.pending.values()) {
      this.rejectRequest(pending.request.requestId, restartError);
      useProofreadingStore
        .getState()
        .clear(
          pending.request.identity.surface,
          pending.request.identity.path,
        );
    }
    this.retained.delete(surface);
    useProofreadingStore.getState().clear(surface);
  }

  dispose() {
    this.holdWorker();
    if (this.worker) {
      try {
        this.worker.postMessage({
          protocolVersion: PROOFREADING_PROTOCOL_VERSION,
          type: "dispose",
        });
      } catch {
        // Termination below is authoritative.
      }
      this.worker.terminate();
      this.worker = null;
    }
    this.abandonSuggestions();
    this.suggestions.clear();
    const error = new ProofreadingWorkerError(
      i18n.t(($) => $.core.proofreading.disposed),
      "disposed",
      false,
    );
    for (const requestId of this.pending.keys()) {
      this.rejectRequest(requestId, error);
    }
    this.retained.clear();
    useProofreadingStore.getState().clear("source");
    useProofreadingStore.getState().clear("visual");
    useProofreadingStore.getState().clear("notes");
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    this.delivered = [];
    this.heldByWorker = new Set();
    this.deliveries = new Map();
    const worker = new Worker(
      new URL("./proofreading.worker.ts", import.meta.url),
      {
        type: "module",
        name: "oleafly-proofreading",
      },
    );
    worker.addEventListener("message", (event) => {
      if (this.worker === worker) this.handleMessage(event);
    });
    const fatal = () => {
      if (this.worker !== worker) return;
      this.failWorker(
        new ProofreadingWorkerError(
          i18n.t(($) => $.core.proofreading.stopped),
          "worker_failed",
          true,
        ),
      );
    };
    worker.addEventListener("error", fatal);
    worker.addEventListener("messageerror", fatal);
    this.worker = worker;
    return worker;
  }

  private handleMessage(event: MessageEvent<unknown>) {
    if (isProofreadingDictionaryRequest(event.data)) {
      // Only read local packs. Opening a document must never start a download.
      const { locale, requestId } = event.data;
      const worker = this.worker;
      if (!worker) return;
      const unavailable = () => {
        if (this.worker === worker) worker.postMessage({
          protocolVersion: PROOFREADING_PROTOCOL_VERSION,
          type: "dictionary-unavailable",
          locale,
        });
      };
      if (!this.pending.has(requestId)) unavailable();
      else void this.deliverDictionary(worker, locale).catch(unavailable);
      return;
    }
    if (isProofreadingSuggestResult(event.data)) {
      this.settleSuggestions(event.data.requestId, event.data.suggestions);
      return;
    }
    if (!isProofreadingWorkerResponse(event.data)) {
      this.failWorker(
        new ProofreadingWorkerError(
          i18n.t(($) => $.core.proofreading.invalidResponse),
          "protocol_error",
          true,
        ),
      );
      return;
    }
    const pending = this.pending.get(event.data.requestId);
    if (!pending) return;
    if (
      !sameProofreadingIdentity(
        pending.request.identity,
        event.data.identity,
      )
    ) {
      this.failWorker(
        new ProofreadingWorkerError(
          i18n.t(($) => $.core.proofreading.staleResponse),
          "protocol_error",
          true,
        ),
      );
      return;
    }
    if (
      event.data.type === "result" &&
      event.data.diagnostics.some(
        (diagnostic) =>
          diagnostic.to > pending.request.text.length,
      )
    ) {
      this.failWorker(
        new ProofreadingWorkerError(
          i18n.t(($) => $.core.proofreading.outOfRangeDiagnostic),
          "protocol_error",
          true,
        ),
      );
      return;
    }
    if (event.data.type === "result" && event.data.prose) {
      const { requestId } = event.data;
      const live = () => this.pending.get(requestId) === pending;
      void withLanguageTool(pending.request, event.data, live).then((result) => {
        if (live()) this.complete(pending, result);
      });
      return;
    }
    if (event.data.type === "result") {
      this.complete(pending, event.data);
      return;
    }
    this.finishRequest(event.data.requestId);
    if (event.data.type === "error") {
      const error = new ProofreadingWorkerError(
        event.data.error.message,
        event.data.error.code,
        event.data.error.retryable,
      );
      useProofreadingStore
        .getState()
        .fail(
          event.data.identity,
          error.message,
          event.data.error.code === "initialization_failed"
            ? "unavailable"
            : "error",
          event.data.error.retryable,
          event.data.error.code === "initialization_failed" && !event.data.error.retryable
            ? pending.request.preferences.dictionaryLocale
            : undefined,
        );
      pending.reject(error);
    }
  }

  private complete(pending: PendingRequest, result: ProofreadingResult) {
    this.finishRequest(result.requestId);
    this.retained.set(result.identity.surface, {
      cacheKey: pending.cacheKey,
      projectId: pending.request.identity.projectId,
      path: pending.request.identity.path,
      text: pending.request.text,
      mode: pending.request.mode,
      result,
    });
    useProofreadingStore.getState().complete(result);
    pending.resolve(result);
  }

  getRetained(input: {
    cacheKey: string;
    projectId: string | null;
    path: string;
    text: string;
    mode: ProofreadingInput["mode"];
    surface: ProofreadingSurface;
  }): ProofreadingResult | null {
    const retained = this.retained.get(input.surface);
    if (
      retained?.cacheKey !== input.cacheKey ||
      retained?.projectId !== input.projectId ||
      retained?.path !== input.path ||
      retained?.text !== input.text ||
      retained?.mode !== input.mode
    ) {
      return null;
    }
    return retained.result;
  }

  private supersedeLane(lane: string) {
    const previous = this.pendingByLane.get(lane);
    if (previous === undefined) return;
    this.rejectRequest(
      previous,
      new ProofreadingWorkerError(
        i18n.t(($) => $.core.proofreading.superseded),
        "superseded",
        true,
      ),
    );
  }

  private finishRequest(requestId: number): PendingRequest | null {
    const pending = this.pending.get(requestId);
    if (!pending) return null;
    clearTimeout(pending.timeout);
    this.pending.delete(requestId);
    if (this.pendingByLane.get(pending.lane) === requestId) {
      this.pendingByLane.delete(pending.lane);
    }
    this.releaseWorkerWhenIdle();
    return pending;
  }

  private busy(): boolean {
    return (
      this.pending.size > 0 ||
      this.pendingSuggestions.size > 0 ||
      this.deliveries.size > 0
    );
  }

  private holdWorker(): void {
    if (this.idleRelease === null) return;
    clearTimeout(this.idleRelease);
    this.idleRelease = null;
  }

  private releaseWorkerWhenIdle(): void {
    if (!this.worker || this.busy()) return;
    this.holdWorker();
    this.idleRelease = setTimeout(() => {
      this.idleRelease = null;
      if (this.busy()) return;
      this.worker?.terminate();
      this.worker = null;
    }, IDLE_WORKER_RELEASE_MS);
  }

  releaseIdleWorker(): void {
    if (!this.worker || this.busy()) return;
    this.holdWorker();
    this.worker.terminate();
    this.worker = null;
  }

  private rejectRequest(
    requestId: number,
    error: ProofreadingWorkerError,
  ) {
    const pending = this.finishRequest(requestId);
    pending?.reject(error);
  }

  private failWorker(error: ProofreadingWorkerError) {
    this.worker?.terminate();
    this.worker = null;
    this.abandonSuggestions();
    const pending = [...this.pending.values()];
    for (const request of pending) {
      useProofreadingStore
        .getState()
        .fail(request.request.identity, error.message);
      this.rejectRequest(request.request.requestId, error);
    }
  }
}

const client = new ProofreadingWorkerClient();

if (import.meta.hot) {
  import.meta.hot.dispose(() => client.dispose());
}

export function proofreadDocument(
  input: ProofreadingDocumentInput,
): Promise<ProofreadingResult> {
  return client.proofread(input);
}

export function suggestSpelling(
  word: string,
  locale: string,
): Promise<ProofreadingSuggestion[]> {
  return client.suggest(word, locale);
}

export function getRetainedProofreadingResult(input: {
  cacheKey: string;
  projectId: string | null;
  path: string;
  text: string;
  mode: ProofreadingInput["mode"];
  surface: ProofreadingSurface;
}): ProofreadingResult | null {
  return client.getRetained(input);
}

export function cancelProofreading(
  surface: ProofreadingSurface,
  path?: string,
) {
  client.cancel(surface, path);
}

export function retryProofreading(surface: ProofreadingSurface) {
  client.retry(surface);
}

export function forgetProofreadingDictionary(locale: string): boolean {
  return client.forgetDictionary(locale);
}

export function releaseIdleProofreadingWorker(): void {
  client.releaseIdleWorker();
}
