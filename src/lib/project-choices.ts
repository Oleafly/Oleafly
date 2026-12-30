import { create } from "zustand";
import { logError } from "@/lib/log";
import { followStorage } from "@/lib/storage-sync";

type Selections<T> = Readonly<Record<string, T>>;

interface ProjectChoices<T> {
  selections: Selections<T>;
  select: (projectId: string, choice: T | null) => void;
}

export function createProjectChoices<T extends string | boolean>(key: string, isChoice: (value: unknown) => value is T) {
  const read = (): Selections<T> => {
    try {
      const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(key) ?? "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, T] => isChoice(entry[1])));
    } catch {
      return {};
    }
  };
  const store = create<ProjectChoices<T>>((set, get) => ({
    selections: read(),
    select: (projectId, choice) => {
      const { [projectId]: _previous, ...others } = get().selections;
      const selections = choice === null ? others : { ...others, [projectId]: choice };
      set({ selections: selections as Selections<T> });
      try {
        globalThis.localStorage?.setItem(key, JSON.stringify(selections));
      } catch (error) {
        void logError("save a choice for this project", error);
      }
    },
  }));
  followStorage([key], () => store.setState({ selections: read() }));
  return store;
}
