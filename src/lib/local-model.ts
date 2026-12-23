import { getProvider } from "@oleafly/ai-core";
import type { OllamaModelInfo } from "@/lib/ollama";

function withScheme(host: string): string {
  return /^[a-z][a-z\d+.-]*:\/\//i.test(host) ? host : `http://${host}`;
}

export function parsedHost(host: string): URL | null {
  const trimmed = host.trim();
  if (!trimmed) return null;
  try {
    return new URL(withScheme(trimmed));
  } catch {
    return null;
  }
}

function hostnameOf(host: string): string | null {
  const url = parsedHost(host);
  return url ? url.hostname.toLowerCase().replaceAll(/^\[|\]$/g, "") : null;
}

function loopbackName(hostname: string): boolean {
  if (hostname === "localhost" || hostname.endsWith(".localhost")) return true;
  if (hostname === "::1" || hostname === "0:0:0:0:0:0:0:1" || hostname === "0.0.0.0") return true;
  return /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

export function isLoopbackHost(host: string): boolean {
  const hostname = hostnameOf(host);
  return hostname !== null && loopbackName(hostname);
}

function privateIpv4(hostname: string): boolean {
  const parts = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(hostname);
  if (!parts) return false;
  const first = Number(parts[1]);
  const second = Number(parts[2]);
  if (first === 10) return true;
  if (first === 172) return second >= 16 && second <= 31;
  if (first === 192) return second === 168;
  return first === 169 && second === 254;
}

function privateIpv6(hostname: string): boolean {
  return /^f[cd][0-9a-f]{0,2}:/.test(hostname) || /^fe[89ab][0-9a-f]?:/.test(hostname);
}

export function isLocalNetworkHost(host: string): boolean {
  const hostname = hostnameOf(host);
  if (hostname === null) return false;
  if (loopbackName(hostname) || privateIpv4(hostname) || privateIpv6(hostname)) return true;
  return /\.(?:local|lan|home\.arpa|internal)$/.test(hostname);
}

export function ollamaModelIsRemote(info: Pick<OllamaModelInfo, "name" | "remote">): boolean {
  if (info.remote) return true;
  const name = info.name.trim().toLowerCase();
  const colon = name.lastIndexOf(":");
  const base = colon >= 0 ? name.slice(0, colon) : name;
  const tag = colon >= 0 ? name.slice(colon + 1) : "";
  return tag === "cloud" || tag.endsWith("-cloud") || base.endsWith("-cloud");
}

export function runsOnLocalModel(
  providerId: string,
  modelId: string,
  customProviders: readonly { readonly id: string; readonly baseURL: string }[],
): boolean {
  if (providerId === "ollama") return !ollamaModelIsRemote({ name: modelId });
  if (getProvider(providerId)) return false;
  const custom = customProviders.find((provider) => provider.id === providerId);
  return custom !== undefined && isLocalNetworkHost(custom.baseURL);
}
