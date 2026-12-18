import type {
  LanguageServiceClient,
  LanguageServiceKind,
  PositionEncoding,
} from "@/lib/language-service";

export interface InteractiveLanguageServiceDocument {
  path: string;
  uri: string;
  text: string;
  version: number;
}

export interface InteractiveLanguageServiceSession {
  owner: object;
  projectId: string;
  projectRevision: number;
  kind: LanguageServiceKind;
  positionEncoding: PositionEncoding;
  client: LanguageServiceClient;
  documentForPath(
    path: string,
  ): InteractiveLanguageServiceDocument | null;
}

type InteractiveLanguageServiceListener = () => void;

let activeSession: InteractiveLanguageServiceSession | null = null;
let wanted: (() => void) | null = null;
const listeners = new Set<InteractiveLanguageServiceListener>();

function publish(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // Editor consumers are optional projections of the runtime. One failed
      // surface listener must never interrupt language-service lifecycle
      // ownership or prevent the other surfaces from invalidating.
    }
  }
}

export function activateInteractiveLanguageService(
  session: InteractiveLanguageServiceSession,
): () => void {
  activeSession = session;
  wanted = null;
  publish();
  return () => {
    if (activeSession?.owner !== session.owner) return;
    activeSession = null;
    publish();
  };
}

export function restInteractiveLanguageService(
  owner: object,
  onWanted: () => void,
): void {
  if (activeSession && activeSession.owner !== owner) return;
  activeSession = null;
  wanted = onWanted;
}

export function wantInteractiveLanguageService(): void {
  if (!activeSession) wanted?.();
}

export function currentInteractiveLanguageService():
  | InteractiveLanguageServiceSession
  | null {
  return activeSession;
}

export function subscribeInteractiveLanguageService(
  listener: InteractiveLanguageServiceListener,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
