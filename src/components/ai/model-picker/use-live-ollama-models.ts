import { useEffect, useState } from "react";
import { listOllamaModels } from "@/lib/ollama";

const NO_MODELS: readonly string[] = [];

export function useLiveOllamaModels(host: string | undefined): readonly string[] {
  const [models, setModels] = useState<readonly string[]>(NO_MODELS);
  useEffect(() => {
    if (!host) {
      setModels(NO_MODELS);
      return;
    }
    let live = true;
    listOllamaModels(host)
      .then((found) => {
        if (live) setModels(found);
      })
      .catch(() => {
        if (live) setModels(NO_MODELS);
      });
    return () => {
      live = false;
    };
  }, [host]);
  return models;
}
