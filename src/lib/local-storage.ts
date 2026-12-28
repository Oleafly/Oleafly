export function localStorageArea(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function sessionStorageArea(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function readString(key: string, area = localStorageArea()): string | null {
  try {
    return area?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeString(key: string, value: string, area = localStorageArea()): boolean {
  try {
    area?.setItem(key, value);
    return area !== null;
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
  area?: Storage | null,
): T {
  const raw = readString(key, area);
  if (!raw) return fallback;
  try {
    const value: unknown = JSON.parse(raw);
    return parse ? parse(value) : (value as T);
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown, area?: Storage | null): boolean {
  try {
    return writeString(key, JSON.stringify(value), area);
  } catch {
    return false;
  }
}
