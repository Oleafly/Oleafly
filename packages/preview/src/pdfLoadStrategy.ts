export function createPdfLoadAttempts<T>(
  expectText: boolean,
  open: () => Promise<T>,
  openAndProbe: () => Promise<T>,
  enableMainThread: () => Promise<void>,
  reusesWorker = false,
): Array<() => Promise<T>> {
  const primary = expectText ? openAndProbe : open;
  const onMainThread = async () => {
    await enableMainThread();
    return primary();
  };
  return reusesWorker ? [primary, primary, onMainThread] : [primary, onMainThread];
}
