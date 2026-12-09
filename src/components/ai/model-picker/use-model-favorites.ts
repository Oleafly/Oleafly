import { useCallback, useMemo, useState } from "react";
import { i18n } from "@/i18n";
import { favoriteModelKeys, type ModelFavorite, modelKey } from "@/lib/ai-model-state";
import { type AppConfig, setAiModelFavorites } from "@/lib/tauri";
import { notifyError } from "@/lib/toast";

interface ModelFavorites {
  readonly keys: ReadonlySet<string>;
  readonly set: (provider: string, model: string, favorite: boolean) => void;
}

let saving: Promise<unknown> = Promise.resolve();

function save(provider: string, model: string, favorite: boolean): Promise<AppConfig> {
  const run = saving.then(() => setAiModelFavorites([{ provider, model, favorite }]));
  saving = run.catch(() => undefined);
  return run;
}

export function useModelFavorites(stored: readonly ModelFavorite[] | undefined): ModelFavorites {
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const keys = useMemo(() => {
    const next = favoriteModelKeys(stored);
    for (const [key, favorite] of pending) {
      if (favorite) next.add(key);
      else next.delete(key);
    }
    return next;
  }, [stored, pending]);
  const set = useCallback((provider: string, model: string, favorite: boolean) => {
    const key = modelKey(provider, model);
    setPending((current) => new Map(current).set(key, favorite));
    const settle = () =>
      setPending((current) => {
        if (current.get(key) !== favorite) return current;
        const next = new Map(current);
        next.delete(key);
        return next;
      });
    save(provider, model, favorite).then(
      (config) => {
        window.dispatchEvent(new CustomEvent("oleafly:ai-config-changed", { detail: config }));
        settle();
      },
      (error: unknown) => {
        notifyError("model favorites", error, i18n.t(($) => $.ai.models.favoriteFailed));
        settle();
      },
    );
  }, []);
  return useMemo(() => ({ keys, set }), [keys, set]);
}
