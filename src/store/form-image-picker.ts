import { create } from "zustand";

interface FormImageRequest {
  readonly limit: number | null;
  readonly resolve: (paths: readonly string[]) => void;
}

interface FormImagePickerState {
  request: FormImageRequest | null;
  pick: (options: { readonly limit: number | null }) => Promise<readonly string[]>;
  finish: (paths: readonly string[]) => void;
}

export const useFormImagePickerStore = create<FormImagePickerState>((set, get) => ({
  request: null,
  pick: ({ limit }) => {
    get().finish([]);
    return new Promise((resolve) => set({ request: { limit, resolve } }));
  },
  finish: (paths) => {
    const { request } = get();
    if (!request) return;
    set({ request: null });
    request.resolve(paths);
  },
}));
