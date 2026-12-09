import { agentTurnPreview, type TurnFilePreview } from "@/lib/agent-turns";

export const MAX_IN_FLIGHT = 4;
export const MAX_PREVIEWS = 48;
export const MAX_PREVIEW_CHARS = 16 * 1024 * 1024;

interface Entry {
  preview: TurnFilePreview;
  size: number;
}

const cache = new Map<string, Entry>();
const pending = new Map<string, Promise<TurnFilePreview>>();
const queue: (() => void)[] = [];
let inFlight = 0;
let cachedChars = 0;

export function previewKey(snapshotId: string, index: number, revision: number): string {
  return `${snapshotId}:${index}:${revision}`;
}

function fileOf(key: string): string {
  return key.slice(0, key.lastIndexOf(":") + 1);
}

function drop(key: string): void {
  const entry = cache.get(key);
  if (!entry) return;
  cache.delete(key);
  cachedChars -= entry.size;
}

function store(key: string, preview: TurnFilePreview): void {
  const file = fileOf(key);
  for (const other of [...cache.keys()]) if (other !== key && other.startsWith(file)) drop(other);
  drop(key);
  const size = (preview.before?.length ?? 0) + (preview.after?.length ?? 0);
  cache.set(key, { preview, size });
  cachedChars += size;
  for (const oldest of cache.keys()) {
    if (cache.size <= MAX_PREVIEWS && cachedChars <= MAX_PREVIEW_CHARS) break;
    if (oldest !== key) drop(oldest);
  }
}

function next(): void {
  while (inFlight < MAX_IN_FLIGHT && queue.length > 0) queue.shift()?.();
}

function limited<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue.push(() => {
      inFlight += 1;
      task()
        .then(resolve, reject)
        .finally(() => {
          inFlight -= 1;
          next();
        });
    });
    next();
  });
}

export function cachedPreview(key: string): TurnFilePreview | null {
  const entry = cache.get(key);
  if (!entry) return null;
  cache.delete(key);
  cache.set(key, entry);
  return entry.preview;
}

export function loadPreview(projectId: string, snapshotId: string, index: number, revision: number): Promise<TurnFilePreview> {
  const key = previewKey(snapshotId, index, revision);
  const cached = cachedPreview(key);
  if (cached) return Promise.resolve(cached);
  const running = pending.get(key);
  if (running) return running;
  const request = limited(() => agentTurnPreview(projectId, snapshotId, index))
    .then((preview) => {
      store(key, preview);
      return preview;
    })
    .finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export function samePreview(left: TurnFilePreview | null, right: TurnFilePreview | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.before === right.before &&
    left.after === right.after &&
    left.binary === right.binary &&
    left.tooLarge === right.tooLarge &&
    left.state === right.state &&
    left.units.length === right.units.length &&
    left.units.every((unit, at) => unit.id === right.units[at].id && unit.state === right.units[at].state)
  );
}

export function previewsInFlight(): number {
  return inFlight;
}

export function resetPreviewCache(): void {
  cache.clear();
  pending.clear();
  queue.length = 0;
  inFlight = 0;
  cachedChars = 0;
}
