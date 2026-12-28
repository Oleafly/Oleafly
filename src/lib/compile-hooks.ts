export interface CompileHooks {
  before: (() => Promise<void> | null) | null;
  after: ((success: boolean) => void) | null;
}

export const compileHooks: CompileHooks = { before: null, after: null };

let suspended = 0;

export const compileHooksActive = (): boolean => suspended === 0;

export async function withoutCompileHooks<T>(work: () => Promise<T>): Promise<T> {
  suspended += 1;
  try {
    return await work();
  } finally {
    suspended -= 1;
  }
}
