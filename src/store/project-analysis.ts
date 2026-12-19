import { create, type StateCreator } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { ProjectIndex } from "@/lib/index/types";
import {
  createFeaturePlaceholders,
  createProjectAnalysisSnapshot,
  isProjectAnalysisIdentityCurrent,
  normalizeAnalysisFailure,
  normalizeProjectIndex,
  notRunAnalysisSlot,
  sameAnalysisRequest,
  type AnalysisFailure,
  type AnalysisSlot,
  type NormalizedDiagnostic,
  type ProjectDocumentDiagnostics,
  type ProjectAnalysisFeature,
  type ProjectAnalysisIdentity,
  type ProjectAnalysisRequestIdentity,
  type ProjectAnalysisSnapshot,
  type ProjectLanguageServiceSnapshot,
} from "@/lib/analysis/project-snapshot";
import type { AnalysisReason } from "@/lib/analysis/reason";

export interface ProjectIndexUpdate {
  request: ProjectAnalysisRequestIdentity;
  index: ProjectIndex;
  partialReason?: AnalysisReason;
}

export interface ProjectAnalysisStore {
  snapshot: ProjectAnalysisSnapshot;
  activateProject: (identity: ProjectAnalysisIdentity) => void;
  setProjectRevision: (revision: number) => boolean;
  setDocumentVersion: (uri: string, version: number) => boolean;
  setLocalDocument: (
    uri: string,
    version: number,
    reason: AnalysisReason,
  ) => boolean;
  removeDocument: (uri: string) => void;
  beginDocumentDiagnostics: (
    uri: string,
    diagnosticEpoch: number,
    request: ProjectAnalysisRequestIdentity,
  ) => boolean;
  resolveDocumentDiagnostics: (
    uri: string,
    diagnosticEpoch: number,
    request: ProjectAnalysisRequestIdentity,
    data: NormalizedDiagnostic[],
  ) => boolean;
  clearDocumentDiagnostics: (uri: string) => void;
  setLanguageService: (
    update: Partial<ProjectLanguageServiceSnapshot>,
  ) => void;
  invalidateLanguageService: (generation: number) => void;
  beginFeature: (
    feature: ProjectAnalysisFeature,
    request: ProjectAnalysisRequestIdentity,
  ) => boolean;
  resolveFeature: (
    feature: ProjectAnalysisFeature,
    request: ProjectAnalysisRequestIdentity,
    data: unknown,
  ) => boolean;
  resolveFeaturePartial: (
    feature: ProjectAnalysisFeature,
    request: ProjectAnalysisRequestIdentity,
    data: unknown,
    reason: AnalysisReason,
  ) => boolean;
  failFeature: (
    feature: ProjectAnalysisFeature,
    request: ProjectAnalysisRequestIdentity,
    failure: AnalysisFailure,
  ) => boolean;
  markFeatureUnsupported: (
    feature: ProjectAnalysisFeature,
    reason: AnalysisReason,
  ) => void;
  markFeatureUnavailable: (
    feature: ProjectAnalysisFeature,
    reason: AnalysisReason,
    retryable?: boolean,
  ) => void;
  markFeatureNotRun: (
    feature: ProjectAnalysisFeature,
    reason?: AnalysisReason,
  ) => void;
  markFeaturesUnsupported: (
    features: readonly ProjectAnalysisFeature[],
    reason: AnalysisReason,
  ) => void;
  markFeaturesUnavailable: (
    features: readonly ProjectAnalysisFeature[],
    reason: AnalysisReason,
    retryable?: boolean,
  ) => void;
  markFeaturesNotRun: (
    features: readonly ProjectAnalysisFeature[],
    reason?: AnalysisReason,
  ) => void;
  beginProjectIndex: (
    request: ProjectAnalysisRequestIdentity,
  ) => boolean;
  installProjectIndex: (update: ProjectIndexUpdate) => boolean;
  failProjectIndex: (
    request: ProjectAnalysisRequestIdentity,
    failure: AnalysisFailure,
  ) => boolean;
  reset: () => void;
}

export type ProjectAnalysisStoreApi = StoreApi<ProjectAnalysisStore>;

function withFeatureSlots(
  current: ProjectAnalysisSnapshot,
  features: readonly ProjectAnalysisFeature[],
  slot: AnalysisSlot,
): ProjectAnalysisSnapshot {
  const next = { ...current.features };
  for (const feature of features) next[feature] = slot;
  return { ...current, features: next, updatedAt: Date.now() };
}

const validRevision = (value: number): boolean =>
  Number.isInteger(value) && value >= 0;

function requestMatchesFeature(
  snapshot: ProjectAnalysisSnapshot,
  feature: ProjectAnalysisFeature,
  request: ProjectAnalysisRequestIdentity,
): boolean {
  if (!isProjectAnalysisIdentityCurrent(snapshot, request)) return false;
  const slot = snapshot.features[feature];
  return slot.status === "running" && sameAnalysisRequest(slot.request, request);
}

function requestMatchesIndex(
  snapshot: ProjectAnalysisSnapshot,
  request: ProjectAnalysisRequestIdentity,
): boolean {
  if (!isProjectAnalysisIdentityCurrent(snapshot, request)) return false;
  return (
    snapshot.projectIndex.status === "running" &&
    sameAnalysisRequest(snapshot.projectIndex.request, request)
  );
}

function sameRequestLane(
  left: ProjectAnalysisRequestIdentity,
  right: ProjectAnalysisRequestIdentity,
): boolean {
  return (
    left.projectId === right.projectId &&
    left.projectRevision === right.projectRevision &&
    left.languageServiceGeneration ===
      right.languageServiceGeneration &&
    left.documentUri === right.documentUri &&
    left.documentVersion === right.documentVersion
  );
}

function diagnosticFeatureSlot(
  diagnosticsByUri: Record<string, ProjectDocumentDiagnostics>,
  request: ProjectAnalysisRequestIdentity,
): AnalysisSlot<NormalizedDiagnostic[]> {
  const entries = Object.values(diagnosticsByUri);
  const data = entries.flatMap((entry) => entry.data);
  if (entries.some((entry) => entry.status === "pending")) {
    return {
      status: "partial",
      data,
      request,
      reason: { key: "diagnosticsPartial" },
      completedAt: Date.now(),
    };
  }
  return {
    status: "success",
    data,
    request,
    completedAt: Date.now(),
  };
}

const createState: StateCreator<ProjectAnalysisStore> = (set, get) => ({
  snapshot: createProjectAnalysisSnapshot(),

  activateProject: (identity) => {
    if (
      !validRevision(identity.projectRevision) ||
      !validRevision(identity.languageServiceGeneration)
    ) {
      throw new RangeError(
        "Project and language-service revisions must be non-negative integers",
      );
    }
    set({ snapshot: createProjectAnalysisSnapshot(identity) });
  },

  setProjectRevision: (revision) => {
    if (!validRevision(revision)) {
      throw new RangeError(
        "projectRevision must be a non-negative integer",
      );
    }
    const current = get().snapshot;
    if (current.identity.projectId === null) return false;
    if (current.identity.projectRevision === revision) return true;
    set({
      snapshot: {
        ...current,
        identity: { ...current.identity, projectRevision: revision },
        diagnosticsByUri: {},
        features: createFeaturePlaceholders({
          key: "projectContentChangedAnalysis",
        }),
        projectIndex: notRunAnalysisSlot({
          key: "projectContentChangedIndex",
        }),
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  setDocumentVersion: (uri, version) => {
    if (!uri || !validRevision(version)) {
      throw new RangeError(
        "Document URI is required and version must be non-negative",
      );
    }
    const current = get().snapshot;
    if (current.identity.projectId === null) return false;
    const prior = current.documents[uri];
    if (prior && version < prior.version) return false;
    if (prior?.version === version) return true;

    const features = { ...current.features };
    const diagnosticsByUri = { ...current.diagnosticsByUri };
    if (prior && prior.version !== version) {
      delete diagnosticsByUri[uri];
      features.diagnostics = notRunAnalysisSlot({
        key: "documentChangedDiagnostics",
      });
    }
    for (const [feature, slot] of Object.entries(features)) {
      if (
        "request" in slot &&
        slot.request.documentUri === uri &&
        slot.request.documentVersion !== version
      ) {
        features[feature as ProjectAnalysisFeature] =
          notRunAnalysisSlot({ key: "documentChangedAnalysis" });
      }
    }
    set({
      snapshot: {
        ...current,
        documents: {
          ...current.documents,
          [uri]: { uri, version, analysis: "language_service" },
        },
        diagnosticsByUri,
        features,
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  setLocalDocument: (uri, version, reason) => {
    if (!uri || !validRevision(version)) {
      throw new RangeError(
        "Document URI is required and version must be non-negative",
      );
    }
    const current = get().snapshot;
    if (current.identity.projectId === null) return false;
    const prior = current.documents[uri];
    if (prior && version < prior.version) return false;
    if (
      prior?.version === version &&
      prior.analysis === "local_only" &&
      prior.reason === reason
    ) {
      return true;
    }
    set({
      snapshot: {
        ...current,
        documents: {
          ...current.documents,
          [uri]: {
            uri,
            version,
            analysis: "local_only",
            status: "not_run",
            reason,
          },
        },
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  removeDocument: (uri) => {
    const current = get().snapshot;
    if (!(uri in current.documents)) return;
    const documents = { ...current.documents };
    delete documents[uri];
    const diagnosticsByUri = { ...current.diagnosticsByUri };
    delete diagnosticsByUri[uri];
    const features = { ...current.features };
    for (const [feature, slot] of Object.entries(features)) {
      if ("request" in slot && slot.request.documentUri === uri) {
        features[feature as ProjectAnalysisFeature] =
          notRunAnalysisSlot({ key: "documentClosed" });
      }
    }
    if (Object.keys(diagnosticsByUri).length === 0) {
      features.diagnostics = notRunAnalysisSlot({
        key: "diagnosticsNotRun",
      });
    } else {
      const request = Object.values(diagnosticsByUri).reduce(
        (latest, entry) =>
          entry.request.requestGeneration > latest.requestGeneration
            ? entry.request
            : latest,
        Object.values(diagnosticsByUri)[0].request,
      );
      features.diagnostics = diagnosticFeatureSlot(
        diagnosticsByUri,
        request,
      );
    }
    set({
      snapshot: {
        ...current,
        documents,
        diagnosticsByUri,
        features,
        updatedAt: Date.now(),
      },
    });
  },

  beginDocumentDiagnostics: (uri, diagnosticEpoch, request) => {
    const current = get().snapshot;
    if (
      !uri ||
      !validRevision(diagnosticEpoch) ||
      !isProjectAnalysisIdentityCurrent(current, request) ||
      request.documentUri !== uri
    ) {
      return false;
    }
    const prior = current.diagnosticsByUri[uri];
    if (
      prior &&
      (prior.diagnosticEpoch > diagnosticEpoch ||
        (prior.diagnosticEpoch === diagnosticEpoch &&
          prior.request.requestGeneration >= request.requestGeneration))
    ) {
      return false;
    }
    const diagnosticsByUri = {
      ...current.diagnosticsByUri,
      [uri]: {
        uri,
        diagnosticEpoch,
        status: "pending",
        data: prior?.data ?? [],
        request,
      } satisfies ProjectDocumentDiagnostics,
    };
    set({
      snapshot: {
        ...current,
        diagnosticsByUri,
        features: {
          ...current.features,
          diagnostics: diagnosticFeatureSlot(
            diagnosticsByUri,
            request,
          ),
        },
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  resolveDocumentDiagnostics: (
    uri,
    diagnosticEpoch,
    request,
    data,
  ) => {
    const current = get().snapshot;
    if (!isProjectAnalysisIdentityCurrent(current, request)) return false;
    const prior = current.diagnosticsByUri[uri];
    if (
      !prior ||
      prior.diagnosticEpoch !== diagnosticEpoch ||
      !sameAnalysisRequest(prior.request, request)
    ) {
      return false;
    }
    const diagnosticsByUri = {
      ...current.diagnosticsByUri,
      [uri]: {
        ...prior,
        status: "acknowledged",
        data: [...data],
      } satisfies ProjectDocumentDiagnostics,
    };
    set({
      snapshot: {
        ...current,
        diagnosticsByUri,
        features: {
          ...current.features,
          diagnostics: diagnosticFeatureSlot(
            diagnosticsByUri,
            request,
          ),
        },
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  clearDocumentDiagnostics: (uri) => {
    const current = get().snapshot;
    if (!(uri in current.diagnosticsByUri)) return;
    const diagnosticsByUri = { ...current.diagnosticsByUri };
    delete diagnosticsByUri[uri];
    const entries = Object.values(diagnosticsByUri);
    const diagnostics =
      entries.length === 0
        ? notRunAnalysisSlot({ key: "diagnosticsNotRun" })
        : diagnosticFeatureSlot(
            diagnosticsByUri,
            entries.reduce(
              (latest, entry) =>
                entry.request.requestGeneration >
                latest.requestGeneration
                  ? entry.request
                  : latest,
              entries[0].request,
            ),
          );
    set({
      snapshot: {
        ...current,
        diagnosticsByUri,
        features: { ...current.features, diagnostics },
        updatedAt: Date.now(),
      },
    });
  },

  setLanguageService: (update) => {
    const current = get().snapshot;
    if (languageServiceUnchanged(current.languageService, update)) return;
    const clonedCapabilities = update.capabilities
      ? { ...update.capabilities }
      : null;
    set({
      snapshot: {
        ...current,
        languageService: {
          ...current.languageService,
          ...update,
          capabilities:
            update.capabilities === undefined
              ? current.languageService.capabilities
              : clonedCapabilities,
        },
        updatedAt: Date.now(),
      },
    });
  },

  invalidateLanguageService: (generation) => {
    if (!validRevision(generation)) {
      throw new RangeError(
        "Language-service generation must be non-negative",
      );
    }
    const current = get().snapshot;
    set({
      snapshot: {
        ...current,
        identity: {
          ...current.identity,
          languageServiceGeneration: generation,
        },
        diagnosticsByUri: {},
        features: createFeaturePlaceholders({
          key: "languageServiceRestarted",
        }),
        updatedAt: Date.now(),
      },
    });
  },

  beginFeature: (feature, request) => {
    const current = get().snapshot;
    if (!isProjectAnalysisIdentityCurrent(current, request)) return false;
    const prior = current.features[feature];
    if (
      "request" in prior &&
      sameRequestLane(prior.request, request) &&
      prior.request.requestGeneration >= request.requestGeneration
    ) {
      return false;
    }
    const retained =
      prior.status === "success" || prior.status === "partial"
        ? prior.data
        : null;
    set({
      snapshot: {
        ...current,
        features: {
          ...current.features,
          [feature]: {
            status: "running",
            data: retained,
            request,
            startedAt: Date.now(),
          },
        },
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  resolveFeature: (feature, request, data) => {
    const current = get().snapshot;
    if (!requestMatchesFeature(current, feature, request)) return false;
    set({
      snapshot: {
        ...current,
        features: {
          ...current.features,
          [feature]: {
            status: "success",
            data,
            request,
            completedAt: Date.now(),
          },
        },
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  resolveFeaturePartial: (feature, request, data, reason) => {
    const current = get().snapshot;
    if (!requestMatchesFeature(current, feature, request)) return false;
    set({
      snapshot: {
        ...current,
        features: {
          ...current.features,
          [feature]: {
            status: "partial",
            data,
            request,
            reason,
            completedAt: Date.now(),
          },
        },
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  failFeature: (feature, request, failure) => {
    const current = get().snapshot;
    if (!requestMatchesFeature(current, feature, request)) return false;
    set({
      snapshot: {
        ...current,
        features: {
          ...current.features,
          [feature]: {
            status: "error",
            data: null,
            request,
            failure,
            completedAt: Date.now(),
          },
        },
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  markFeatureUnsupported: (feature, reason) => {
    const current = get().snapshot;
    set({
      snapshot: {
        ...current,
        features: {
          ...current.features,
          [feature]: { status: "unsupported", data: null, reason },
        },
        updatedAt: Date.now(),
      },
    });
  },

  markFeatureUnavailable: (feature, reason, retryable = true) => {
    const current = get().snapshot;
    set({
      snapshot: {
        ...current,
        features: {
          ...current.features,
          [feature]: {
            status: "unavailable",
            data: null,
            reason,
            retryable,
          },
        },
        updatedAt: Date.now(),
      },
    });
  },

  markFeatureNotRun: (feature, reason) => {
    const current = get().snapshot;
    set({
      snapshot: {
        ...current,
        features: {
          ...current.features,
          [feature]: notRunAnalysisSlot(reason),
        },
        updatedAt: Date.now(),
      },
    });
  },

  markFeaturesUnsupported: (features, reason) => {
    set({
      snapshot: withFeatureSlots(get().snapshot, features, {
        status: "unsupported",
        data: null,
        reason,
      }),
    });
  },

  markFeaturesUnavailable: (features, reason, retryable = true) => {
    set({
      snapshot: withFeatureSlots(get().snapshot, features, {
        status: "unavailable",
        data: null,
        reason,
        retryable,
      }),
    });
  },

  markFeaturesNotRun: (features, reason) => {
    set({
      snapshot: withFeatureSlots(
        get().snapshot,
        features,
        notRunAnalysisSlot(reason),
      ),
    });
  },

  beginProjectIndex: (request) => {
    const current = get().snapshot;
    if (!isProjectAnalysisIdentityCurrent(current, request)) return false;
    if (
      "request" in current.projectIndex &&
      sameRequestLane(current.projectIndex.request, request) &&
      current.projectIndex.request.requestGeneration >=
        request.requestGeneration
    ) {
      return false;
    }
    set({
      snapshot: {
        ...current,
        projectIndex: {
          status: "running",
          data:
            current.projectIndex.status === "success" ||
            current.projectIndex.status === "partial"
              ? current.projectIndex.data
              : null,
          request,
          startedAt: Date.now(),
        },
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  installProjectIndex: ({ request, index, partialReason }) => {
    const current = get().snapshot;
    if (!requestMatchesIndex(current, request)) return false;
    const data = normalizeProjectIndex(index);
    set({
      snapshot: {
        ...current,
        projectIndex: partialReason
          ? {
              status: "partial",
              data,
              request,
              reason: partialReason,
              completedAt: Date.now(),
            }
          : {
              status: "success",
              data,
              request,
              completedAt: Date.now(),
            },
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  failProjectIndex: (request, failure) => {
    const current = get().snapshot;
    if (!requestMatchesIndex(current, request)) return false;
    set({
      snapshot: {
        ...current,
        projectIndex: {
          status: "error",
          data: null,
          request,
          failure,
          completedAt: Date.now(),
        },
        updatedAt: Date.now(),
      },
    });
    return true;
  },

  reset: () => set({ snapshot: createProjectAnalysisSnapshot() }),
});

export function createProjectAnalysisStore(): ProjectAnalysisStoreApi {
  return createStore<ProjectAnalysisStore>()(createState);
}

function sameCapabilities(
  left: ProjectLanguageServiceSnapshot["capabilities"],
  right: ProjectLanguageServiceSnapshot["capabilities"],
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const keys = Object.keys(left) as (keyof typeof left)[];
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

function languageServiceUnchanged(
  current: ProjectLanguageServiceSnapshot,
  update: Partial<ProjectLanguageServiceSnapshot>,
): boolean {
  return (Object.keys(update) as (keyof ProjectLanguageServiceSnapshot)[]).every((key) => {
    if (key === "capabilities") return sameCapabilities(current.capabilities, update.capabilities ?? null);
    if (key === "failure" || key === "reason") return JSON.stringify(current[key] ?? null) === JSON.stringify(update[key] ?? null);
    return current[key] === update[key];
  });
}

export const useProjectAnalysisStore =
  create<ProjectAnalysisStore>()(createState);

export function failProjectAnalysisFeature(
  store: ProjectAnalysisStoreApi,
  feature: ProjectAnalysisFeature,
  request: ProjectAnalysisRequestIdentity,
  error: unknown,
  retryable = true,
): boolean {
  return store
    .getState()
    .failFeature(
      feature,
      request,
      normalizeAnalysisFailure(error, retryable),
    );
}
