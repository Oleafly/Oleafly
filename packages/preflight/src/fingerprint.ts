import type { Finding } from "./types";

export function findingFingerprint(id: string, matched: string): string {
  return `${id}:${matched.replace(/\s+/g, " ").trim().slice(0, 120)}`;
}

export function withSourceFingerprint<T extends Finding>(finding: T, text: string): T {
  return { ...finding, fingerprint: findingFingerprint(finding.id, text.slice(finding.from ?? 0, finding.to ?? 0)) };
}

export function withoutIgnored<T extends Finding>(findings: readonly T[], ignored: readonly string[]): T[] {
  const skipped = new Set(ignored);
  return findings.filter((finding) => !finding.fingerprint || !skipped.has(finding.fingerprint));
}
