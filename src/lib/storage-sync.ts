import { localStorageArea } from "@/lib/local-storage";
import { logError } from "@/lib/log";

interface Follower {
  keys: ReadonlySet<string>;
  apply: (key: string | null) => void;
}

const followers = new Set<Follower>();

export function followStorage(keys: Iterable<string>, apply: (key: string | null) => void): () => void {
  const follower = { keys: new Set(keys), apply };
  followers.add(follower);
  return () => {
    followers.delete(follower);
  };
}

interface PersistedStore {
  persist?: { getOptions: () => { name?: string }; rehydrate: () => unknown };
}

export function followPersistedStore(store: PersistedStore, afterRehydrate?: () => void): () => void {
  const persist = store.persist;
  if (!persist) return () => {};
  const { name } = persist.getOptions();
  return followStorage(name ? [name] : [], () => {
    void persist.rehydrate();
    afterRehydrate?.();
  });
}

export function installStorageSync(target: Window = window): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea === null || event.storageArea !== localStorageArea()) return;
    for (const follower of followers) {
      if (event.key !== null && !follower.keys.has(event.key)) continue;
      try {
        follower.apply(event.key);
      } catch (error) {
        void logError("apply a setting changed in another window", error);
      }
    }
  };
  target.addEventListener("storage", onStorage);
  return () => target.removeEventListener("storage", onStorage);
}
