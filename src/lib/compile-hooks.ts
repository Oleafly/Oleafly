/** Work that people attach to a compile they start themselves. */
export interface CompileHooks {
  /** Resolves when the compile may start. Null when there is nothing to wait for. */
  before: (() => Promise<void> | null) | null;
  after: ((success: boolean) => void) | null;
}

export const compileHooks: CompileHooks = { before: null, after: null };

let suspended = 0;

export const compileHooksActive = (): boolean => suspended === 0;

/** For a compile that a hook's own work started, so it can't set itself off again. */
export async function withoutCompileHooks<T>(work: () => Promise<T>): Promise<T> {
  suspended += 1;
  try {
    return await work();
  } finally {
    suspended -= 1;
  }
}
