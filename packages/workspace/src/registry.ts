export type ElementRef = (element: HTMLElement | null) => void;

export interface ElementRegistry {
  elements: Map<string, HTMLElement>;
  ref: (key: string) => ElementRef;
}

export function elementRegistry(watch?: (previous: HTMLElement | undefined, next: HTMLElement | null) => void): ElementRegistry {
  const elements = new Map<string, HTMLElement>();
  const refs = new Map<string, ElementRef>();
  return {
    elements,
    ref(key) {
      let callback = refs.get(key);
      if (!callback) {
        callback = (element) => {
          const previous = elements.get(key);
          if (previous === (element ?? undefined)) return;
          watch?.(previous, element);
          if (element) elements.set(key, element);
          else elements.delete(key);
        };
        refs.set(key, callback);
      }
      return callback;
    },
  };
}
