export function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const next = (): Promise<void> => {
    const index = cursor;
    cursor += 1;
    if (index >= items.length) return Promise.resolve();
    return task(items[index], index).then((value) => {
      results[index] = value;
      return next();
    });
  };
  const lanes = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, next);
  return Promise.all(lanes).then(() => results);
}
