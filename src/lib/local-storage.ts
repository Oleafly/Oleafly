export function localStorageArea(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readString(key: string): string | null {
  try {
    return localStorageArea()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeString(key: string, value: string): boolean {
  try {
    const store = localStorageArea();
    store?.setItem(key, value);
    return store !== null;
  } catch {
    return false;
  }
}

export function removeKey(key: string): void {
  try {
    localStorageArea()?.removeItem(key);
  } catch {
    return;
  }
}

export function moveKey(from: string, to: string): void {
  const value = readString(from);
  if (value !== null && writeString(to, value)) removeKey(from);
}

export function readJson<T>(
  key: string,
  fallback: T,
  parse?: (value: unknown) => T,
): T {
  const raw = readString(key);
  if (!raw) return fallback;
  try {
    const value: unknown = JSON.parse(raw);
    return parse ? parse(value) : (value as T);
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): boolean {
  try {
    return writeString(key, JSON.stringify(value));
  } catch {
    return false;
  }
}
